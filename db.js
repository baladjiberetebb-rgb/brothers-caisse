'use strict';

/**
 * Couche base de données.
 *
 * - En production : base SQLite hébergée sur Turso (service cloud gratuit),
 *   via le client @libsql/client. Aucune donnée n'est stockée sur le disque
 *   du serveur (celui de Render est effacé à chaque redémarrage).
 * - En développement local : si TURSO_DATABASE_URL n'est pas défini, on
 *   utilise simplement un fichier SQLite local (data/brothers.db).
 */

const path = require('path');
const fs = require('fs');
const { createClient } = require('@libsql/client');

const TURSO_URL = process.env.TURSO_DATABASE_URL;
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN;

let url;
let authToken = undefined;
if (TURSO_URL) {
  url = TURSO_URL;
  authToken = TURSO_TOKEN;
} else {
  const DATA_DIR = path.join(__dirname, 'data');
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  url = 'file:' + path.join(DATA_DIR, 'brothers.db');
}

const client = authToken ? createClient({ url, authToken }) : createClient({ url });

// ---------------------------------------------------------------------------
// Petits utilitaires asynchrones (remplacent l'API synchrone de node:sqlite)
// ---------------------------------------------------------------------------
async function all(sql, args = []) {
  const r = await client.execute({ sql, args });
  return r.rows;
}
async function get(sql, args = []) {
  const r = await client.execute({ sql, args });
  return r.rows[0];
}
async function run(sql, args = []) {
  const r = await client.execute({ sql, args });
  return {
    changes: r.rowsAffected,
    lastInsertRowid: r.lastInsertRowid != null ? Number(r.lastInsertRowid) : 0
  };
}

// ---------------------------------------------------------------------------
// Schéma
// ---------------------------------------------------------------------------
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  phone         TEXT    NOT NULL UNIQUE,
  password_hash TEXT,
  role          TEXT    NOT NULL DEFAULT 'membre',
  status        TEXT    NOT NULL DEFAULT 'active',
  join_month    TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS cotisations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month       TEXT    NOT NULL,
  amount      REAL    NOT NULL,
  date        TEXT    NOT NULL,
  note        TEXT,
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS operations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  type        TEXT    NOT NULL,
  beneficiary INTEGER REFERENCES users(id) ON DELETE SET NULL,
  amount      REAL    NOT NULL,
  date        TEXT    NOT NULL,
  label       TEXT,
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT    NOT NULL,
  body       TEXT,
  type       TEXT    NOT NULL DEFAULT 'info',
  is_read    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rules (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT    NOT NULL,
  text       TEXT    NOT NULL,
  rule_date  TEXT    NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS visites (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  month        TEXT    NOT NULL,
  visit_date   TEXT    NOT NULL,
  visited_name TEXT    NOT NULL,
  note         TEXT,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS visite_contribs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  visite_id  INTEGER NOT NULL REFERENCES visites(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount     REAL    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_cotis_user  ON cotisations(user_id);
CREATE INDEX IF NOT EXISTS idx_cotis_month ON cotisations(month);
CREATE INDEX IF NOT EXISTS idx_ops_date    ON operations(date);
CREATE INDEX IF NOT EXISTS idx_notif_user  ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_rules_date  ON rules(rule_date);
CREATE INDEX IF NOT EXISTS idx_visites_month ON visites(month);
CREATE INDEX IF NOT EXISTS idx_vcontribs_visite ON visite_contribs(visite_id);
`;

// ---------------------------------------------------------------------------
// Paramètres par défaut
// ---------------------------------------------------------------------------
const DEFAULT_SETTINGS = {
  group_name: 'Brothers',
  currency: 'FCFA',
  cotisation_amount: '10000',
  amount_visite: '50000',
  amount_mariage: '100000',
  amount_bapteme: '50000',
  amount_deces: '100000',
  amount_hospitalisation: '50000',
  amount_depense: '0'
};

async function getSettings() {
  const rows = await all('SELECT key, value FROM settings');
  const map = { ...DEFAULT_SETTINGS };
  for (const r of rows) map[r.key] = r.value;
  return map;
}

async function setSetting(key, value) {
  await run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, String(value)]
  );
}

function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Initialisation : schéma + paramètres + comptes initiaux
// (2 administrateurs + 1 comptable, mot de passe défini à la 1re connexion)
// ---------------------------------------------------------------------------
async function init() {
  await client.executeMultiple(SCHEMA);

  const existing = new Set((await all('SELECT key FROM settings')).map(r => r.key));
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (!existing.has(k)) await setSetting(k, v);
  }

  const cnt = Number((await get('SELECT COUNT(*) AS n FROM users')).n);
  if (cnt === 0) {
    const insert = 'INSERT INTO users (name, phone, role, join_month) VALUES (?, ?, ?, ?)';
    await run(insert, ['Administrateur 1', '600000001', 'admin', currentMonth()]);
    await run(insert, ['Administrateur 2', '600000002', 'admin', currentMonth()]);
    await run(insert, ['Comptable', '600000003', 'comptable', currentMonth()]);
    console.log('\n[INIT] Comptes initiaux créés (mot de passe à définir à la 1re connexion) :');
    console.log('   - Admin 1     : 600000001');
    console.log('   - Admin 2     : 600000002');
    console.log('   - Comptable   : 600000003');
  }
}

module.exports = {
  client,
  all,
  get,
  run,
  getSettings,
  setSetting,
  DEFAULT_SETTINGS,
  currentMonth,
  init
};
