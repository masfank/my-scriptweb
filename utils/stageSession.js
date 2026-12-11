'use strict';

/**
 * utils/stageSession.js — tiket sekali pakai untuk loader bertahap.
 *
 * Alur:  Loader Publik  →  GET /api/stage   (kunci publik, sama untuk semua buyer)
 *                          ← Loader Private (dibuat per request, berisi tiket)
 *        Loader Private →  GET /api/scripts + /api/verify  (header X-Stage-Ticket)
 *                          ← source script
 *
 * Kenapa: loader publik yang dibongkar tidak berisi app_secret, jadi tidak bisa
 * dipakai untuk menarik semua script. Tiket:
 *   - terikat ke satu UID (payload harus memakai UID yang sama),
 *   - kedaluwarsa cepat (TICKET_TTL_MS),
 *   - hanya untuk SATU script, maksimal 2x verify (1 retry), lalu hangus,
 *   - satu IP yang meminta stage untuk banyak pemilik berbeda diblokir sementara
 *     (pola scraping: daftar UID buyer lain dipakai untuk menarik semua script),
 *   - jumlah tiket per UID dibatasi (STAGE_LIMIT per STAGE_WINDOW_MS).
 *
 * Disimpan di memori: proyek ini memang satu proses (lihat db/store.js). Restart
 * server cukup membuat buyer menjalankan ulang loader publik.
 */

const crypto = require('crypto');
const store = require('../db/store');

const TICKET_TTL_MS = 10 * 60 * 1000;
const MAX_LIST_USES = 3;
/* verify boleh 2x: satu retry kalau respons pertama putus di jalan (timeout) */
const MAX_VERIFY_USES = 2;
const STAGE_WINDOW_MS = 10 * 60 * 1000;
const STAGE_LIMIT = 40;
const KEY_RE = /^[a-f0-9]{64}$/;

const tickets = new Map();
const stageHits = new Map();
const ipOwners = new Map();
const IP_WINDOW_MS = 30 * 60 * 1000;
/* ditandai (bukan diblokir) bila satu IP dipakai >= 2 pemilik berbeda */
const IP_WATCH_OWNERS = 2;

setInterval(() => {
  const now = Date.now();
  for (const [id, t] of tickets) if (t.expires <= now) tickets.delete(id);
  for (const [uid, hits] of stageHits) {
    const fresh = hits.filter((at) => now - at < STAGE_WINDOW_MS);
    if (fresh.length === 0) stageHits.delete(uid);
    else stageHits.set(uid, fresh);
  }
  for (const [ip, owners] of ipOwners) {
    for (const [owner, rec] of owners) if (now - rec.at >= IP_WINDOW_MS) owners.delete(owner);
    if (owners.size === 0) ipOwners.delete(ip);
  }
}, 60 * 1000).unref();

/** Kunci loader publik (64 hex), dibuat otomatis saat pertama dibutuhkan. */
async function ensureStageKey() {
  const data = await store.read();
  if (KEY_RE.test(String(data.settings.stage_key || ''))) return data.settings.stage_key;
  let key = crypto.randomBytes(32).toString('hex');
  await store.update((db) => {
    if (KEY_RE.test(String(db.settings.stage_key || ''))) key = db.settings.stage_key;
    else db.settings.stage_key = key;
  });
  return key;
}

async function rotateStageKey() {
  const key = crypto.randomBytes(32).toString('hex');
  await store.update((db) => {
    db.settings.stage_key = key;
  });
  tickets.clear();
  return key;
}

function stageOnly(data) {
  return Boolean(data && data.settings && data.settings.stage_only === true);
}

/** Catat satu permintaan stage untuk UID; false kalau melewati batas. */
function hitStage(uid, now = Date.now()) {
  const hits = (stageHits.get(uid) || []).filter((at) => now - at < STAGE_WINDOW_MS);
  if (hits.length >= STAGE_LIMIT) {
    stageHits.set(uid, hits);
    return false;
  }
  hits.push(now);
  stageHits.set(uid, hits);
  return true;
}

