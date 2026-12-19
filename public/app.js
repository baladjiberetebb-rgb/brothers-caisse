'use strict';

/* =========================================================================
   Caisse Brothers — logique de l'interface
   ========================================================================= */

const state = {
  token: null,
  user: null,
  settings: null,
  tab: null,
  month: new Date().toISOString().slice(0, 7)
};

const $ = (sel) => document.querySelector(sel);
const el = (id) => document.getElementById(id);

/* --------------------- Utilitaires --------------------- */
function fmt(n, currency) {
  const cur = currency || (state.settings && state.settings.currency) || 'FCFA';
  const val = Number(n || 0);
  return val.toLocaleString('fr-FR', { maximumFractionDigits: 0 }) + ' ' + cur;
}
function monthLabel(m) {
  const [y, mo] = m.split('-').map(Number);
  const names = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
  return `${names[mo - 1]} ${y}`;
}
const ROLE_LABEL = { admin: 'Administrateur', comptable: 'Comptable', membre: 'Membre' };
const OP_ICON = { visite: '🚗', mariage: '💍', bapteme: '🍼', deces: '🕯️', hospitalisation: '🏥', depense: '🧾', autre: '📌' };

// Classe du trait de couleur selon la situation de cotisation du membre :
// vert = à jour · orange = en avance · rouge = 1 à 3 mois de retard · noir = plus de 3 mois
function cotiTrait(m) {
  if (!m) return '';
  if (m.isLate) return m.lateMonths > 3 ? 'trait-black' : 'trait-red';
  if (m.isAdvance) return 'trait-orange';
  return 'trait-green';
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

async function api(pathName, options = {}) {
  const opts = {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined
  };
  if (state.token) opts.headers['Authorization'] = 'Bearer ' + state.token;
  const res = await fetch('/api' + pathName, opts);
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'Erreur serveur');
    err.status = res.status;
    throw err;
  }
  return data;
}

function flash(msg, type = 'ok') {
  const box = el('flash');
  box.textContent = msg;
  box.className = 'flash ' + type;
  box.classList.remove('hidden');
  clearTimeout(flash._t);
  flash._t = setTimeout(() => box.classList.add('hidden'), 4000);
}

/* --------------------- Modal --------------------- */
function openModal(html) {
  el('modal').innerHTML = html;
  el('modal-backdrop').classList.remove('hidden');
}
function closeModal() {
  el('modal-backdrop').classList.add('hidden');
  el('modal').innerHTML = '';
}
el('modal-backdrop').addEventListener('click', (e) => {
  if (e.target === el('modal-backdrop')) closeModal();
});

/* =========================================================================
   AUTHENTIFICATION
   ========================================================================= */
let authPhone = '';

el('btn-check-phone').addEventListener('click', checkPhone);
el('auth-phone').addEventListener('keydown', e => { if (e.key === 'Enter') checkPhone(); });
el('auth-password').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
el('btn-login').addEventListener('click', doLogin);
el('btn-create').addEventListener('click', doCreatePassword);
el('btn-back-phone').addEventListener('click', backToPhone);
el('btn-back-phone2').addEventListener('click', backToPhone);

function showAuthError(msg) {
  const box = el('auth-error');
  box.textContent = msg;
  box.classList.remove('hidden');
}
function clearAuthError() { el('auth-error').classList.add('hidden'); }

function backToPhone() {
  clearAuthError();
  el('auth-step-password').classList.add('hidden');
  el('auth-step-create').classList.add('hidden');
  el('auth-step-phone').classList.remove('hidden');
  el('auth-password').value = '';
  el('create-password').value = '';
  el('create-password2').value = '';
}

async function checkPhone() {
  clearAuthError();
  const phone = el('auth-phone').value.trim();
  if (!phone) return showAuthError('Entrez votre numéro de téléphone.');
  try {
    const r = await api('/auth/check-phone', { method: 'POST', body: { phone } });
    authPhone = phone;
    el('auth-step-phone').classList.add('hidden');
    if (r.hasPassword) {
      el('auth-name').textContent = r.name;
      el('auth-step-password').classList.remove('hidden');
      el('auth-password').focus();
    } else {
      el('create-name').textContent = r.name;
      el('auth-step-create').classList.remove('hidden');
      el('create-password').focus();
    }
  } catch (e) {
    showAuthError(e.message);
  }
}

async function doLogin() {
  clearAuthError();
  const password = el('auth-password').value;
  if (!password) return showAuthError('Entrez votre mot de passe.');
  try {
    const r = await api('/auth/login', { method: 'POST', body: { phone: authPhone, password } });
    onLoggedIn(r);
  } catch (e) {
    showAuthError(e.message);
  }
}

async function doCreatePassword() {
  clearAuthError();
  const p1 = el('create-password').value;
  const p2 = el('create-password2').value;
  if (p1.length < 4) return showAuthError('Le mot de passe doit contenir au moins 4 caractères.');
  if (p1 !== p2) return showAuthError('Les deux mots de passe ne correspondent pas.');
  try {
    const r = await api('/auth/set-password', { method: 'POST', body: { phone: authPhone, password: p1 } });
    onLoggedIn(r);
  } catch (e) {
    showAuthError(e.message);
  }
}

function onLoggedIn(r) {
  state.token = r.token;
  state.user = r.user;
  localStorage.setItem('brothers_token', r.token);
  el('auth-screen').classList.add('hidden');
  el('app-screen').classList.remove('hidden');
  startApp();
}

