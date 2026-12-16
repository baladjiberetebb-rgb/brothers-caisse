'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const { all, get, run, getSettings, setSetting, currentMonth, init } = require('./db');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;

// Petit adaptateur : transmet les erreurs des routes async au middleware d'erreur.
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------------------------------------------------------------------------
// Jeton de session (HMAC signé, sans dépendance externe)
// Le secret vient de la variable d'environnement SESSION_SECRET afin de
// rester stable entre les redémarrages du serveur (sinon : généré au hasard).
// ---------------------------------------------------------------------------
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(48).toString('hex');

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function signToken(user) {
  const payload = { id: user.id, role: user.role, exp: Date.now() + 1000 * 60 * 60 * 24 * 30 };
  const data = b64url(JSON.stringify(payload));
  const sig = b64url(crypto.createHmac('sha256', SECRET).update(data).digest());
  return data + '.' + sig;
}
function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = b64url(crypto.createHmac('sha256', SECRET).update(data).digest());
  if (sig !== expected) return null;
  try {
    const payload = JSON.parse(Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Utilitaires
// ---------------------------------------------------------------------------
function getUserById(id) {
  return get('SELECT id, name, phone, role, status, join_month FROM users WHERE id = ?', [id]);
}
async function requireAuth(req, res, next) {
  try {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    const payload = verifyToken(token);
    if (!payload) return res.status(401).json({ error: 'Session expirée ou invalide. Reconnectez-vous.' });
    const user = await getUserById(payload.id);
    if (!user || user.status !== 'active') return res.status(401).json({ error: 'Compte introuvable ou désactivé.' });
    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Accès refusé pour votre rôle.' });
    }
    next();
  };
}
const isAdmin = requireRole('admin');
const isFinance = requireRole('admin', 'comptable');

// Notifier tous les autres administrateurs d'une action effectuée par un admin.
async function notifyAdmins(actorId, title, body) {
  const admins = await all("SELECT id FROM users WHERE role = 'admin' AND status = 'active' AND id != ?", [actorId]);
  for (const a of admins) {
    await run('INSERT INTO notifications (user_id, title, body, type) VALUES (?, ?, ?, ?)', [a.id, title, body, 'admin']);
  }
}

// Notifier tous les autres membres actifs d'une action.
async function notifyAllMembers(actorId, title, body) {
  const members = await all("SELECT id FROM users WHERE status = 'active' AND id != ?", [actorId]);
  for (const m of members) {
    await run('INSERT INTO notifications (user_id, title, body, type) VALUES (?, ?, ?, ?)', [m.id, title, body, 'withdrawal']);
  }
}

function monthList(fromMonth, toMonth) {
  // Retourne la liste des mois 'YYYY-MM' de fromMonth à toMonth inclus.
  const [fy, fm] = fromMonth.split('-').map(Number);
  const [ty, tm] = toMonth.split('-').map(Number);
  const out = [];
  let y = fy, m = fm;
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// ---------------------------------------------------------------------------
// Authentification
// ---------------------------------------------------------------------------
// Étape 1 : le membre saisit son numéro fourni par l'administrateur.
app.post('/api/auth/check-phone', ah(async (req, res) => {
  const phone = String(req.body.phone || '').trim();
  if (!phone) return res.status(400).json({ error: 'Numéro de téléphone requis.' });
  const user = await get('SELECT id, name, phone, password_hash, status FROM users WHERE phone = ?', [phone]);
  if (!user) return res.status(404).json({ error: 'Numéro non reconnu. Contactez un administrateur.' });
  if (user.status !== 'active') return res.status(403).json({ error: 'Ce compte est désactivé.' });
  res.json({ name: user.name, hasPassword: !!user.password_hash });
}));

// Étape 2a : première connexion -> le membre crée lui-même son mot de passe.
app.post('/api/auth/set-password', ah(async (req, res) => {
  const phone = String(req.body.phone || '').trim();
  const password = String(req.body.password || '');
  if (password.length < 4) return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 4 caractères.' });
  const user = await get('SELECT * FROM users WHERE phone = ?', [phone]);
  if (!user) return res.status(404).json({ error: 'Numéro non reconnu.' });
  if (user.password_hash) return res.status(409).json({ error: 'Un mot de passe existe déjà. Connectez-vous.' });
  const hash = bcrypt.hashSync(password, 10);
  await run('UPDATE users SET password_hash = ? WHERE id = ?', [hash, user.id]);
  const clean = await getUserById(user.id);
  res.json({ token: signToken(clean), user: clean });
}));

// Étape 2b : connexion habituelle.
app.post('/api/auth/login', ah(async (req, res) => {
  const phone = String(req.body.phone || '').trim();
  const password = String(req.body.password || '');
  const user = await get('SELECT * FROM users WHERE phone = ?', [phone]);
  if (!user || !user.password_hash || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Numéro ou mot de passe incorrect.' });
  }
  if (user.status !== 'active') return res.status(403).json({ error: 'Ce compte est désactivé.' });
  const clean = await getUserById(user.id);
  res.json({ token: signToken(clean), user: clean });
}));

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// ---------------------------------------------------------------------------
// Paramètres
// ---------------------------------------------------------------------------
app.get('/api/settings', requireAuth, ah(async (req, res) => {
  res.json(await getSettings());
}));
app.put('/api/settings', requireAuth, isAdmin, ah(async (req, res) => {
  const allowed = Object.keys(await getSettings());
  for (const [k, v] of Object.entries(req.body || {})) {
    if (allowed.includes(k)) await setSetting(k, v);
  }
  res.json(await getSettings());
}));

// ---------------------------------------------------------------------------
// Membres
// ---------------------------------------------------------------------------
app.get('/api/members', requireAuth, ah(async (req, res) => {
  const rows = await all(
    'SELECT id, name, phone, role, status, join_month, (password_hash IS NOT NULL) AS has_password FROM users ORDER BY name'
  );
  res.json(rows.map(r => ({ ...r, has_password: !!r.has_password })));
}));

app.post('/api/members', requireAuth, isAdmin, ah(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const phone = String(req.body.phone || '').trim();
  const role = ['admin', 'comptable', 'membre'].includes(req.body.role) ? req.body.role : 'membre';
  const join_month = String(req.body.join_month || currentMonth()).trim();
  if (!name || !phone) return res.status(400).json({ error: 'Nom et téléphone obligatoires.' });
  const exists = await get('SELECT 1 AS x FROM users WHERE phone = ?', [phone]);
  if (exists) return res.status(409).json({ error: 'Ce numéro est déjà utilisé.' });
  const info = await run(
    'INSERT INTO users (name, phone, role, join_month) VALUES (?, ?, ?, ?)',
    [name, phone, role, join_month]
  );
  await notifyAdmins(req.user.id, '👤 Nouveau membre ajouté', `${req.user.name} a ajouté le membre « ${name} » (${phone}, rôle : ${role}).`);
  res.status(201).json(await getUserById(info.lastInsertRowid));
}));

app.patch('/api/members/:id', requireAuth, isAdmin, ah(async (req, res) => {
  const id = Number(req.params.id);
  const user = await get('SELECT * FROM users WHERE id = ?', [id]);
  if (!user) return res.status(404).json({ error: 'Membre introuvable.' });
  const name = req.body.name !== undefined ? String(req.body.name).trim() : user.name;
  const phone = req.body.phone !== undefined ? String(req.body.phone).trim() : user.phone;
  const role = ['admin', 'comptable', 'membre'].includes(req.body.role) ? req.body.role : user.role;
  const status = ['active', 'inactive'].includes(req.body.status) ? req.body.status : user.status;
  const join_month = req.body.join_month !== undefined ? String(req.body.join_month).trim() : user.join_month;
  if (!name || !phone) return res.status(400).json({ error: 'Nom et téléphone obligatoires.' });
  const dup = await get('SELECT 1 AS x FROM users WHERE phone = ? AND id != ?', [phone, id]);
  if (dup) return res.status(409).json({ error: 'Ce numéro est déjà utilisé par un autre membre.' });
  await run('UPDATE users SET name = ?, phone = ?, role = ?, status = ?, join_month = ? WHERE id = ?',
    [name, phone, role, status, join_month, id]);
  res.json(await getUserById(id));
}));

// Réinitialiser le mot de passe -> le membre en recréera un à la prochaine connexion.
app.post('/api/members/:id/reset-password', requireAuth, isAdmin, ah(async (req, res) => {
  const id = Number(req.params.id);
  const user = await get('SELECT id FROM users WHERE id = ?', [id]);
  if (!user) return res.status(404).json({ error: 'Membre introuvable.' });
  await run('UPDATE users SET password_hash = NULL WHERE id = ?', [id]);
  res.json({ ok: true });
}));

app.delete('/api/members/:id', requireAuth, isAdmin, ah(async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte.' });
  const user = await get('SELECT id FROM users WHERE id = ?', [id]);
  if (!user) return res.status(404).json({ error: 'Membre introuvable.' });
  await run('DELETE FROM users WHERE id = ?', [id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Cotisations
// ---------------------------------------------------------------------------
app.get('/api/cotisations', requireAuth, ah(async (req, res) => {
  let sql = `SELECT c.*, u.name AS member_name FROM cotisations c JOIN users u ON u.id = c.user_id`;
  const params = [];
  const where = [];
  if (req.query.month) { where.push('c.month = ?'); params.push(req.query.month); }
  if (req.query.user_id) { where.push('c.user_id = ?'); params.push(Number(req.query.user_id)); }
  // un simple membre ne voit que ses propres cotisations
  if (req.user.role === 'membre') { where.push('c.user_id = ?'); params.push(req.user.id); }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY c.date DESC, c.id DESC';
  res.json(await all(sql, params));
}));

app.post('/api/cotisations', requireAuth, isFinance, ah(async (req, res) => {
  const user_id = Number(req.body.user_id);
  const month = String(req.body.month || currentMonth()).trim();
  const amount = Number(req.body.amount);
  const date = String(req.body.date || new Date().toISOString().slice(0, 10));
  const note = req.body.note ? String(req.body.note) : null;
  if (!user_id || !(await get('SELECT 1 AS x FROM users WHERE id = ?', [user_id]))) {
    return res.status(400).json({ error: 'Membre invalide.' });
  }
  if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: 'Mois invalide (format AAAA-MM).' });
  if (!(amount > 0)) return res.status(400).json({ error: 'Montant invalide.' });
  const member = await get('SELECT name FROM users WHERE id = ?', [user_id]);
  const info = await run(
    'INSERT INTO cotisations (user_id, month, amount, date, note, recorded_by) VALUES (?, ?, ?, ?, ?, ?)',
    [user_id, month, amount, date, note, req.user.id]
  );
  await notifyAdmins(req.user.id, '💰 Cotisation enregistrée', `${req.user.name} a enregistré une cotisation de ${amount} pour ${member ? member.name : 'membre #' + user_id} (${month}).`);
  res.status(201).json(await get('SELECT * FROM cotisations WHERE id = ?', [info.lastInsertRowid]));
}));

app.delete('/api/cotisations/:id', requireAuth, isFinance, ah(async (req, res) => {
  const id = Number(req.params.id);
  const row = await get('SELECT id FROM cotisations WHERE id = ?', [id]);
  if (!row) return res.status(404).json({ error: 'Cotisation introuvable.' });
  await run('DELETE FROM cotisations WHERE id = ?', [id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Opérations de caisse (sorties / soutiens / dépenses)
// ---------------------------------------------------------------------------
const OP_LABELS = {
  visite: 'Visite mensuelle',
  mariage: 'Mariage',
  bapteme: 'Baptême',
  deces: 'Décès',
  hospitalisation: 'Hospitalisation',
  depense: 'Dépense',
  autre: 'Autre'
};

app.get('/api/operations', requireAuth, ah(async (req, res) => {
  let sql = `SELECT o.*, u.name AS beneficiary_name FROM operations o LEFT JOIN users u ON u.id = o.beneficiary`;
  const params = [];
  const where = [];
  if (req.query.month) { where.push("substr(o.date, 1, 7) = ?"); params.push(req.query.month); }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY o.date DESC, o.id DESC';
  res.json(await all(sql, params));
}));

app.post('/api/operations', requireAuth, requireRole('comptable'), ah(async (req, res) => {
  const type = String(req.body.type || '').trim();
  if (!OP_LABELS[type]) return res.status(400).json({ error: 'Type d\'opération invalide.' });
  const amount = Number(req.body.amount);
  const date = String(req.body.date || new Date().toISOString().slice(0, 10));
  const label = req.body.label ? String(req.body.label) : null;
  const beneficiary = req.body.beneficiary ? Number(req.body.beneficiary) : null;
  if (!(amount > 0)) return res.status(400).json({ error: 'Montant invalide.' });
  if (beneficiary && !(await get('SELECT 1 AS x FROM users WHERE id = ?', [beneficiary]))) {
    return res.status(400).json({ error: 'Membre bénéficiaire invalide.' });
  }
  const info = await run(
    'INSERT INTO operations (type, beneficiary, amount, date, label, recorded_by) VALUES (?, ?, ?, ?, ?, ?)',
    [type, beneficiary, amount, date, label, req.user.id]
  );
  const benName = beneficiary ? (await get('SELECT name FROM users WHERE id = ?', [beneficiary])) : null;
  await notifyAllMembers(req.user.id, '🧾 Sortie de caisse enregistrée', `${req.user.name} a enregistré une sortie : ${OP_LABELS[type]} de ${amount}${benName ? ' pour ' + benName.name : ''}${label ? ' (« ' + label + ' »)' : ''} (${date}).`);
  res.status(201).json(await get('SELECT * FROM operations WHERE id = ?', [info.lastInsertRowid]));
}));

app.delete('/api/operations/:id', requireAuth, requireRole('comptable'), ah(async (req, res) => {
  const id = Number(req.params.id);
  const row = await get('SELECT id FROM operations WHERE id = ?', [id]);
  if (!row) return res.status(404).json({ error: 'Opération introuvable.' });
  await run('DELETE FROM operations WHERE id = ?', [id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Visites mensuelles
// Chaque mois : une visite avec cotisations des membres.
// Les admins/comptables voient tout ; les membres simples ne voient que
// la date et le nom de la personne visitée.
// ---------------------------------------------------------------------------
app.get('/api/visites', requireAuth, ah(async (req, res) => {
  const visites = await all('SELECT * FROM visites ORDER BY visit_date DESC, id DESC');
  const isFinanceRole = ['admin', 'comptable'].includes(req.user.role);
  if (!isFinanceRole) {
    // Membres simples : date + nom visité uniquement
    return res.json(visites.map(v => ({ id: v.id, visit_date: v.visit_date, visited_name: v.visited_name })));
  }
  // Admins/comptables : détails complets avec contributions
  const result = [];
  for (const v of visites) {
    const contribs = await all(
      `SELECT vc.*, u.name AS member_name FROM visite_contribs vc
       LEFT JOIN users u ON u.id = vc.user_id WHERE vc.visite_id = ? ORDER BY u.name`,
      [v.id]
    );
    const total = contribs.reduce((s, c) => s + Number(c.amount), 0);
    result.push({ ...v, contribs, total });
  }
  res.json(result);
}));

app.post('/api/visites', requireAuth, isFinance, ah(async (req, res) => {
  const month = String(req.body.month || currentMonth()).trim();
  const visit_date = String(req.body.visit_date || new Date().toISOString().slice(0, 10)).trim();
  const visited_name = String(req.body.visited_name || '').trim();
  const note = req.body.note ? String(req.body.note) : null;
  if (!visited_name) return res.status(400).json({ error: 'Le nom de la personne visitée est obligatoire.' });
  if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: 'Mois invalide (format AAAA-MM).' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(visit_date)) return res.status(400).json({ error: 'Date invalide.' });
  const info = await run(
    'INSERT INTO visites (month, visit_date, visited_name, note, created_by) VALUES (?, ?, ?, ?, ?)',
    [month, visit_date, visited_name, note, req.user.id]
  );
  await notifyAdmins(req.user.id, '🚗 Visite mensuelle créée', `${req.user.name} a créé la visite « ${visited_name} » du ${visit_date} (${month}).`);
  res.status(201).json(await get('SELECT * FROM visites WHERE id = ?', [info.lastInsertRowid]));
}));

app.delete('/api/visites/:id', requireAuth, isFinance, ah(async (req, res) => {
  const id = Number(req.params.id);
  const v = await get('SELECT id, visited_name, visit_date, month FROM visites WHERE id = ?', [id]);
  if (!v) return res.status(404).json({ error: 'Visite introuvable.' });
  await run('DELETE FROM visite_contribs WHERE visite_id = ?', [id]);
  await run('DELETE FROM visites WHERE id = ?', [id]);
  await notifyAdmins(req.user.id, '🚗 Visite supprimée', `${req.user.name} a supprimé la visite « ${v.visited_name} » du ${v.visit_date} (${v.month}).`);
  res.json({ ok: true });
}));

// Ajouter une contribution à une visite
app.post('/api/visites/:id/contribs', requireAuth, isFinance, ah(async (req, res) => {
  const id = Number(req.params.id);
  const v = await get('SELECT * FROM visites WHERE id = ?', [id]);
  if (!v) return res.status(404).json({ error: 'Visite introuvable.' });
  const user_id = Number(req.body.user_id);
  const amount = Number(req.body.amount);
  if (!user_id || !(await get('SELECT 1 AS x FROM users WHERE id = ?', [user_id]))) {
    return res.status(400).json({ error: 'Membre invalide.' });
  }
  if (!(amount > 0)) return res.status(400).json({ error: 'Montant invalide.' });
  const info = await run(
    'INSERT INTO visite_contribs (visite_id, user_id, amount) VALUES (?, ?, ?)',
    [id, user_id, amount]
  );
  res.status(201).json(await get('SELECT * FROM visite_contribs WHERE id = ?', [info.lastInsertRowid]));
}));

// Supprimer une contribution
app.delete('/api/visites/:id/contribs/:cid', requireAuth, isFinance, ah(async (req, res) => {
  const cid = Number(req.params.cid);
  await run('DELETE FROM visite_contribs WHERE id = ?', [cid]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Fonctions de rapport réutilisables
// ---------------------------------------------------------------------------
async function buildMonthlyReport(month) {
  const settings = await getSettings();
  const entries = Number((await get('SELECT COALESCE(SUM(amount), 0) AS total FROM cotisations WHERE month = ?', [month])).total);
  const ops = await all('SELECT type, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS n FROM operations WHERE substr(date,1,7) = ? GROUP BY type', [month]);
  const exits = ops.reduce((s, o) => s + Number(o.total), 0);
  const totalCotisBefore = Number((await get('SELECT COALESCE(SUM(amount), 0) AS total FROM cotisations WHERE month < ?', [month])).total);
  const totalOpsBefore = Number((await get('SELECT COALESCE(SUM(amount), 0) AS total FROM operations WHERE substr(date,1,7) < ?', [month])).total);
  const totalBefore = totalCotisBefore - totalOpsBefore;
  const exitsByType = ops
    .map(o => ({ type: o.type, label: OP_LABELS[o.type] || o.type, total: Number(o.total), count: Number(o.n) }))
    .sort((a, b) => b.total - a.total);
  const cotisations = await all(
    'SELECT c.*, u.name AS member_name FROM cotisations c JOIN users u ON u.id = c.user_id WHERE c.month = ? ORDER BY u.name',
    [month]
  );
  const opsList = await all(
    'SELECT o.*, u.name AS beneficiary_name FROM operations o LEFT JOIN users u ON u.id = o.beneficiary WHERE substr(o.date,1,7) = ? ORDER BY o.date',
    [month]
  );
  const membersCount = Number((await get('SELECT COUNT(*) AS n FROM users WHERE status = ?', ['active'])).n);
  return {
    month, currency: settings.currency,
    cotisation_amount: Number(settings.cotisation_amount),
    entries, exits, balance: entries - exits,
    openingBalance: totalBefore, closingBalance: totalBefore + entries - exits,
    exitsByType, cotisations, opsList, membersCount
  };
}

async function buildStatus(month) {
  const settings = await getSettings();
  const cotisation_amount = Number(settings.cotisation_amount);
  const members = await all('SELECT id, name, phone, join_month FROM users WHERE status = ? ORDER BY name', ['active']);
  const allCotis = await all('SELECT user_id, month, amount FROM cotisations');
  const byUser = new Map();
  for (const c of allCotis) {
    if (!byUser.has(c.user_id)) byUser.set(c.user_id, []);
    byUser.get(c.user_id).push(c);
  }
  const result = members.map(m => {
    const rows = byUser.get(m.id) || [];
    const start = m.join_month <= month ? m.join_month : month;
    const dueMonths = monthList(start, month);
    const paidSet = new Set(rows.map(r => r.month));
    const missing = dueMonths.filter(x => !paidSet.has(x));
    const future = [...new Set(rows.map(r => r.month))].filter(x => x > month).sort();
    const totalPaid = rows.reduce((s, r) => s + Number(r.amount), 0);
    return {
      id: m.id, name: m.name, phone: m.phone, join_month: m.join_month,
      dueMonths: dueMonths.length, paidPhases: dueMonths.length - missing.length,
      missingMonths: missing, lateMonths: missing.length,
      lateAmount: missing.length * cotisation_amount,
      advanceMonths: future, advanceCount: future.length,
      isLate: missing.length > 0, isAdvance: future.length > 0, totalPaid
    };
  });
  return { month, cotisation_amount, currency: settings.currency, members: result };
}

// ---------------------------------------------------------------------------
// Bilan mensuel & statut des membres
// ---------------------------------------------------------------------------
app.get('/api/report/monthly', requireAuth, ah(async (req, res) => {
  res.json(await buildMonthlyReport(String(req.query.month || currentMonth())));
}));

app.get('/api/report/status', requireAuth, ah(async (req, res) => {
  res.json(await buildStatus(String(req.query.month || currentMonth())));
}));

// ---------------------------------------------------------------------------
// Rotation des visites mensuelles
// ---------------------------------------------------------------------------
function lastSundayOfMonth(month) {
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(y, m, 0);
  const day = lastDay.getDay();
  const diff = day === 0 ? 0 : day;
  const sunday = new Date(y, m - 1, lastDay.getDate() - diff);
  return sunday.toISOString().slice(0, 10);
}

app.get('/api/visits/next', requireAuth, ah(async (req, res) => {
  const month = String(req.query.month || currentMonth());
  const members = await all('SELECT id, name, phone, join_month FROM users WHERE status = ? ORDER BY join_month, name', ['active']);
  const visits = await all(
    "SELECT beneficiary, MAX(date) AS last_visit FROM operations WHERE type = 'visite' AND beneficiary IS NOT NULL GROUP BY beneficiary"
  );
  const visitMap = {};
  visits.forEach(v => { visitMap[v.beneficiary] = v.last_visit; });
  members.sort((a, b) => {
    const aDate = visitMap[a.id] || '0000-00-00';
    const bDate = visitMap[b.id] || '0000-00-00';
    return aDate.localeCompare(bDate);
  });
  const queue = members.map((m, i) => ({
    ...m,
    lastVisitDate: visitMap[m.id] || null,
    position: i + 1
  }));
  res.json({
    month,
    next: queue[0] || null,
    queue: queue.slice(0, 5),
    visitDate: lastSundayOfMonth(month),
    totalMembers: members.length,
    visitedCount: Object.keys(visitMap).length
  });
}));

app.get('/api/visits/history', requireAuth, ah(async (req, res) => {
  const rows = await all(
    `SELECT o.*, u.name AS beneficiary_name FROM operations o
     LEFT JOIN users u ON u.id = o.beneficiary
     WHERE o.type = 'visite' ORDER BY o.date DESC LIMIT 30`
  );
  res.json(rows);
}));

// ---------------------------------------------------------------------------
// Notifications / Rappels
// ---------------------------------------------------------------------------
app.get('/api/notifications', requireAuth, ah(async (req, res) => {
  const rows = await all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  res.json(rows.map(r => ({ ...r, is_read: !!r.is_read })));
}));

app.patch('/api/notifications/:id/read', requireAuth, ah(async (req, res) => {
  await run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
  res.json({ ok: true });
}));

app.post('/api/notifications/mark-all-read', requireAuth, ah(async (req, res) => {
  await run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.user.id]);
  res.json({ ok: true });
}));

app.post('/api/notifications/send-reminders', requireAuth, isFinance, ah(async (req, res) => {
  const month = String(req.body.month || currentMonth());
  const rep = await buildStatus(month);
  const late = rep.members.filter(m => m.isLate);
  let count = 0;
  for (const m of late) {
    const title = `Rappel de cotisation — ${m.lateMonths} mois en retard`;
    const body = `Bonjour ${m.name}, vous avez ${m.lateMonths} mois de cotisation non réglé(s) : ${m.missingMonths.map(x => {
      const [y, mo] = x.split('-'); const names = ['jan','fév','mar','avr','mai','juin','juil','août','sept','oct','nov','déc'];
      return `${names[Number(mo)-1]} ${y}`;
    }).join(', ')}. Montant dû : ${m.lateAmount} ${rep.currency}. Merci de régulariser rapidement.`;
    await run('INSERT INTO notifications (user_id, title, body, type) VALUES (?, ?, ?, ?)', [m.id, title, body, 'reminder']);
    count++;
  }
  res.json({ sent: count, month });
}));

// ---------------------------------------------------------------------------
// Règles et accords du groupe
// Lecture pour tous les membres, modification réservée aux administrateurs.
// ---------------------------------------------------------------------------
app.get('/api/rules', requireAuth, ah(async (req, res) => {
  const rows = await all(
    `SELECT r.*, u.name AS author_name FROM rules r
     LEFT JOIN users u ON u.id = r.created_by
     ORDER BY r.rule_date DESC, r.id DESC`
  );
  res.json(rows);
}));

app.post('/api/rules', requireAuth, isAdmin, ah(async (req, res) => {
  const title = String(req.body.title || '').trim();
  const text = String(req.body.text || '').trim();
  const rule_date = String(req.body.rule_date || new Date().toISOString().slice(0, 10)).trim();
  if (!title) return res.status(400).json({ error: 'Le titre de la règle est obligatoire.' });
  if (!text) return res.status(400).json({ error: 'Le texte de la règle est obligatoire.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rule_date)) return res.status(400).json({ error: 'Date invalide.' });
  const info = await run(
    'INSERT INTO rules (title, text, rule_date, created_by) VALUES (?, ?, ?, ?)',
    [title, text, rule_date, req.user.id]
  );
  await notifyAdmins(req.user.id, '📜 Nouvelle règle ajoutée', `${req.user.name} a ajouté la règle « ${title} » (du ${rule_date}).`);
  res.status(201).json(await get(
    `SELECT r.*, u.name AS author_name FROM rules r LEFT JOIN users u ON u.id = r.created_by WHERE r.id = ?`,
    [info.lastInsertRowid]
  ));
}));

app.patch('/api/rules/:id', requireAuth, isAdmin, ah(async (req, res) => {
  const id = Number(req.params.id);
  const rule = await get('SELECT * FROM rules WHERE id = ?', [id]);
  if (!rule) return res.status(404).json({ error: 'Règle introuvable.' });
  const title = req.body.title !== undefined ? String(req.body.title).trim() : rule.title;
  const text = req.body.text !== undefined ? String(req.body.text).trim() : rule.text;
  const rule_date = req.body.rule_date !== undefined ? String(req.body.rule_date).trim() : rule.rule_date;
  if (!title) return res.status(400).json({ error: 'Le titre de la règle est obligatoire.' });
  if (!text) return res.status(400).json({ error: 'Le texte de la règle est obligatoire.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rule_date)) return res.status(400).json({ error: 'Date invalide.' });
  await run(
    "UPDATE rules SET title = ?, text = ?, rule_date = ?, updated_at = datetime('now') WHERE id = ?",
    [title, text, rule_date, id]
  );
  await notifyAdmins(req.user.id, '📜 Règle modifiée', `${req.user.name} a modifié la règle « ${title} » (du ${rule_date}).`);
  res.json(await get(
    `SELECT r.*, u.name AS author_name FROM rules r LEFT JOIN users u ON u.id = r.created_by WHERE r.id = ?`,
    [id]
  ));
}));

app.delete('/api/rules/:id', requireAuth, isAdmin, ah(async (req, res) => {
  const id = Number(req.params.id);
  const rule = await get('SELECT id, title, rule_date FROM rules WHERE id = ?', [id]);
  if (!rule) return res.status(404).json({ error: 'Règle introuvable.' });
  await run('DELETE FROM rules WHERE id = ?', [id]);
  await notifyAdmins(req.user.id, '📜 Règle supprimée', `${req.user.name} a supprimé la règle « ${rule.title} » (du ${rule.rule_date}).`);
  res.json({ ok: true });
}));

// Partage privé d'une règle : crée une notification personnelle pour chaque
// destinataire. Si aucun destinataire n'est précisé -> tous les membres actifs.
app.post('/api/rules/:id/share', requireAuth, isAdmin, ah(async (req, res) => {
  const id = Number(req.params.id);
  const rule = await get('SELECT * FROM rules WHERE id = ?', [id]);
  if (!rule) return res.status(404).json({ error: 'Règle introuvable.' });

  let targets;
  const ids = Array.isArray(req.body.user_ids) ? req.body.user_ids.map(Number).filter(Boolean) : null;
  if (ids && ids.length) {
    targets = await all(
      `SELECT id, name FROM users WHERE status = 'active' AND id IN (${ids.map(() => '?').join(',')})`,
      ids
    );
  } else {
    targets = await all("SELECT id, name FROM users WHERE status = 'active'");
  }

  const title = `📜 Règle : ${rule.title}`;
  const body = `${rule.text}\n\n(Date de la règle : ${rule.rule_date})`;
  for (const t of targets) {
    await run('INSERT INTO notifications (user_id, title, body, type) VALUES (?, ?, ?, ?)', [t.id, title, body, 'rule']);
  }
  res.json({ ok: true, shared: targets.length });
}));

// ---------------------------------------------------------------------------
// Export Excel / CSV du bilan
// ---------------------------------------------------------------------------
app.get('/api/export/bilan', requireAuth, ah(async (req, res) => {
  const month = String(req.query.month || currentMonth());
  const format = String(req.query.format || 'xls');
  const rep = await buildMonthlyReport(month);
  const groupName = (await getSettings()).group_name;
  const today = new Date().toLocaleDateString('fr-FR');

  if (format === 'csv') {
    let csv = `Caisse ${groupName};Bilan de;${month}\nGenere le;${today}\n\n`;
    csv += `ENTREES (Cotisations)\nMembre;Date;Montant\n`;
    rep.cotisations.forEach(c => { csv += `"${c.member_name}";${c.date};${c.amount}\n`; });
    csv += `;Total entrees;${rep.entries}\n\n`;
    csv += `SORTIES\nType;Date;Beneficiaire;Montant\n`;
    rep.opsList.forEach(o => { csv += `"${OP_LABELS[o.type]||o.type}";${o.date};"${o.beneficiary_name||''}";${o.amount}\n`; });
    csv += `;;Total sorties;${rep.exits}\n\n`;
    csv += `Solde ouverture;${rep.openingBalance}\nSolde cloture;${rep.closingBalance}\n`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bilan-${month}.csv"`);
    res.send('\uFEFF' + csv);
  } else {
    let html = `<html><head><meta charset="UTF-8"><style>body{font-family:sans-serif}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:6px 10px}th{background:#18181b;color:#fff}.tot{font-weight:bold;background:#fef3c7}h2{color:#18181b}</style></head><body>`;
    html += `<h2>Caisse ${escapeHtml(groupName)} — Bilan de ${escapeHtml(month)}</h2>`;
    html += `<p>Généré le ${today}</p>`;
    html += `<h3>Entrées (cotisations)</h3><table><tr><th>Membre</th><th>Date</th><th style="text-align:right">Montant</th></tr>`;
    rep.cotisations.forEach(c => { html += `<tr><td>${escapeHtml(c.member_name)}</td><td>${c.date}</td><td style="text-align:right">${Number(c.amount).toLocaleString('fr-FR')}</td></tr>`; });
    html += `<tr class="tot"><td colspan="2">Total entrées</td><td style="text-align:right">${rep.entries.toLocaleString('fr-FR')}</td></tr></table>`;
    html += `<h3>Sorties</h3><table><tr><th>Type</th><th>Date</th><th>Bénéficiaire</th><th style="text-align:right">Montant</th></tr>`;
    rep.opsList.forEach(o => { html += `<tr><td>${escapeHtml(OP_LABELS[o.type]||o.type)}</td><td>${o.date}</td><td>${escapeHtml(o.beneficiary_name||'—')}</td><td style="text-align:right">${Number(o.amount).toLocaleString('fr-FR')}</td></tr>`; });
    html += `<tr class="tot"><td colspan="3">Total sorties</td><td style="text-align:right">${rep.exits.toLocaleString('fr-FR')}</td></tr></table>`;
    html += `<h3>Synthèse</h3><table><tr><td>Solde d'ouverture</td><td style="text-align:right">${rep.openingBalance.toLocaleString('fr-FR')}</td></tr>`;
    html += `<tr><td>Entrées du mois</td><td style="text-align:right">+ ${rep.entries.toLocaleString('fr-FR')}</td></tr>`;
    html += `<tr><td>Sorties du mois</td><td style="text-align:right">- ${rep.exits.toLocaleString('fr-FR')}</td></tr>`;
    html += `<tr class="tot"><td>Solde de clôture</td><td style="text-align:right">${rep.closingBalance.toLocaleString('fr-FR')}</td></tr></table>`;
    html += `</body></html>`;
    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bilan-${month}.xls"`);
    res.send(html);
  }
}));

// Export Excel / CSV du bilan des visites mensuelles
// ---------------------------------------------------------------------------
app.get('/api/export/visites', requireAuth, isFinance, ah(async (req, res) => {
  const month = req.query.month ? String(req.query.month) : null;
  const format = String(req.query.format || 'xls');
  const groupName = (await getSettings()).group_name;
  const today = new Date().toLocaleDateString('fr-FR');

  let visites;
  if (month) {
    visites = await all('SELECT * FROM visites WHERE month = ? ORDER BY visit_date DESC, id DESC', [month]);
  } else {
    visites = await all('SELECT * FROM visites ORDER BY month DESC, visit_date DESC, id DESC');
  }

  // Récupérer les contributions pour chaque visite
  const data = [];
  let grandTotal = 0;
  for (const v of visites) {
    const contribs = await all(
      `SELECT vc.*, u.name AS member_name FROM visite_contribs vc
       LEFT JOIN users u ON u.id = vc.user_id WHERE vc.visite_id = ? ORDER BY u.name`,
      [v.id]
    );
    const total = contribs.reduce((s, c) => s + Number(c.amount), 0);
    grandTotal += total;
    data.push({ ...v, contribs, total });
  }

  const title = month ? `Visites de ${month}` : 'Toutes les visites';

  if (format === 'csv') {
    let csv = `Caisse ${groupName};${title}\nGenere le;${today}\n\n`;
    for (const v of data) {
      csv += `Visite;${v.visited_name};Date;${v.visit_date};Mois;${v.month}\n`;
      csv += `Membre;Montant\n`;
      v.contribs.forEach(c => { csv += `"${c.member_name}";${c.amount}\n`; });
      csv += `Total visite;${v.total}\n\n`;
    }
    csv += `TOTAL GENERAL;${grandTotal}\n`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="visites${month ? '-' + month : ''}.csv"`);
    res.send('\uFEFF' + csv);
  } else {
    let html = `<html><head><meta charset="UTF-8"><style>body{font-family:sans-serif}table{border-collapse:collapse;width:100%;margin-bottom:20px}th,td{border:1px solid #999;padding:6px 10px}th{background:#18181b;color:#fff}.tot{font-weight:bold;background:#fef3c7}h2{color:#18181b}h3{color:#18181b;margin-top:16px}</style></head><body>`;
    html += `<h2>Caisse ${escapeHtml(groupName)} — ${escapeHtml(title)}</h2>`;
    html += `<p>Généré le ${today}</p>`;
    for (const v of data) {
      html += `<h3>🚗 ${escapeHtml(v.visited_name)} — ${v.visit_date} (${v.month})</h3>`;
      html += `<table><tr><th>Membre</th><th style="text-align:right">Montant</th></tr>`;
      if (v.contribs.length) {
        v.contribs.forEach(c => {
          html += `<tr><td>${escapeHtml(c.member_name)}</td><td style="text-align:right">${Number(c.amount).toLocaleString('fr-FR')}</td></tr>`;
        });
        html += `<tr class="tot"><td>Total</td><td style="text-align:right">${v.total.toLocaleString('fr-FR')}</td></tr>`;
      } else {
        html += `<tr><td colspan="2">Aucune cotisation</td></tr>`;
      }
      html += `</table>`;
    }
    html += `<h3>Total général : ${grandTotal.toLocaleString('fr-FR')}</h3>`;
    html += `</body></html>`;
    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="visites${month ? '-' + month : ''}.xls"`);
    res.send(html);
  }
}));

// ---------------------------------------------------------------------------
// Middleware d'erreur (routes async)
// ---------------------------------------------------------------------------
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Erreur serveur. Réessayez.' });
});

// ---------------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------------
init()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`\n  Caisse — serveur démarré sur le port ${PORT}\n`);
    });
  })
  .catch(err => {
    console.error('Erreur à l\'initialisation de la base de données :', err);
    process.exit(1);
  });