/**
 * Catat pemilik (discord_id, atau UID bila tanpa discord) yang memakai satu IP.
 * TIDAK memblokir: IP sering dipakai bersama (WiFi rumah, warnet, CGNAT operator),
 * jadi keputusan diserahkan ke admin lewat snapshot().ipWatch.
 */
function noteIpOwner(ip, owner, uid, now = Date.now()) {
  if (!ip || !owner) return;
  const owners = ipOwners.get(ip) || new Map();
  for (const [o, rec] of owners) if (now - rec.at >= IP_WINDOW_MS) owners.delete(o);
  const prev = owners.get(owner);
  const uids = new Set(prev ? prev.uids : []);
  if (uid) uids.add(String(uid));
  owners.set(owner, { at: now, uids: [...uids].slice(-10) });
  ipOwners.set(ip, owners);
}

function issueTicket({ uid, script, client, ip }) {
  const ticket = {
    id: crypto.randomBytes(12).toString('hex'),
    key: crypto.randomBytes(32).toString('hex'),
    uid: String(uid),
    script: script || '',
    client: client || 'cgt',
    ip: ip || '',
    created: Date.now(),
    expires: Date.now() + TICKET_TTL_MS,
    listUses: 0,
    verifyUses: 0,
  };
  tickets.set(ticket.id, ticket);
  return ticket;
}

function getTicket(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) return null;
  const t = tickets.get(id);
  if (!t) return null;
  if (t.expires <= Date.now()) {
    tickets.delete(id);
    return null;
  }
  return t;
}

/** list boleh beberapa kali (dialog pilih script), verify hanya sekali. */
function consumeTicket(id, kind, script) {
  const t = getTicket(id);
  if (!t) return false;
  if (kind !== 'list') {
    /* satu tiket = satu script */
    if (t.script && t.script !== 'auto' && t.script !== script) return false;
    t.script = script;
  }
  if (kind === 'list') {
    if (t.listUses >= MAX_LIST_USES) return false;
    t.listUses += 1;
    return true;
  }
  t.verifyUses += 1;
  if (t.verifyUses >= MAX_VERIFY_USES) tickets.delete(id);
  return t.verifyUses <= MAX_VERIFY_USES;
}

/** Admin: hapus batas stage untuk UID, dan/atau blokir untuk IP tertentu. */
function resetLimits({ uid, ip } = {}) {
  let cleared = 0;
  if (uid && stageHits.delete(String(uid))) cleared += 1;
  if (ip && ipOwners.delete(String(ip))) cleared += 1;
  return cleared;
}

/** Snapshot untuk halaman admin: tiket aktif, UID yang mendekati batas, IP terblokir. */
function snapshot(now = Date.now()) {
  const activeTickets = [];
  for (const t of tickets.values()) {
    if (t.expires <= now) continue;
    activeTickets.push({
      uid: t.uid,
      script: t.script,
      client: t.client,
      ip: t.ip,
      created: new Date(t.created).toISOString(),
      expiresIn: Math.max(0, Math.round((t.expires - now) / 1000)),
      verifyUses: t.verifyUses,
    });
  }
  const uidHits = [];
  for (const [uid, hits] of stageHits) {
    const fresh = hits.filter((at) => now - at < STAGE_WINDOW_MS);
    if (fresh.length) uidHits.push({ uid, count: fresh.length, limit: STAGE_LIMIT, limited: fresh.length >= STAGE_LIMIT });
  }
  /* IP yang dipakai beberapa pemilik berbeda dalam 30 menit — hanya untuk dinilai admin */
  const ipWatch = [];
  for (const [ip, owners] of ipOwners) {
    const fresh = [...owners].filter(([, rec]) => now - rec.at < IP_WINDOW_MS);
    if (fresh.length >= IP_WATCH_OWNERS) {
      ipWatch.push({
        ip,
        owners: fresh.map(([o, rec]) => ({ owner: o, uids: rec.uids, at: new Date(rec.at).toISOString() })),
        uids: [...new Set(fresh.flatMap(([, rec]) => rec.uids))],
      });
    }
  }
  uidHits.sort((a, b) => b.count - a.count);
  ipWatch.sort((a, b) => b.owners.length - a.owners.length);
  return { activeTickets, uidHits, ipWatch };
}