el('btn-logout').addEventListener('click', logout);
document.addEventListener('click', (event) => {
  const menu = el('header-menu');
  if (!menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', (event) => {
  const menu = el('header-menu');
  if (event.key === 'Escape' && menu.open) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});
function logout() {
  el('header-menu').open = false;
  state.token = null;
  state.user = null;
  localStorage.removeItem('brothers_token');
  el('app-screen').classList.add('hidden');
  el('auth-screen').classList.remove('hidden');
  backToPhone();
  el('auth-phone').value = '';
}

/* =========================================================================
   DÉMARRAGE DE L'APPLICATION
   ========================================================================= */
async function startApp() {
  state.settings = await api('/settings');
  el('group-name').textContent = state.settings.group_name;
  if (state.user.role === 'membre') state.month = state.user.join_month || state.month;

  el('current-month-label').textContent = monthLabel(state.month);

  // Badge de notifications
  await fetchNotifications();

  renderTabs();
  state.tab = 'accueil';
  render();
}

/* --------------------- Notifications --------------------- */
let notifCount = 0;

async function fetchNotifications() {
  try {
    const list = await api('/notifications');
    notifCount = list.filter(n => !n.is_read).length;
    renderNotifBadge();
  } catch { /* ignore */ }
}

function renderNotifBadge() {
  const btn = el('btn-notif');
  const badge = btn.querySelector('.notif-count');
  if (notifCount > 0) {
    badge.textContent = notifCount > 99 ? '99+' : notifCount;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

el('btn-notif').addEventListener('click', openNotifications);

async function openNotifications() {
  const list = await api('/notifications');
  openModal(`
    <h3>🔔 Notifications</h3>
    <p class="modal-desc">${list.length} notification(s) — ${list.filter(n => !n.is_read).length} non lue(s)</p>
    <div class="modal-actions" style="justify-content:flex-start;margin-bottom:12px">
      <button class="btn btn-ghost btn-xs" id="notif-markall">Tout marquer comme lu</button>
    </div>
    <div class="notif-list">
      ${list.length ? list.map(n => `
        <div class="notif-item ${n.is_read ? 'read' : 'unread'}">
          <div class="notif-title">${escapeHtml(n.title)}</div>
          ${n.body ? `<div class="notif-body">${escapeHtml(n.body)}</div>` : ''}
          <div class="notif-date">${new Date(n.created_at).toLocaleString('fr-FR')}</div>
          ${!n.is_read ? `<button class="btn btn-ghost btn-xs" data-read="${n.id}" style="margin-top:6px">Marquer comme lu</button>` : ''}
        </div>
      `).join('') : '<div class="empty">Aucune notification.</div>'}
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="notif-close">Fermer</button>
    </div>
  `);
  el('notif-close').addEventListener('click', closeModal);
  const ma = el('notif-markall');
  if (ma) ma.addEventListener('click', async () => {
    await api('/notifications/mark-all-read', { method: 'POST' });
    await fetchNotifications();
    closeModal();
    flash('Notifications marquées comme lues.');
  });
  el('modal').querySelectorAll('[data-read]').forEach(b => {
    b.addEventListener('click', async () => {
      await api('/notifications/' + b.dataset.read + '/read', { method: 'PATCH' });
      await fetchNotifications();
      openNotifications();
    });
  });
}

// Toutes les sections disponibles (pour la grille de l'accueil et tabs desktop)
const SECTIONS = {
  dashboard:   { id: 'dashboard',   label: 'Tableau de bord', icon: '🏠', desc: 'Vue d\'ensemble de la caisse' },
  cotisations: { id: 'cotisations', label: 'Cotisations',     icon: '💰', desc: 'Enregistrer les cotisations mensuelles' },
  operations:  { id: 'operations',  label: 'Soutiens & dépenses', icon: '💸', desc: 'Sorties de caisse' },
  bilan:       { id: 'bilan',       label: 'Bilan mensuel',   icon: '📊', desc: 'Récapitulatif mensuel détaillé' },
  status:      { id: 'status',      label: 'Retards / Avances', icon: '⚠️', desc: 'Situation des cotisations par membre' },
  rules:       { id: 'rules',       label: 'Règles & accords', icon: '📜', desc: 'Règles du groupe' },
  members:     { id: 'members',     label: 'Membres',         icon: '👥', desc: 'Gestion des membres' },
  visites:     { id: 'visites',     label: 'Visite mensuelle', icon: '🚗', desc: 'Cotisations de visite' },
  settings:    { id: 'settings',    label: 'Paramètres',      icon: '⚙️', desc: 'Configuration de l\'application' },
  me:          { id: 'me',          label: 'Mon espace',      icon: '👤', desc: 'Vos cotisations et votre profil' }
};

function tabsFor(role) {
  if (role === 'membre') return ['me', 'visites', 'rules', 'bilan'];
  const finance = ['dashboard', 'cotisations', 'operations', 'bilan', 'status', 'rules'];
  if (role === 'admin') finance.push('members', 'visites', 'settings');
  if (role === 'comptable') finance.push('members', 'visites');
  return finance;
}

// Navigation du bas mobile (4 onglets fixes)
function primaryTabsFor(role) {
  if (role === 'membre') return ['dashboard', 'cotisations', 'bilan'];
  return ['dashboard', 'members', 'cotisations', 'bilan'];
}

function bottomNavFor(role) {
  return primaryTabsFor(role);
}
const TAB_ICONS = {
  accueil: '🏠', dashboard: '🏠', cotisations: '💰', operations: '💸', bilan: '📊',
  status: '⚠️', rules: '📜', members: '👥', visites: '🚗',
  me: '👤', settings: '⚙️'
};

function renderTabs() {
  const role = state.user.role;
  const tabIds = [...new Set(['accueil', ...primaryTabsFor(role), ...tabsFor(role)])];
  const menuLinks = el('header-menu-links');
  menuLinks.innerHTML = tabIds.map(id => {
    const label = id === 'accueil' ? 'Accueil' : SECTIONS[id].label;
    return `<button type="button" class="header-menu-link ${state.tab === id ? 'active' : ''}" data-tab="${id}">${label}</button>`;
  }).join('');
  menuLinks.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      el('header-menu').open = false;
      state.tab = btn.dataset.tab;
      renderTabs();
      render();
    });
  });
  // Tabs du haut (desktop)
  el('tabs').innerHTML = ['accueil', ...primaryTabsFor(role)].map(id => {
    const t = id === 'accueil' ? { label: 'Accueil' } : SECTIONS[id];
    return `<button class="tab ${state.tab === id ? 'active' : ''}" data-tab="${id}">${t.label}</button>`;
  }).join('');
  el('tabs').querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => { state.tab = btn.dataset.tab; renderTabs(); render(); });
  });
  // Bottom-nav (mobile) : 4 onglets fixes
  const bottomIds = bottomNavFor(role);
  el('bottom-nav').innerHTML = bottomIds.map(id => {
    const t = id === 'accueil' ? { label: 'Accueil' } : SECTIONS[id];
    const active = state.tab === id || (id === 'accueil' && state.tab === 'accueil');
    return `<button class="bottom-nav-item ${active ? 'active' : ''}" data-tab="${id}">
      <span class="bn-icon">${TAB_ICONS[id] || '📌'}</span>
      <span>${t.label}</span>
    </button>`;
  }).join('');
  el('bottom-nav').querySelectorAll('.bottom-nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      state.tab = btn.dataset.tab;
      renderTabs();
      render();
    });
  });
}

async function render() {
  el('current-month-label').textContent = monthLabel(state.month);
  const view = el('view');
  view.innerHTML = '<div class="empty">Chargement…</div>';
  try {
    const renderers = {
      accueil: renderAccueil,
      dashboard: state.user.role === 'membre' ? renderMySpace : renderDashboard,
      cotisations: renderCotisations,
      visites: renderVisites,
      operations: renderOperations,
      bilan: renderBilan,
      status: renderStatus,
      members: renderMembers,
      settings: renderSettings,
      rules: renderRules,
      me: renderMySpace
    };
    await renderers[state.tab]();
  } catch (e) {
    view.innerHTML = `<div class="flash err">${escapeHtml(e.message)}</div>`;
  }
}

function monthNavBar(extraRight = '') {
  return `
    <div class="row-between">
      <div class="month-nav">
        <button class="btn btn-ghost btn-sm" id="m-prev">← Mois précédent</button>
        <input type="month" class="input" id="m-picker" value="${state.month}">
        <button class="btn btn-ghost btn-sm" id="m-next">Mois suivant →</button>
      </div>
      <div>${extraRight}</div>
    </div>`;
}
function bindMonthNav() {
  const shift = (delta) => {
    let [y, m] = state.month.split('-').map(Number);
    m += delta;
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }
    state.month = `${y}-${String(m).padStart(2, '0')}`;
    render();
  };
  const p = el('m-prev'), n = el('m-next'), pk = el('m-picker');
  if (p) p.addEventListener('click', () => shift(-1));
  if (n) n.addEventListener('click', () => shift(1));
  if (pk) pk.addEventListener('change', () => { state.month = pk.value; render(); });
}

/* =========================================================================
   TABLEAU DE BORD
   ========================================================================= */
async function renderAccueil() {
  const role = state.user.role;
  const ids = role === 'membre' ? primaryTabsFor(role) : [...primaryTabsFor(role), 'operations'];
  el('view').innerHTML = `
    <div class="accueil-hero">
      <div class="accueil-hello">Bonjour <strong>${escapeHtml(state.user.name)}</strong> 👋</div>
      <div class="accueil-sub">Bienvenue dans votre espace <strong>Caisse Brothers</strong>.</div>
    </div>
    <div class="accueil-grid">
      ${ids.map(id => {
        const s = SECTIONS[id];
        return `<button class="accueil-card" data-section="${id}">
          <div class="accueil-card-icon">${s.icon}</div>
          <div class="accueil-card-title">${s.label}</div>
          <div class="accueil-card-desc">${s.desc}</div>
        </button>`;
      }).join('')}
    </div>
  `;
  el('view').querySelectorAll('.accueil-card').forEach(card => {
    card.addEventListener('click', () => {
      state.tab = card.dataset.section;
      renderTabs();
      render();
    });
  });
}