/* ---------------------------------------------------------------------------
 * Loader Darurat — alternatif sementara untuk satu UID.
 * Disimpan di db.json (settings.emergency_loaders) supaya tetap berlaku setelah
 * restart. Memakai kunci sendiri (bukan stage_key), terikat ke satu UID,
 * kedaluwarsa, dan melewati batas stage per UID/IP.
 * ------------------------------------------------------------------------- */

const EMERGENCY_MAX_HOURS = 72;

function listEmergency(data, now = Date.now()) {
  const map = (data && data.settings && data.settings.emergency_loaders) || {};
  return Object.entries(map)
    .map(([id, e]) => ({ id, ...e, expired: new Date(e.expires).getTime() <= now }))
    .sort((a, b) => (a.created < b.created ? 1 : -1));
}

function findEmergency(data, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) return null;
  const map = (data && data.settings && data.settings.emergency_loaders) || {};
  const e = map[id];
  if (!e) return null;
  return { id, ...e, expired: new Date(e.expires).getTime() <= Date.now() };
}

async function createEmergency({ uid, hours, timeout, baseUrl, note, by }) {
  const h = Math.min(EMERGENCY_MAX_HOURS, Math.max(1, Number(hours) || 24));
  const entry = {
    uid: String(uid),
    key: crypto.randomBytes(32).toString('hex'),
    created: new Date().toISOString(),
    expires: new Date(Date.now() + h * 3600 * 1000).toISOString(),
    timeout: Math.min(60000, Math.max(10000, Number(timeout) || 60000)),
    base: String(baseUrl || ''),
    note: String(note || '').slice(0, 120),
    by: String(by || ''),
    uses: 0,
  };
  const id = crypto.randomBytes(8).toString('hex');
  await store.update((db) => {
    const map = { ...(db.settings.emergency_loaders || {}) };
    /* bersihkan yang sudah kedaluwarsa > 7 hari */
    for (const [k, v] of Object.entries(map)) {
      if (new Date(v.expires).getTime() < Date.now() - 7 * 86400000) delete map[k];
    }
    map[id] = entry;
    db.settings.emergency_loaders = map;
  });
  return { id, ...entry };
}

async function revokeEmergency(id) {
  let found = false;
  await store.update((db) => {
    const map = { ...(db.settings.emergency_loaders || {}) };
    if (!map[id]) return;
    found = true;
    map[id] = { ...map[id], expires: new Date().toISOString(), revoked: true };
    db.settings.emergency_loaders = map;
  });
  return found;
}

async function touchEmergency(id) {
  await store.update((db) => {
    const map = db.settings.emergency_loaders || {};
    if (!map[id]) return;
    map[id].uses = (map[id].uses || 0) + 1;
    map[id].last_used = new Date().toISOString();
  });
}

function _resetForTests() {
  tickets.clear();
  stageHits.clear();
  ipOwners.clear();
}

module.exports = {
  TICKET_TTL_MS,
  STAGE_LIMIT,
  STAGE_WINDOW_MS,
  ensureStageKey,
  rotateStageKey,
  stageOnly,
  hitStage,
  noteIpOwner,
  resetLimits,
  snapshot,
  listEmergency,
  findEmergency,
  createEmergency,
  revokeEmergency,
  touchEmergency,
  EMERGENCY_MAX_HOURS,
  issueTicket,
  getTicket,
  consumeTicket,
  _resetForTests,
};