async function renderDashboard() {
  const [rep, status, visits] = await Promise.all([
    api('/report/monthly?month=' + state.month),
    api('/report/status?month=' + state.month),
    api('/visits/next?month=' + state.month)
  ]);
  const late = status.members.filter(m => m.isLate);
  const advance = status.members.filter(m => m.isAdvance);

  el('view').innerHTML = `
    ${monthNavBar()}
    <div class="grid grid-4 section-gap">
      <div class="stat">
        <div class="stat-label">Solde de la caisse</div>
        <div class="stat-value ${rep.closingBalance >= 0 ? 'pos' : 'neg'}">${fmt(rep.closingBalance)}</div>
        <div class="stat-sub">Entrées cumulées − sorties cumulées</div>
      </div>
      <div class="stat blue">
        <div class="stat-label">Entrées du mois</div>
        <div class="stat-value pos">${fmt(rep.entries)}</div>
        <div class="stat-sub">${rep.cotisations.length} cotisation(s)</div>
      </div>
      <div class="stat red">
        <div class="stat-label">Sorties du mois</div>
        <div class="stat-value neg">${fmt(rep.exits)}</div>
        <div class="stat-sub">${rep.exitsByType.reduce((s, o) => s + o.count, 0)} opération(s)</div>
      </div>
      <div class="stat gold">
        <div class="stat-label">Solde du mois</div>
        <div class="stat-value ${rep.balance >= 0 ? 'pos' : 'neg'}">${fmt(rep.balance)}</div>
        <div class="stat-sub">Ouverture : ${fmt(rep.openingBalance)}</div>
      </div>
    </div>

    <div class="grid grid-2 section-gap">
      <div class="card visit-card">
        <div class="card-title">🚗 Prochaine visite — ${monthLabel(state.month)}</div>
        ${visits.next ? `
          <div class="visit-next">
            <div class="visit-name">${escapeHtml(visits.next.name)}</div>
            <div class="visit-date">📅 Dernier dimanche : <strong>${visits.visitDate}</strong></div>
            ${visits.next.lastVisitDate ? `<div class="muted" style="margin-top:6px">Dernière visite : ${visits.next.lastVisitDate}</div>` : '<div class="muted" style="margin-top:6px">🌟 N\'a jamais été visité</div>'}
          </div>
          <div class="section-gap">
            <div class="stat-label">File d'attente (${visits.queue.length})</div>
            <div class="visit-queue">
              ${visits.queue.map((m, i) => `<div class="queue-item ${i === 0 ? 'current' : ''}"><span class="pos-num">${i + 1}</span> ${escapeHtml(m.name)}${m.lastVisitDate ? ` <span class="muted">(${m.lastVisitDate})</span>` : ' <span class="muted">(jamais)</span>'}</div>`).join('')}
            </div>
          </div>
        ` : '<div class="empty">Aucun membre actif.</div>'}
      </div>

      <div class="card">
        <div class="card-title">📊 Situation des membres</div>
        <div class="grid grid-2">
          <div>
            <div class="stat-label">En retard</div>
            <div class="stat-value neg" style="font-size:22px">${late.length}</div>
          </div>
          <div>
            <div class="stat-label">En avance</div>
            <div class="stat-value" style="font-size:22px;color:var(--blue-600)">${advance.length}</div>
          </div>
        </div>
        <div class="section-gap">
          <div class="muted">Membres actifs : <strong>${rep.membersCount}</strong></div>
          <div class="muted">Cotisation mensuelle : <strong>${fmt(rep.cotisation_amount)}</strong></div>
        </div>
        ${late.length > 0 ? `<div class="section-gap"><button class="btn btn-gold btn-sm" id="send-reminders">📤 Envoyer des rappels aux retardataires (${late.length})</button></div>` : ''}
        <div class="section-gap">
          <button class="btn btn-ghost btn-sm" id="go-status">Voir le détail retard / avance →</button>
        </div>
      </div>
    </div>

    <div class="card section-gap">
      <div class="card-title">💸 Sorties détaillées — ${monthLabel(state.month)}</div>
      ${rep.exitsByType.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Type</th><th class="right">Nb</th><th class="right">Montant</th></tr></thead>
        <tbody>
          ${rep.exitsByType.map(o => `
            <tr>
              <td>${OP_ICON[o.type] || '📌'} ${escapeHtml(o.label)}</td>
              <td class="right mono">${o.count}</td>
              <td class="right mono amount-out">− ${fmt(o.total)}</td>
            </tr>`).join('')}
          <tr>
            <td><strong>Total sorties</strong></td>
            <td class="right mono"><strong>${rep.exitsByType.reduce((s, o) => s + o.count, 0)}</strong></td>
            <td class="right mono amount-out"><strong>− ${fmt(rep.exits)}</strong></td>
          </tr>
        </tbody>
      </table></div>` : '<div class="empty">Aucune sortie enregistrée ce mois.</div>'}
    </div>

    <div class="card section-gap">
      <div class="card-title">👥 Cotisations du mois (${rep.cotisations.length})</div>
      ${rep.cotisations.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Membre</th><th>Date</th><th>Note</th><th class="right">Montant</th></tr></thead>
        <tbody>
          ${rep.cotisations.map(c => `
            <tr>
              <td>${escapeHtml(c.member_name)}</td>
              <td class="muted">${c.date}</td>
              <td class="muted">${escapeHtml(c.note || '—')}</td>
              <td class="right mono amount-in">+ ${fmt(c.amount)}</td>
            </tr>`).join('')}
        </tbody>
      </table></div>` : '<div class="empty">Aucune cotisation enregistrée pour ce mois.</div>'}
    </div>
  `;
  bindMonthNav();
  const g = el('go-status');
  if (g) g.addEventListener('click', () => { state.tab = 'status'; renderTabs(); render(); });
  const sr = el('send-reminders');
  if (sr) sr.addEventListener('click', sendReminders);
}

async function sendReminders() {
  if (!confirm('Envoyer un rappel de cotisation à tous les membres en retard ? Ils recevront une notification dans l\'application.')) return;
  try {
    const r = await api('/notifications/send-reminders', { method: 'POST', body: { month: state.month } });
    flash(`${r.sent} rappel(s) envoyé(s) aux membres en retard.`);
    await fetchNotifications();
  } catch (e) { flash(e.message, 'err'); }
}

/* =========================================================================
   COTISATIONS
   ========================================================================= */
async function renderCotisations() {
  const [members, list] = await Promise.all([
    api('/members'),
    api('/cotisations?month=' + state.month)
  ]);
  el('view').innerHTML = `
    ${monthNavBar(state.user.role === 'membre' ? '' : `<button class="btn btn-primary btn-sm" id="add-coti">+ Enregistrer une cotisation</button>`)}
    <div class="card section-gap">
      <div class="card-title">💰 Cotisations de ${monthLabel(state.month)} (${list.length})</div>
      ${list.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Membre</th><th>Mois</th><th>Date paiement</th><th>Note</th><th class="right">Montant</th><th></th></tr></thead>
        <tbody>
          ${list.map(c => `
            <tr>
              <td>${escapeHtml(c.member_name)}</td>
              <td class="muted">${monthLabel(c.month)}</td>
              <td class="muted">${c.date}</td>
              <td class="muted">${escapeHtml(c.note || '—')}</td>
              <td class="right mono amount-in">+ ${fmt(c.amount)}</td>
              <td class="right">${state.user.role === 'membre' ? '' : `<button class="btn btn-danger btn-xs" data-del-coti="${c.id}">Suppr.</button>`}</td>
            </tr>`).join('')}
        </tbody>
      </table></div>` : '<div class="empty">Aucune cotisation pour ce mois.</div>'}
    </div>
  `;
  bindMonthNav();
  el('add-coti')?.addEventListener('click', () => cotiModal(members));
  el('view').querySelectorAll('[data-del-coti]').forEach(b => {
    b.addEventListener('click', async () => {
      if (!confirm('Supprimer cette cotisation ?')) return;
      try { await api('/cotisations/' + b.dataset.delCoti, { method: 'DELETE' }); flash('Cotisation supprimée.'); render(); }
      catch (e) { flash(e.message, 'err'); }
    });
  });
}

function cotiModal(members) {
  const def = state.settings.cotisation_amount;
  openModal(`
    <h3>Enregistrer une cotisation</h3>
    <p class="modal-desc">Ajoutez le paiement d'un membre dans la caisse.</p>
    <label class="field-label">Membre</label>
    <select class="input" id="coti-user">
      ${members.filter(m => m.status === 'active').map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}
    </select>
    <label class="field-label">Mois concerné</label>
    <input type="month" class="input" id="coti-month" value="${state.month}">
    <label class="field-label">Montant</label>
    <input type="number" class="input" id="coti-amount" value="${def}" min="0" step="500">
    <label class="field-label">Date de paiement</label>
    <input type="date" class="input" id="coti-date" value="${new Date().toISOString().slice(0, 10)}">
    <label class="field-label">Note (facultatif)</label>
    <input class="input" id="coti-note" placeholder="Ex : paiement partiel">
    <div class="modal-actions">
      <button class="btn btn-ghost" id="coti-cancel">Annuler</button>
      <button class="btn btn-primary" id="coti-save">Enregistrer</button>
    </div>
  `);
  el('coti-cancel').addEventListener('click', closeModal);
  el('coti-save').addEventListener('click', async () => {
    try {
      await api('/cotisations', {
        method: 'POST',
        body: {
          user_id: Number(el('coti-user').value),
          month: el('coti-month').value,
          amount: Number(el('coti-amount').value),
          date: el('coti-date').value,
          note: el('coti-note').value
        }
      });
      closeModal(); flash('Cotisation enregistrée.'); render();
    } catch (e) { flash(e.message, 'err'); }
  });
}

/* =========================================================================
   SOUTIENS & DÉPENSES
   ========================================================================= */
const OP_TYPES = [
  { id: 'visite', label: 'Visite mensuelle (dernier dimanche)', setting: 'amount_visite' },
  { id: 'mariage', label: 'Mariage', setting: 'amount_mariage' },
  { id: 'bapteme', label: 'Baptême', setting: 'amount_bapteme' },
  { id: 'deces', label: 'Décès', setting: 'amount_deces' },
  { id: 'hospitalisation', label: 'Hospitalisation', setting: 'amount_hospitalisation' },
  { id: 'depense', label: 'Dépense', setting: 'amount_depense' },
  { id: 'autre', label: 'Autre', setting: null }
];

async function renderOperations() {
  const [members, list] = await Promise.all([
    api('/members'),
    api('/operations?month=' + state.month)
  ]);
  const total = list.reduce((s, o) => s + o.amount, 0);
  const canWithdraw = state.user.role === 'comptable';
  el('view').innerHTML = `
    ${monthNavBar(canWithdraw ? `<button class="btn btn-gold btn-sm" id="add-op">+ Nouvelle sortie</button>` : '')}
    <div class="card section-gap">
      <div class="card-title">💸 Sorties de caisse — ${monthLabel(state.month)}
        <span class="badge badge-gray" style="margin-left:auto">Total : ${fmt(total)}</span>
      </div>
      ${list.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Type</th><th>Bénéficiaire</th><th>Date</th><th>Libellé</th><th class="right">Montant</th>${canWithdraw ? '<th></th>' : ''}</tr></thead>
        <tbody>
          ${list.map(o => `
            <tr>
              <td>${OP_ICON[o.type] || '📌'} ${escapeHtml((OP_TYPES.find(t => t.id === o.type) || {}).label || o.type)}</td>
              <td>${escapeHtml(o.beneficiary_name || '—')}</td>
              <td class="muted">${o.date}</td>
              <td class="muted">${escapeHtml(o.label || '—')}</td>
              <td class="right mono amount-out">− ${fmt(o.amount)}</td>
              ${canWithdraw ? `<td class="right"><button class="btn btn-danger btn-xs" data-del-op="${o.id}">Suppr.</button></td>` : ''}
            </tr>`).join('')}
        </tbody>
      </table></div>` : '<div class="empty">Aucune sortie enregistrée pour ce mois.</div>'}
    </div>
  `;
  bindMonthNav();
  if (canWithdraw) el('add-op').addEventListener('click', () => opModal(members));
  el('view').querySelectorAll('[data-del-op]').forEach(b => {
    b.addEventListener('click', async () => {
      if (!confirm('Supprimer cette opération ?')) return;
      try { await api('/operations/' + b.dataset.delOp, { method: 'DELETE' }); flash('Opération supprimée.'); render(); }
      catch (e) { flash(e.message, 'err'); }
    });
  });
}

function opModal(members) {
  openModal(`
    <h3>Nouvelle sortie de caisse</h3>
    <p class="modal-desc">Soutien à un membre ou dépense du groupe.</p>
    <label class="field-label">Type d'opération</label>
    <select class="input" id="op-type">
      ${OP_TYPES.map(t => `<option value="${t.id}">${t.label}</option>`).join('')}
    </select>
    <label class="field-label">Bénéficiaire (membre concerné)</label>
    <select class="input" id="op-benef">
      <option value="">— Aucun / dépense générale —</option>
      ${members.filter(m => m.status === 'active').map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}
    </select>
    <label class="field-label">Montant</label>
    <input type="number" class="input" id="op-amount" value="${state.settings.amount_visite}" min="0" step="500">
    <label class="field-label">Date</label>
    <input type="date" class="input" id="op-date" value="${new Date().toISOString().slice(0, 10)}">
    <label class="field-label">Libellé (facultatif)</label>
    <input class="input" id="op-label" placeholder="Ex : visite chez Ibrahim">
    <div class="modal-actions">
      <button class="btn btn-ghost" id="op-cancel">Annuler</button>
      <button class="btn btn-gold" id="op-save">Enregistrer</button>
    </div>
  `);
  el('op-type').addEventListener('change', () => {
    const t = OP_TYPES.find(x => x.id === el('op-type').value);
    if (t && t.setting) el('op-amount').value = state.settings[t.setting] || 0;
  });
  el('op-cancel').addEventListener('click', closeModal);
  el('op-save').addEventListener('click', async () => {
    try {
      await api('/operations', {
        method: 'POST',
        body: {
          type: el('op-type').value,
          beneficiary: el('op-benef').value || null,
          amount: Number(el('op-amount').value),
          date: el('op-date').value,
          label: el('op-label').value
        }
      });
      closeModal(); flash('Sortie enregistrée.'); render();
    } catch (e) { flash(e.message, 'err'); }
  });
}

/* =========================================================================
   BILAN MENSUEL
   ========================================================================= */
async function renderBilan() {
  const rep = await api('/report/monthly?month=' + state.month);
  const rol = state.user.role;
  const isMembre = rol === 'membre';
  let myCotis = [];
  if (isMembre) {
    myCotis = await api('/cotisations?month=' + state.month);
  }
  el('view').innerHTML = `
    ${monthNavBar(isMembre ? '' : `
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-ghost btn-sm" id="export-xls">📊 Excel</button>
        <button class="btn btn-ghost btn-sm" id="export-csv">📄 CSV</button>
        <button class="btn btn-ghost btn-sm" id="print-bilan">🖨️ Imprimer</button>
      </div>`)}
    <div class="card section-gap">
      <h2 style="font-size:18px;color:var(--primary-800)">Bilan de ${monthLabel(state.month)}</h2>
      <div class="muted">Généré le ${new Date().toLocaleDateString('fr-FR')}</div>

      <div class="grid grid-3 section-gap">
        <div class="stat blue"><div class="stat-label">Total entrées</div><div class="stat-value pos">${fmt(rep.entries)}</div></div>
        <div class="stat red"><div class="stat-label">Total sorties</div><div class="stat-value neg">${fmt(rep.exits)}</div></div>
        <div class="stat gold"><div class="stat-label">Solde du mois</div><div class="stat-value ${rep.balance >= 0 ? 'pos' : 'neg'}">${fmt(rep.balance)}</div></div>
      </div>

      <div class="grid grid-2 section-gap">
        <div>
          <div class="stat-label">Solde d'ouverture</div>
          <div class="mono" style="font-size:18px;font-weight:700;margin-top:4px">${fmt(rep.openingBalance)}</div>
        </div>
        <div>
          <div class="stat-label">Solde de clôture</div>
          <div class="mono" style="font-size:18px;font-weight:700;margin-top:4px;color:${rep.closingBalance >= 0 ? 'var(--primary-700)' : 'var(--red-600)'}">${fmt(rep.closingBalance)}</div>
        </div>
      </div>
    </div>

    <div class="grid grid-2 section-gap">
      <div class="card">
        <div class="card-title">📥 Entrées (cotisations)</div>
        ${isMembre ? `
          ${myCotis.length ? myCotis.map(c => `<div class="row-between" style="padding:8px 0;border-bottom:1px solid var(--slate-100)">
            <span>${monthLabel(c.month)}</span><span class="mono amount-in">+ ${fmt(c.amount)}</span></div>`).join('')
            : '<div class="empty">Vous n\'avez pas encore cotisé ce mois.</div>'}
        ` : `
          <div class="muted">Total encaissé : <strong class="amount-in">${fmt(rep.entries)}</strong></div>
          <div class="table-wrap section-gap"><table>
            <thead><tr><th>Membre</th><th class="right">Montant</th></tr></thead>
            <tbody>${rep.cotisations.map(c => `<tr><td>${escapeHtml(c.member_name)}</td><td class="right mono amount-in">+ ${fmt(c.amount)}</td></tr>`).join('') || '<tr><td colspan="2" class="empty">Aucune</td></tr>'}</tbody>
          </table></div>
        `}
      </div>

      <div class="card">
        <div class="card-title">📤 Sorties par catégorie</div>
        ${rep.exitsByType.length ? `
        <div class="table-wrap"><table>
          <thead><tr><th>Catégorie</th><th class="right">Nb</th><th class="right">Montant</th></tr></thead>
          <tbody>${rep.exitsByType.map(o => `<tr>
            <td>${OP_ICON[o.type] || '📌'} ${escapeHtml(o.label)}</td>
            <td class="right mono">${o.count}</td>
            <td class="right mono amount-out">− ${fmt(o.total)}</td></tr>`).join('')}
            <tr><td><strong>Total</strong></td><td class="right mono"><strong>${rep.exitsByType.reduce((s, o) => s + o.count, 0)}</strong></td><td class="right mono amount-out"><strong>− ${fmt(rep.exits)}</strong></td></tr>
          </tbody>
        </table></div>` : '<div class="empty">Aucune sortie ce mois.</div>'}
      </div>
    </div>
  `;
  bindMonthNav();
  const pb = el('print-bilan');
  if (pb) pb.addEventListener('click', () => window.print());
  const ex = el('export-xls');
  if (ex) ex.addEventListener('click', () => downloadExport('xls'));
  const ec = el('export-csv');
  if (ec) ec.addEventListener('click', () => downloadExport('csv'));
}

function downloadExport(format) {
  const token = state.token;
  const url = `/api/export/bilan?month=${encodeURIComponent(state.month)}&format=${format}`;
  fetch(url, { headers: { Authorization: 'Bearer ' + token } })
    .then(r => { if (!r.ok) throw new Error('Erreur export'); return r.blob(); })
    .then(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `bilan-${state.month}.${format}`;
      a.click();
      URL.revokeObjectURL(a.href);
      flash(`Export ${format.toUpperCase()} téléchargé.`);
    })
    .catch(e => flash(e.message, 'err'));
}

/* =========================================================================
   RETARDS / AVANCES
   ========================================================================= */
async function renderStatus() {
  const rep = await api('/report/status?month=' + state.month);
  const late = rep.members.filter(m => m.isLate);
  const advance = rep.members.filter(m => m.isAdvance);
  const ok = rep.members.filter(m => !m.isLate && !m.isAdvance);

  el('view').innerHTML = `
    ${monthNavBar(late.length > 0 ? `<button class="btn btn-gold btn-sm" id="send-reminders-status">📤 Envoyer des rappels (${late.length})</button>` : '')}
    <div class="grid grid-3 section-gap">
      <div class="stat red"><div class="stat-label">Membres en retard</div><div class="stat-value neg">${late.length}</div></div>
      <div class="stat blue"><div class="stat-label">Membres en avance</div><div class="stat-value" style="color:var(--blue-600)">${advance.length}</div></div>
      <div class="stat"><div class="stat-label">À jour</div><div class="stat-value pos">${ok.length}</div></div>
    </div>

    <div class="card section-gap">
      <div class="card-title">⚠️ Membres en retard de paiement</div>
      ${late.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Membre</th><th>Téléphone</th><th>Mois manquants</th><th class="right">Montant dû</th></tr></thead>
        <tbody>${late.map(m => `<tr class="${m.lateMonths > 3 ? 'trait-black' : 'trait-red'}">
          <td>${escapeHtml(m.name)}</td>
          <td class="muted">${m.phone}</td>
          <td><div class="chips">${m.missingMonths.map(x => `<span class="chip">${monthLabel(x)}</span>`).join('')}</div></td>
          <td class="right mono amount-out">${fmt(m.lateAmount)}</td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty">✅ Aucun membre en retard.</div>'}
    </div>

    <div class="card section-gap">
      <div class="card-title">🚀 Membres en avance de paiement</div>
      ${advance.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Membre</th><th>Téléphone</th><th>Mois payés d'avance</th></tr></thead>
        <tbody>${advance.map(m => `<tr class="trait-orange">
          <td>${escapeHtml(m.name)}</td>
          <td class="muted">${m.phone}</td>
          <td><div class="chips">${m.advanceMonths.map(x => `<span class="chip blue">${monthLabel(x)}</span>`).join('')}</div></td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty">Aucun membre en avance.</div>'}
    </div>

    <div class="card section-gap">
      <div class="card-title">📋 Récapitulatif complet</div>
      <div class="table-wrap"><table>
        <thead><tr><th>Membre</th><th class="right">Mois dus</th><th class="right">Payés</th><th class="right">En retard</th><th class="right">En avance</th><th class="right">Total versé</th><th>Statut</th></tr></thead>
        <tbody>${rep.members.map(m => `<tr class="${cotiTrait(m)}">
          <td>${escapeHtml(m.name)}</td>
          <td class="right mono">${m.dueMonths}</td>
          <td class="right mono">${m.paidPhases}</td>
          <td class="right mono ${m.lateMonths ? 'amount-out' : ''}">${m.lateMonths || '—'}</td>
          <td class="right mono" style="color:var(--blue-600)">${m.advanceCount || '—'}</td>
          <td class="right mono">${fmt(m.totalPaid)}</td>
          <td>${m.isLate ? '<span class="badge badge-late">En retard</span>' : (m.isAdvance ? '<span class="badge badge-advance">En avance</span>' : '<span class="badge badge-ok">À jour</span>')}</td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>
  `;
  bindMonthNav();
  const sr = el('send-reminders-status');
  if (sr) sr.addEventListener('click', sendReminders);
}

/* =========================================================================
   MEMBRES
   ========================================================================= */
async function renderMembers() {
  const members = await api('/members');
  const isAdmin = state.user.role === 'admin';
  // Situation de cotisation de chaque membre (pour le trait de couleur)
  const statusMap = {};
  try {
    const st = await api('/report/status?month=' + state.month);
    st.members.forEach(m => { statusMap[m.id] = m; });
  } catch { /* statut indisponible */ }
  el('view').innerHTML = `
    <div class="page-head">
      <div>
        <div class="page-title">Membres du groupe</div>
        <div class="page-desc">${members.length} membre(s) · ${members.filter(m => m.role === 'admin').length} admin · ${members.filter(m => m.role === 'comptable').length} comptable</div>
      </div>
      ${isAdmin ? '<button class="btn btn-primary btn-sm" id="add-member">+ Ajouter un membre</button>' : ''}
    </div>
    <div class="card">
      <div class="table-wrap"><table>
        <thead><tr><th>Nom</th><th>Téléphone</th><th>Rôle</th><th>Depuis</th><th>Mot de passe</th><th>Statut</th>${isAdmin ? '<th></th>' : ''}</tr></thead>
        <tbody>${members.map(m => `<tr class="${cotiTrait(statusMap[m.id])}">
          <td><strong>${escapeHtml(m.name)}</strong></td>
          <td class="mono">${m.phone}</td>
          <td><span class="badge ${m.role === 'admin' ? 'badge-gold' : m.role === 'comptable' ? 'badge-advance' : 'badge-gray'}">${ROLE_LABEL[m.role]}</span></td>
          <td class="muted">${monthLabel(m.join_month)}</td>
          <td>${m.has_password ? '<span class="badge badge-ok">Défini</span>' : '<span class="badge badge-late">En attente</span>'}</td>
          <td>${m.status === 'active' ? '<span class="badge badge-ok">Actif</span>' : '<span class="badge badge-late">Inactif</span>'}</td>
          ${isAdmin ? `<td class="right" style="white-space:nowrap">
            <button class="btn btn-ghost btn-xs" data-edit="${m.id}">Modifier</button>
            <button class="btn btn-ghost btn-xs" data-reset="${m.id}">Réinit. mdp</button>
            <button class="btn btn-danger btn-xs" data-del="${m.id}">Suppr.</button>
          </td>` : ''}
        </tr>`).join('')}</tbody>
      </table></div>
    </div>
  `;
  if (!isAdmin) return;
  el('add-member').addEventListener('click', () => memberModal(null));
  el('view').querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
    memberModal(members.find(m => m.id === Number(b.dataset.edit)));
  }));
  el('view').querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Réinitialiser le mot de passe ? Le membre devra en créer un nouveau à sa prochaine connexion.')) return;
    try { await api('/members/' + b.dataset.reset + '/reset-password', { method: 'POST' }); flash('Mot de passe réinitialisé.'); render(); }
    catch (e) { flash(e.message, 'err'); }
  }));
  el('view').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Supprimer définitivement ce membre et ses cotisations ?')) return;
    try { await api('/members/' + b.dataset.del, { method: 'DELETE' }); flash('Membre supprimé.'); render(); }
    catch (e) { flash(e.message, 'err'); }
  }));
}

function memberModal(m) {
  const editing = !!m;
  openModal(`
    <h3>${editing ? 'Modifier le membre' : 'Ajouter un membre'}</h3>
    <p class="modal-desc">${editing ? '' : 'Le membre définira lui-même son mot de passe à sa première connexion.'}</p>
    <label class="field-label">Nom complet</label>
    <input class="input" id="mem-name" value="${editing ? escapeHtml(m.name) : ''}">
    <label class="field-label">Numéro de téléphone (identifiant)</label>
    <input class="input" id="mem-phone" value="${editing ? escapeHtml(m.phone) : ''}">
    <label class="field-label">Rôle</label>
    <select class="input" id="mem-role">
      <option value="membre" ${editing && m.role === 'membre' ? 'selected' : ''}>Membre</option>
      <option value="comptable" ${editing && m.role === 'comptable' ? 'selected' : ''}>Comptable</option>
      <option value="admin" ${editing && m.role === 'admin' ? 'selected' : ''}>Administrateur</option>
    </select>
    <label class="field-label">Mois d'adhésion</label>
    <input type="month" class="input" id="mem-month" value="${editing ? m.join_month : new Date().toISOString().slice(0, 7)}">
    ${editing ? `
    <label class="field-label">Statut</label>
    <select class="input" id="mem-status">
      <option value="active" ${m.status === 'active' ? 'selected' : ''}>Actif</option>
      <option value="inactive" ${m.status === 'inactive' ? 'selected' : ''}>Inactif</option>
    </select>` : ''}
    <div class="modal-actions">
      <button class="btn btn-ghost" id="mem-cancel">Annuler</button>
      <button class="btn btn-primary" id="mem-save">${editing ? 'Enregistrer' : 'Ajouter'}</button>
    </div>
  `);
  el('mem-cancel').addEventListener('click', closeModal);
  el('mem-save').addEventListener('click', async () => {
    const body = {
      name: el('mem-name').value,
      phone: el('mem-phone').value,
      role: el('mem-role').value,
      join_month: el('mem-month').value
    };
    if (editing) body.status = el('mem-status').value;
    try {
      if (editing) await api('/members/' + m.id, { method: 'PATCH', body });
      else await api('/members', { method: 'POST', body });
      closeModal(); flash(editing ? 'Membre modifié.' : 'Membre ajouté. Transmettez-lui son numéro.'); render();
    } catch (e) { flash(e.message, 'err'); }
  });
}

/* =========================================================================
   PARAMÈTRES (admin)
   ========================================================================= */
async function renderSettings() {
  const s = await api('/settings');
  el('view').innerHTML = `
    <div class="page-head">
      <div>
        <div class="page-title">Paramètres de la caisse</div>
        <div class="page-desc">Montants configurés par les administrateurs.</div>
      </div>
      <button class="btn btn-primary btn-sm" id="save-settings">💾 Enregistrer</button>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <div class="card-title">⚙️ Général</div>
        <label class="field-label">Nom du groupe</label>
        <input class="input" id="s-group_name" value="${escapeHtml(s.group_name)}">
        <label class="field-label">Devise</label>
        <input class="input" id="s-currency" value="${escapeHtml(s.currency)}">
        <label class="field-label">Montant de la cotisation mensuelle</label>
        <input type="number" class="input" id="s-cotisation_amount" value="${s.cotisation_amount}" step="500">
      </div>

      <div class="card">
        <div class="card-title">🤝 Montants des soutiens</div>
        <label class="field-label">Visite mensuelle (dernier dimanche)</label>
        <input type="number" class="input" id="s-amount_visite" value="${s.amount_visite}" step="500">
        <label class="field-label">Mariage</label>
        <input type="number" class="input" id="s-amount_mariage" value="${s.amount_mariage}" step="500">
        <label class="field-label">Baptême</label>
        <input type="number" class="input" id="s-amount_bapteme" value="${s.amount_bapteme}" step="500">
        <label class="field-label">Décès</label>
        <input type="number" class="input" id="s-amount_deces" value="${s.amount_deces}" step="500">
        <label class="field-label">Hospitalisation</label>
        <input type="number" class="input" id="s-amount_hospitalisation" value="${s.amount_hospitalisation}" step="500">
        <label class="field-label">Dépense (défaut)</label>
        <input type="number" class="input" id="s-amount_depense" value="${s.amount_depense}" step="500">
      </div>
    </div>
  `;
  el('save-settings').addEventListener('click', async () => {
    const keys = ['group_name', 'currency', 'cotisation_amount', 'amount_visite', 'amount_mariage', 'amount_bapteme', 'amount_deces', 'amount_hospitalisation', 'amount_depense'];
    const body = {};
    keys.forEach(k => { body[k] = el('s-' + k).value; });
    try {
      state.settings = await api('/settings', { method: 'PUT', body });
      el('group-name').textContent = state.settings.group_name;
      flash('Paramètres enregistrés.');
    } catch (e) { flash(e.message, 'err'); }
  });
}

/* =========================================================================
   MON ESPACE (membre)
   ========================================================================= */
async function renderMySpace() {
  const isMembre = state.user.role === 'membre';
  const rep = await api('/report/monthly?month=' + state.month);
  let status = null;
  if (isMembre) {
    const st = await api('/report/status?month=' + state.month);
    status = st.members.find(m => m.id === state.user.id);
  }
  const myCotis = await api('/cotisations');

  let statusBlock = '';
  if (status) {
    statusBlock = `
      <div class="card section-gap">
        <div class="card-title">Ma situation — ${monthLabel(state.month)}</div>
        <div class="grid grid-3">
          <div class="stat ${status.isLate ? 'red' : 'blue'}">
            <div class="stat-label">Statut</div>
            <div class="stat-value ${status.isLate ? 'neg' : 'pos'}" style="font-size:20px">
              ${status.isLate ? 'En retard' : (status.isAdvance ? 'En avance' : 'À jour')}
            </div>
          </div>
          <div class="stat"><div class="stat-label">Mois en retard</div><div class="stat-value" style="font-size:20px">${status.lateMonths}</div></div>
          <div class="stat gold"><div class="stat-label">Montant dû</div><div class="stat-value ${status.lateAmount ? 'neg' : ''}" style="font-size:20px">${fmt(status.lateAmount)}</div></div>
        </div>
        ${status.missingMonths.length ? `<div class="section-gap"><div class="stat-label">Mois non réglés</div><div class="chips" style="margin-top:8px">${status.missingMonths.map(x => `<span class="chip">${monthLabel(x)}</span>`).join('')}</div></div>` : ''}
        ${status.advanceMonths.length ? `<div class="section-gap"><div class="stat-label">Mois payés d'avance</div><div class="chips" style="margin-top:8px">${status.advanceMonths.map(x => `<span class="chip blue">${monthLabel(x)}</span>`).join('')}</div></div>` : ''}
      </div>`;
  }

  el('view').innerHTML = `
    <div class="page-head">
      <div>
        <div class="page-title">Bonjour, ${escapeHtml(state.user.name)} 👋</div>
        <div class="page-desc">Récapitulatif de vos cotisations et de la caisse.</div>
      </div>
    </div>

    <div class="grid grid-3">
      <div class="stat gold"><div class="stat-label">Solde actuel de la caisse</div><div class="stat-value ${rep.closingBalance >= 0 ? 'pos' : 'neg'}">${fmt(rep.closingBalance)}</div></div>
      <div class="stat blue"><div class="stat-label">Cotisation mensuelle</div><div class="stat-value" style="font-size:22px">${fmt(rep.cotisation_amount)}</div></div>
      <div class="stat"><div class="stat-label">Total de mes versements</div><div class="stat-value pos" style="font-size:22px">${fmt(myCotis.reduce((s, c) => s + c.amount, 0))}</div></div>
    </div>

    ${statusBlock}

    <div class="card section-gap">
      <div class="card-title">📜 Mon historique de cotisations (${myCotis.length})</div>
      ${myCotis.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Mois</th><th>Date</th><th>Note</th><th class="right">Montant</th></tr></thead>
        <tbody>${myCotis.map(c => `<tr>
          <td>${monthLabel(c.month)}</td><td class="muted">${c.date}</td>
          <td class="muted">${escapeHtml(c.note || '—')}</td>
          <td class="right mono amount-in">+ ${fmt(c.amount)}</td></tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty">Aucune cotisation enregistrée.</div>'}
    </div>
  `;
}

/* =========================================================================
   VISITES MENSUELLES
   - Admins/comptables : voient tout (cotisateurs, montants, total) + CRUD
   - Membres simples : ne voient que la date et le nom de la personne visitée
   ========================================================================= */
async function renderVisites() {
  const visites = await api('/visites');
  const canManage = ['admin', 'comptable'].includes(state.user.role);
  el('view').innerHTML = `
    <div class="page-head">
      <div>
        <div class="page-title">🚗 Visite mensuelle</div>
        <div class="page-desc">${visites.length} visite(s)${canManage ? ' · gestion complète (cotisateurs, montants)' : ' · date et nom de la personne visitée'}</div>
      </div>
      ${canManage ? '<button class="btn btn-primary btn-sm" id="add-visite">+ Nouvelle visite</button>' : ''}
    </div>
    ${canManage ? `<div class="export-bar section-gap">
      <button class="btn btn-ghost btn-sm" id="visite-export-xls">📥 Export Excel</button>
      <button class="btn btn-ghost btn-sm" id="visite-export-csv">📥 Export CSV</button>
    </div>` : ''}
    <div class="search-bar section-gap">
      <input class="input" id="visite-search" type="search" placeholder="🔍 Rechercher (mois, date, nom visité...)" autocomplete="off">
    </div>
    <div id="visites-container" class="section-gap"></div>
  `;

  const container = el('visites-container');
  const members = canManage ? await api('/members') : [];

  function renderList(query) {
    const q = (query || '').trim().toLowerCase();
    const filtered = q
      ? visites.filter(v => (v.visited_name || '').toLowerCase().includes(q)
        || (v.visit_date || '').includes(q)
        || (v.month || '').includes(q))
      : visites;
    container.innerHTML = filtered.length
      ? filtered.map(v => visiteCard(v, canManage)).join('')
      : `<div class="card"><div class="empty">${q ? `Aucune visite ne correspond à « ${escapeHtml(query)} ».` : 'Aucune visite enregistrée.'}</div></div>`;
    bindVisiteActions();
  }

  function visiteCard(v, canManage) {
    if (!canManage) {
      return `<div class="card visite-card">
        <div class="visite-head">
          <div><span class="visite-date">📅 ${escapeHtml(v.visit_date)}</span></div>
          <div class="visite-visited">👤 ${escapeHtml(v.visited_name)}</div>
        </div>
      </div>`;
    }
    const contribs = v.contribs || [];
    const total = v.total || 0;
    return `<div class="card visite-card" id="visite-${v.id}">
      <div class="visite-head">
        <div>
          <span class="visite-date">📅 ${escapeHtml(v.visit_date)}</span>
          <span class="muted" style="margin-left:8px">${monthLabel(v.month)}</span>
        </div>
        <div class="visite-visited">👤 <strong>${escapeHtml(v.visited_name)}</strong></div>
      </div>
      ${v.note ? `<div class="visite-note">${escapeHtml(v.note)}</div>` : ''}
      <table class="table table-sm">
        <thead><tr><th>Membre</th><th class="right">Montant</th><th></th></tr></thead>
        <tbody>
          ${contribs.length ? contribs.map(c => `<tr>
            <td>${escapeHtml(c.member_name)}</td>
            <td class="right mono">${fmt(c.amount)}</td>
            <td class="right"><button class="btn btn-ghost btn-xs" data-del-contrib="${c.id}" data-visite="${v.id}">✕</button></td>
          </tr>`).join('') : '<tr><td colspan="3" class="muted">Aucune cotisation enregistrée.</td></tr>'}
        </tbody>
        ${contribs.length ? `<tfoot><tr><td class="right"><strong>Total</strong></td><td class="right mono"><strong>${fmt(total)}</strong></td><td></td></tr></tfoot>` : ''}
      </table>
      <div class="visite-actions">
        <button class="btn btn-ghost btn-xs" id="add-contrib-${v.id}">+ Ajouter cotisation</button>
        <button class="btn btn-ghost btn-xs" data-del-visite="${v.id}">Supprimer la visite</button>
      </div>
    </div>`;
  }

  function bindVisiteActions() {
    container.querySelectorAll('[data-del-visite]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('Supprimer cette visite et toutes ses cotisations ?')) return;
      try { await api('/visites/' + b.dataset.delVisite, { method: 'DELETE' }); flash('Visite supprimée.'); render(); }
      catch (e) { flash(e.message, 'err'); }
    }));
    container.querySelectorAll('[data-del-contrib]').forEach(b => b.addEventListener('click', async () => {
      try { await api(`/visites/${b.dataset.visite}/contribs/${b.dataset.delContrib}`, { method: 'DELETE' }); flash('Cotisation supprimée.'); render(); }
      catch (e) { flash(e.message, 'err'); }
    }));
    container.querySelectorAll('[id^="add-contrib-"]').forEach(b => b.addEventListener('click', () => {
      const vid = Number(b.id.replace('add-contrib-', ''));
      contribModal(vid, members);
    }));
  }

  renderList('');
  el('visite-search').addEventListener('input', () => renderList(el('visite-search').value));
  if (canManage) {
    el('add-visite').addEventListener('click', () => visiteModal(members));
    el('visite-export-xls').addEventListener('click', () => {
      window.location.href = '/api/export/visites?format=xls&month=' + encodeURIComponent(state.month);
    });
    el('visite-export-csv').addEventListener('click', () => {
      window.location.href = '/api/export/visites?format=csv&month=' + encodeURIComponent(state.month);
    });
  }
}

function visiteModal(members) {
  const today = new Date().toISOString().slice(0, 10);
  openModal(`
    <h3>🚗 Nouvelle visite</h3>
    <div class="form-grid">
      <label class="form-label">Personne visitée *<input class="input" id="vm-name" placeholder="Nom de la personne visitée"></label>
      <label class="form-label">Date de la visite *<input class="input" id="vm-date" type="date" value="${today}"></label>
      <label class="form-label">Mois<input class="input" id="vm-month" type="month" value="${state.month}"></label>
      <label class="form-label">Note (optionnel)<input class="input" id="vm-note" placeholder="Note..."></label>
    </div>
    <div class="modal-actions">
      <button class="btn btn-primary btn-sm" id="vm-save">Créer</button>
      <button class="btn btn-ghost" id="vm-cancel">Annuler</button>
    </div>
  `);
  el('vm-cancel').addEventListener('click', closeModal);
  el('vm-save').addEventListener('click', async () => {
    try {
      await api('/visites', { method: 'POST', body: {
        visited_name: el('vm-name').value.trim(),
        visit_date: el('vm-date').value,
        month: el('vm-month').value,
        note: el('vm-note').value.trim() || null
      }});
      flash('Visite créée.');
      closeModal();
      render();
    } catch (e) { flash(e.message, 'err'); }
  });
}

function contribModal(visiteId, members) {
  openModal(`
    <h3>💰 Ajouter une cotisation</h3>
    <div class="form-grid">
      <label class="form-label">Membre *
        <select class="input" id="cm-member">
          ${members.map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}
        </select>
      </label>
      <label class="form-label">Montant *<input class="input" id="cm-amount" type="number" min="1" placeholder="Montant"></label>
    </div>
    <div class="modal-actions">
      <button class="btn btn-primary btn-sm" id="cm-save">Ajouter</button>
      <button class="btn btn-ghost" id="cm-cancel">Annuler</button>
    </div>
  `);
  el('cm-cancel').addEventListener('click', closeModal);
  el('cm-save').addEventListener('click', async () => {
    try {
      await api(`/visites/${visiteId}/contribs`, { method: 'POST', body: {
        user_id: Number(el('cm-member').value),
        amount: Number(el('cm-amount').value)
      }});
      flash('Cotisation ajoutée.');
      closeModal();
      render();
    } catch (e) { flash(e.message, 'err'); }
  });
}

/* =========================================================================
   RÈGLES & ACCORDS
   Lisibles par tous les membres, modifiables par les administrateurs seulement.
   ========================================================================= */
async function renderRules() {
  const rules = await api('/rules');
  const isAdmin = state.user.role === 'admin';
  el('view').innerHTML = `
    <div class="page-head">
      <div>
        <div class="page-title">📜 Règles & accords</div>
        <div class="page-desc">${rules.length} règle(s) · consultables par tous les membres${isAdmin ? ' · la modification est réservée aux administrateurs' : ''}</div>
      </div>
      ${isAdmin ? '<button class="btn btn-primary btn-sm" id="add-rule">+ Ajouter une règle</button>' : ''}
    </div>
    <div class="search-bar section-gap">
      <input class="input" id="rule-search" type="search" placeholder="🔍 Rechercher une règle (mot-clé, date...)" autocomplete="off">
    </div>
    <div id="rules-container" class="section-gap"></div>
  `;

  const container = el('rules-container');

  function bindRuleActions(list) {
    if (!isAdmin) return;
    container.querySelectorAll('[data-edit-rule]').forEach(b => b.addEventListener('click', () => {
      ruleModal(list.find(r => r.id === Number(b.dataset.editRule)));
    }));
    container.querySelectorAll('[data-del-rule]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('Supprimer définitivement cette règle ?')) return;
      try { await api('/rules/' + b.dataset.delRule, { method: 'DELETE' }); flash('Règle supprimée.'); render(); }
      catch (e) { flash(e.message, 'err'); }
    }));
    container.querySelectorAll('[data-share-rule]').forEach(b => b.addEventListener('click', () => {
      shareRuleModal(list.find(r => r.id === Number(b.dataset.shareRule)));
    }));
  }

  function renderRuleList(query) {
    const q = (query || '').trim().toLowerCase();
    const filtered = q
      ? rules.filter(r => (r.title || '').toLowerCase().includes(q)
        || (r.text || '').toLowerCase().includes(q)
        || (r.rule_date || '').includes(q))
      : rules;
    container.innerHTML = filtered.length
      ? `<div class="rules-grid">${filtered.map(r => ruleCard(r, isAdmin)).join('')}</div>`
      : `<div class="card"><div class="empty">${q ? `Aucune règle ne correspond à « ${escapeHtml(query)} ».` : 'Aucune règle enregistrée pour le moment.'}</div></div>`;
    bindRuleActions(filtered);
  }

  renderRuleList('');
  el('rule-search').addEventListener('input', () => renderRuleList(el('rule-search').value));
  if (isAdmin) el('add-rule').addEventListener('click', () => ruleModal(null));
}

function ruleCard(r, isAdmin) {
  return `
    <div class="card rule-card">
      <div class="rule-head">
        <div class="rule-title">${escapeHtml(r.title)}</div>
        <span class="badge badge-gold">📅 ${r.rule_date}</span>
      </div>
      <div class="rule-text">${escapeHtml(r.text)}</div>
      <div class="rule-foot">
        <span class="muted">Par ${escapeHtml(r.author_name || '—')}${r.updated_at ? ' · modifiée le ' + new Date(r.updated_at).toLocaleDateString('fr-FR') : ''}</span>
        ${isAdmin ? `<div class="rule-actions">
          <button class="btn btn-ghost btn-xs" data-share-rule="${r.id}">📤 Partager</button>
          <button class="btn btn-ghost btn-xs" data-edit-rule="${r.id}">Modifier</button>
          <button class="btn btn-danger btn-xs" data-del-rule="${r.id}">Suppr.</button>
        </div>` : ''}
      </div>
    </div>`;
}

function ruleModal(r) {
  const editing = !!r;
  openModal(`
    <h3>${editing ? 'Modifier la règle' : 'Nouvelle règle'}</h3>
    <p class="modal-desc">Les règles sont visibles par tous les membres, mais seuls les administrateurs peuvent les modifier.</p>
    <label class="field-label">Titre</label>
    <input class="input" id="rule-title" value="${editing ? escapeHtml(r.title) : ''}" placeholder="Ex : Cotisation mensuelle">
    <label class="field-label">Date de la règle</label>
    <input type="date" class="input" id="rule-date" value="${editing ? r.rule_date : new Date().toISOString().slice(0, 10)}">
    <label class="field-label">Texte de la règle</label>
    <textarea class="input" id="rule-text" rows="6" placeholder="Décrivez la règle ou l'accord...">${editing ? escapeHtml(r.text) : ''}</textarea>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="rule-cancel">Annuler</button>
      <button class="btn btn-primary" id="rule-save">${editing ? 'Enregistrer' : 'Ajouter'}</button>
    </div>
  `);
  el('rule-cancel').addEventListener('click', closeModal);
  el('rule-save').addEventListener('click', async () => {
    const body = { title: el('rule-title').value, rule_date: el('rule-date').value, text: el('rule-text').value };
    try {
      if (editing) await api('/rules/' + r.id, { method: 'PATCH', body });
      else await api('/rules', { method: 'POST', body });
      closeModal(); flash(editing ? 'Règle modifiée.' : 'Règle ajoutée.'); render();
    } catch (e) { flash(e.message, 'err'); }
  });
}

async function shareRuleModal(rule) {
  const members = await api('/members');
  const active = members.filter(m => m.status === 'active');
  openModal(`
    <h3>Partager la règle</h3>
    <p class="modal-desc">Envoyez « ${escapeHtml(rule.title)} » en privé. Chaque membre sélectionné recevra une notification personnelle.</p>
    <div class="modal-actions" style="justify-content:flex-start;margin-bottom:8px">
      <button class="btn btn-ghost btn-xs" id="rule-selall">Tout sélectionner</button>
      <button class="btn btn-ghost btn-xs" id="rule-selnone">Tout désélectionner</button>
    </div>
    <div class="rule-share-list">
      ${active.length ? active.map(m => `
        <label class="rule-share-item">
          <input type="checkbox" data-uid="${m.id}" checked>
          <span>${escapeHtml(m.name)}</span>
          <span class="muted">${m.phone}</span>
        </label>`).join('') : '<div class="empty">Aucun membre actif.</div>'}
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="rule-share-cancel">Annuler</button>
      <button class="btn btn-primary" id="rule-share-send">Partager</button>
    </div>
  `);
  el('rule-share-cancel').addEventListener('click', closeModal);
  el('rule-selall').addEventListener('click', () => el('modal').querySelectorAll('[data-uid]').forEach(c => { c.checked = true; }));
  el('rule-selnone').addEventListener('click', () => el('modal').querySelectorAll('[data-uid]').forEach(c => { c.checked = false; }));
  el('rule-share-send').addEventListener('click', async () => {
    const user_ids = [...el('modal').querySelectorAll('[data-uid]:checked')].map(c => Number(c.dataset.uid));
    if (!user_ids.length) return flash('Sélectionnez au moins un membre.', 'err');
    try {
      const r = await api('/rules/' + rule.id + '/share', { method: 'POST', body: { user_ids } });
      closeModal(); flash(`Règle partagée en privé à ${r.shared} membre(s).`);
      await fetchNotifications();
    } catch (e) { flash(e.message, 'err'); }
  });
}

/* =========================================================================
   REPRISE DE SESSION
   ========================================================================= */
(async function boot() {
  const saved = localStorage.getItem('brothers_token');
  if (!saved) return;
  state.token = saved;
  try {
    const r = await api('/me');
    state.user = r.user;
    el('auth-screen').classList.add('hidden');
    el('app-screen').classList.remove('hidden');
    await startApp();
  } catch {
    localStorage.removeItem('brothers_token');
    state.token = null;
  }
})();
