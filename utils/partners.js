'use strict';

/**
 * utils/partners.js — Mitra: penjual lain yang daftar UID-nya disimpan di luar
 * panel ini (GitHub raw / Pastebin / URL apa pun).
 *
 * Alur:
 *   1. Server membaca daftar UID mitra dari `uid_url` secara berkala (sync).
 *      Hasilnya disimpan di settings.partners[id].uids supaya tetap berlaku
 *      saat GitHub/Pastebin down atau server restart.
 *   2. Script mitra disimpan di server seperti script biasa (upload di panel atau
 *      ditarik dari repo GitHub mitra memakai token di env, TIDAK pernah ke buyer).
 *   3. Saat Loader Publik dijalankan, UID mendapat gabungan: script dari whitelist
 *      panel ini + script dari setiap mitra yang mendaftarkan UID itu.
 *
 * Akses mitra hanya lewat loader bertahap (tiket). Loader lama tidak berubah.
 *
 * Bentuk data (settings.partners[id]):
 *   { name, enabled, client, uid_url, scripts: [{ name, path }], repo, branch,
 *     interval_min, uids: { "<uid>": { name?, expires? } },
 *     synced_at, sync_ok_at, sync_error, sync_stats, scripts_synced_at, scripts_error }
 */

const store = require('../db/store');
const { normalizeClient } = require('./scriptClient');

const ID_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;
const UID_RE = /^\d{1,19}$/;
const MAX_BYTES = 3 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;
const MIN_INTERVAL = 2;
const MAX_INTERVAL = 120;

function list(data) {
  const map = (data && data.settings && data.settings.partners) || {};
  return Object.entries(map).map(([id, p]) => ({ id, ...p }));
}

function get(data, id) {
  const map = (data && data.settings && data.settings.partners) || {};
  return map[id] ? { id, ...map[id] } : null;
}

/* Token GitHub mitra diatur dari panel (settings.partners[id].token).
 * Tidak pernah dikirim ke buyer, tidak dirender balik ke halaman, tidak ikut backup. */
const TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/;

/** Env lama PARTNER_<ID>_TOKEN tetap dibaca sebagai cadangan. */
function tokenEnvName(id) {
  return `PARTNER_${String(id).toUpperCase().replace(/[^A-Z0-9]/g, '_')}_TOKEN`;
}

function tokenFor(p) {
  if (!p) return '';
  if (typeof p.token === 'string' && p.token) return p.token;
  return (process.env[tokenEnvName(p.id)] || '').trim();
}

function tokenSource(p) {
  if (p && typeof p.token === 'string' && p.token) return 'panel';
  return p && (process.env[tokenEnvName(p.id)] || '').trim() ? 'env' : '';
}

/** Data mitra yang aman ditampilkan / diekspor (tanpa token). */
function publicView(p) {
  const { token, ...rest } = p || {};
  return { ...rest, tokenHint: typeof token === 'string' && token ? `••••${token.slice(-4)}` : '' };
}

function scriptNames(p) {
  return (Array.isArray(p.scripts) ? p.scripts : []).map((s) => s.name).filter((n) => store.isSafeName(n));
}

/**
 * Ubah link yang biasa di-copy admin menjadi link isi mentah:
 *   pastebin.com/ABC            → pastebin.com/raw/ABC
 *   github.com/o/r/blob/b/path  → raw.githubusercontent.com/o/r/b/path
 *   gist.github.com/u/id        → gist.githubusercontent.com/u/id/raw
 */
function normalizeUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  if (host === 'pastebin.com' && parts.length === 1) return `https://pastebin.com/raw/${parts[0]}`;
  if (host === 'github.com' && parts.length >= 5 && parts[2] === 'blob') {
    return `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${parts.slice(3).join('/')}`;
  }
  if (host === 'gist.github.com' && parts.length === 2) return `https://gist.githubusercontent.com/${parts[0]}/${parts[1]}/raw`;
  return u.toString();
}

function parseDate(v) {
  if (v === undefined || v === null || v === '' || v === true) return null;
  if (typeof v === 'number') {
    const ms = v < 1e12 ? v * 1000 : v;
    return Number.isFinite(ms) ? ms : null;
  }
  const t = Date.parse(String(v));
  return Number.isNaN(t) ? null : t;
}

/**
 * Baca daftar UID dalam format apa pun yang umum dipakai:
 *   - teks: satu UID per baris (boleh "uid nama", "uid|2026-12-31", komentar -- atau #)
 *   - JSON: ["123", 456] · {"123": true} · {"123": "2026-12-31"} · [{uid, expires, name}]
 *           · {"uids": [...]} / {"whitelist": [...]} / {"users": [...]} / {"data": [...]}
 *   - tabel Lua: return { "123", 456 } · { ["123"] = "2026-12-31" }
 * UID kedaluwarsa (expires di masa lalu) dan entri banned/nonaktif dilewati.
 */
function parseUidList(text, now = Date.now()) {
  const uids = {};
  const stats = { total: 0, expired: 0, disabled: 0, invalid: 0 };

  const add = (rawUid, info = {}) => {
    const uid = String(rawUid === undefined || rawUid === null ? '' : rawUid).trim();
    if (!UID_RE.test(uid)) {
      stats.invalid += 1;
      return;
    }
    if (info.disabled) {
      stats.disabled += 1;
      return;
    }
    const exp = parseDate(info.expires);
    if (exp !== null && exp <= now) {
      stats.expired += 1;
      return;
    }
    const rec = {};
    if (info.name) rec.name = String(info.name).slice(0, 64);
    if (exp !== null) rec.expires = new Date(exp).toISOString();
    uids[uid] = rec;
    stats.total += 1;
  };

  const fromObject = (o) => {
    const uid = o.uid ?? o.UID ?? o.userid ?? o.user_id ?? o.id;
    const status = String(o.status ?? '').toLowerCase();
    add(uid, {
      name: o.name ?? o.char ?? o.char_name ?? o.note ?? o.owner,
      expires: o.expires ?? o.expire ?? o.expired ?? o.exp ?? o.until ?? o.expiry,
      disabled: o.active === false || o.enabled === false || ['banned', 'ban', 'disabled', 'inactive', 'off'].includes(status),
    });
  };

  const fromArray = (arr) => {
    for (const item of arr) {
      if (item && typeof item === 'object' && !Array.isArray(item)) fromObject(item);
      else add(item);
    }
  };

  const body = String(text || '').replace(/^﻿/, '').trim();
  if (/^[[{]/.test(body)) {
    let json;
    try {
      json = JSON.parse(body);
    } catch {
      json = undefined;
    }
    if (Array.isArray(json)) {
      fromArray(json);
      return { uids, stats, format: 'json' };
    }
    if (json && typeof json === 'object') {
      const inner = ['uids', 'whitelist', 'users', 'data', 'list'].find((k) => Array.isArray(json[k]) || (json[k] && typeof json[k] === 'object'));
      const target = inner ? json[inner] : json;
      if (Array.isArray(target)) fromArray(target);
      else {
        for (const [k, v] of Object.entries(target)) {
          if (v === false) add(k, { disabled: true });
          else if (v && typeof v === 'object') fromObject({ uid: k, ...v });
          else if (typeof v === 'string' && parseDate(v) === null) add(k, { name: v });
          else add(k, { expires: v });
        }
      }
      return { uids, stats, format: 'json' };
    }
  }

  /* teks biasa / tabel Lua: ambil angka per baris, tanggal di baris itu = kedaluwarsa */
  for (let line of body.split(/\r?\n/)) {
    line = line.replace(/(--|#|\/\/).*$/, '').trim();
    if (!line) continue;
    const date = (line.match(/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/) || [])[0];
    const clean = line.replace(/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/g, ' ');
    const nums = clean.match(/\b\d{3,19}\b/g) || [];
    const name = (clean.match(/[|,;\s]\s*([A-Za-z][\w .-]{1,40})\s*$/) || [])[1];
    for (const n of nums) add(n, { expires: date, name });
  }
  return { uids, stats, format: 'text' };
}

/** Pesan error yang ramah untuk masalah token GitHub. */
function explainHttp(status, host) {
  if (/github/.test(host) && (status === 401 || status === 403)) return `HTTP ${status} dari GitHub — token salah, kedaluwarsa, atau tidak punya akses ke repo ini.`;
  if (/github/.test(host) && status === 404) return 'HTTP 404 dari GitHub — repo/path salah, atau repo private dan token belum diisi.';
  return `HTTP ${status} dari ${host}`;
}

async function fetchText(url, headers = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'gt-license-partner-sync', ...headers }, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(explainHttp(res.status, new URL(url).hostname));
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error(`file terlalu besar (${Math.round(buf.length / 1024)} KB)`);
    return buf.toString('utf8');
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`timeout ${FETCH_TIMEOUT_MS / 1000} detik`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function githubHeaders(p, url) {
  const token = tokenFor(p);
  if (!token) return {};
  const host = new URL(url).hostname;
  if (!/(^|\.)github(usercontent)?\.com$/.test(host)) return {};
  return { Authorization: `Bearer ${token}` };
}

/**
 * Tarik daftar UID mitra. Kalau gagal atau hasilnya kosong/aneh, daftar lama
 * dipertahankan (buyer mitra tidak mendadak terkunci saat GitHub/Pastebin down).
 */
async function syncUids(id, { fetcher = fetchText, now = Date.now() } = {}) {
  const data = await store.read();
  const p = get(data, id);
  if (!p) return { ok: false, error: 'Mitra tidak ditemukan.' };
  const url = normalizeUrl(p.uid_url);
  let result;
  try {
    if (!p.uid_url) throw new Error('Mitra ini tidak memakai daftar UID (akses lewat role Discord / loader cadangan).');
    if (!url) throw new Error('URL daftar UID tidak valid (harus https).');
    const text = await fetcher(url, githubHeaders(p, url));
    if (/^\s*<(!doctype|html)/i.test(text)) throw new Error('URL mengembalikan halaman HTML, bukan isi mentah. Pakai link raw.');
    const parsed = parseUidList(text, now);
    const prevCount = Object.keys(p.uids || {}).length;
    if (parsed.stats.total === 0 && (text.trim() !== '' || prevCount > 0)) {
      throw new Error('Tidak ada UID terbaca. Format tidak dikenali, daftar lama tetap dipakai.');
    }
    result = { ok: true, uids: parsed.uids, stats: { ...parsed.stats, format: parsed.format } };
  } catch (err) {
    result = { ok: false, error: String(err.message || err).slice(0, 200) };
  }
  const at = new Date(now).toISOString();
  await store.update((db) => {
    const cur = db.settings.partners && db.settings.partners[id];
    if (!cur) return;
    cur.synced_at = at;
    if (result.ok) {
      cur.uids = result.uids;
      cur.sync_ok_at = at;
      cur.sync_error = '';
      cur.sync_stats = result.stats;
    } else {
      cur.sync_error = result.error;
    }
  });
  return result;
}

/** Tarik file script mitra dari repo GitHub (token di env, tidak pernah ke buyer). */
async function syncScripts(id, { fetcher = fetchText } = {}) {
  const data = await store.read();
  const p = get(data, id);
  if (!p) return { ok: false, error: 'Mitra tidak ditemukan.' };
  const files = (p.scripts || []).filter((s) => s.path && store.isSafeName(s.name));
  if (!files.length) return { ok: false, error: 'Tidak ada script dengan path GitHub.' };
  if (!/^[\w.-]+\/[\w.-]+$/.test(p.repo || '')) return { ok: false, error: 'Repo GitHub belum diisi (format owner/repo).' };
  const token = tokenFor(p);
  const branch = p.branch || 'main';
  const done = [];
  const errors = [];
  for (const f of files) {
    const encPath = f.path.split('/').map(encodeURIComponent).join('/');
    const url = `https://api.github.com/repos/${p.repo}/contents/${encPath}?ref=${encodeURIComponent(branch)}`;
    try {
      const src = await fetcher(url, {
        Accept: 'application/vnd.github.raw',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      });
      if (!src.trim()) throw new Error('file kosong');
      if (/^\s*\{\s*"message"\s*:/.test(src)) throw new Error(`GitHub: ${(JSON.parse(src).message || '').slice(0, 80)}`);
      await store.writeScript(f.name, src);
      done.push(f.name);
    } catch (err) {
      errors.push(`${f.name}: ${err.message}`);
    }
  }
  const at = new Date().toISOString();
  const client = normalizeClient(p.client) || 'bothax';
  await store.update((db) => {
    for (const name of done) {
      db.scripts[name] = { ...(db.scripts[name] || {}), client, version: db.scripts[name] && db.scripts[name].version ? db.scripts[name].version : '1.0', partner: id, updated_at: at };
    }
    const cur = db.settings.partners && db.settings.partners[id];
    if (cur) {
      cur.scripts_synced_at = at;
      cur.scripts_error = errors.join(' · ').slice(0, 300);
    }
  });
  return { ok: errors.length === 0, done, errors };
}

/* ---------------------------------------------------------------------------
 * Loader mitra: loader milik mitra disimpan sebagai script biasa (Scripts Lua,
 * client Bothax/CGT) dan ditunjuk lewat `loader_script`. Dipakai dua cara:
 *   1. Role Discord: di halaman Bot, role buyer mitra di-mapping ke script itu,
 *      lalu buyer `!add <uid> <role>` seperti biasa (kuota per role berlaku).
 *   2. Cadangan (`fallback`): UID yang tidak punya script apa pun di panel ini
 *      untuk client tsb langsung dikirimi loader mitra.
 * ------------------------------------------------------------------------- */

/** Peringatan kalau loader membawa token GitHub dalam teks biasa / pengacakan lemah. */
function loaderWarnings(src) {
  const s = String(src || '');
  const w = [];
  if (/github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}/.test(s)) w.push('Loader mitra berisi token GitHub dalam teks biasa — siapa pun yang membongkar loader bisa memakainya.');
  if (/local\s+asc\s*=\s*\{/.test(s) || /string\.byte\(_s,\s*_i\)\s*~\s*_k/.test(s)) w.push('Loader mitra diacak dengan XOR sederhana; isinya (termasuk token di dalamnya) mudah dibongkar.');
  return w;
}

/**
 * Loader mitra untuk UID yang tidak terdaftar di panel ini.
 * @returns {Promise<{id, name, script, source}|null>}
 */
async function fallbackLoader(data, client) {
  for (const p of list(data)) {
    if (p.enabled === false || p.fallback !== true || !store.isSafeName(p.loader_script || '')) continue;
    const meta = data.scripts[p.loader_script];
    const scriptClient = normalizeClient(meta && meta.client) || normalizeClient(p.client) || 'bothax';
    if (scriptClient !== client) continue;
    const source = await store.readScript(p.loader_script);
    if (source) return { id: p.id, name: p.name || p.id, script: p.loader_script, source };
  }
  return null;
}

/** Mitra aktif yang mendaftarkan UID ini (belum kedaluwarsa). */
function partnerAccess(data, uid, now = Date.now()) {
  const out = [];
  for (const p of list(data)) {
    if (p.enabled === false) continue;
    const rec = p.uids && p.uids[uid];
    if (!rec) continue;
    if (rec.expires && Date.parse(rec.expires) <= now) continue;
    const scripts = scriptNames(p);
    if (scripts.length) out.push({ id: p.id, name: p.name || p.id, scripts, expires: rec.expires || null });
  }
  return out;
}

/** Gabungan script whitelist + mitra. `entry` null = UID hanya terdaftar di mitra. */
function resolveAccess(data, uid) {
  const entry = data.whitelist[uid] || null;
  const partners = partnerAccess(data, uid);
  const own = entry && Array.isArray(entry.scripts) ? entry.scripts : [];
  const scripts = Array.from(new Set([...own, ...partners.flatMap((p) => p.scripts)]));
  return { entry, partners, scripts };
}

function partnerOfScript(partners, script) {
  return partners.find((p) => p.scripts.includes(script)) || null;
}

/** Validasi + simpan konfigurasi mitra dari form panel. */
function sanitizeConfig(input) {
  const errors = [];
  const name = String(input.name || '').trim().slice(0, 40);
  if (!name) errors.push('Nama mitra wajib diisi.');
  /* daftar UID opsional: mitra bisa cukup lewat role Discord + loader cadangan */
  const rawUrl = String(input.uid_url || '').trim();
  const uidUrl = rawUrl ? normalizeUrl(rawUrl) : '';
  if (rawUrl && !uidUrl) errors.push('Link daftar UID harus https (GitHub raw, Pastebin, dll).');
  const fallback = input.fallback === '1' || input.fallback === 'on' || input.fallback === true;
  const scripts = [];
  for (const line of String(input.scripts || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const [n, ...rest] = t.split('=');
    const sname = n.trim();
    const spath = rest.join('=').trim().replace(/^\/+/, '');
    if (!store.isSafeName(sname)) {
      errors.push(`Nama script "${sname}" tidak valid (huruf, angka, - dan _ saja).`);
      continue;
    }
    if (spath && (spath.includes('..') || spath.length > 200)) {
      errors.push(`Path "${spath}" tidak valid.`);
      continue;
    }
    scripts.push(spath ? { name: sname, path: spath } : { name: sname });
  }
  const loaderScript = String(input.loader_script || '').trim();
  if (loaderScript && !store.isSafeName(loaderScript)) errors.push('Nama script loader mitra tidak valid.');
  if (fallback && !loaderScript) errors.push('Pilih script loader mitra untuk dipakai sebagai cadangan.');
  if (!scripts.length && !loaderScript) errors.push('Isi script mitra atau pilih script loader mitra.');
  if (uidUrl && !scripts.length) errors.push('Daftar UID butuh minimal satu script mitra.');
  const repo = String(input.repo || '').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
  if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) errors.push('Repo GitHub harus format owner/repo.');
  if (scripts.some((s) => s.path) && !repo) errors.push('Script dengan path butuh Repo GitHub.');
  const interval = Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, parseInt(input.interval_min, 10) || 5));
  return {
    errors,
    config: {
      name,
      enabled: input.enabled === 'on' || input.enabled === true || input.enabled === '1',
      client: normalizeClient(input.client) || 'bothax',
      uid_url: uidUrl || '',
      fallback,
      loader_script: loaderScript,
      scripts,
      repo,
      branch: String(input.branch || 'main').trim().slice(0, 60) || 'main',
      interval_min: interval,
    },
  };
}

/* ---------------------------------------------------------------- scheduler */

let timer = null;
const running = new Set();

async function tick() {
  let data;
  try {
    data = await store.read();
  } catch {
    return;
  }
  const now = Date.now();
  for (const p of list(data)) {
    if (p.enabled === false || !p.uid_url || running.has(p.id)) continue;
    const last = p.synced_at ? Date.parse(p.synced_at) : 0;
    if (now - last < (p.interval_min || 5) * 60000) continue;
    running.add(p.id);
    syncUids(p.id)
      .then((r) => {
        if (!r.ok) console.warn(`[mitra] sync ${p.id} gagal: ${r.error}`);
      })
      .catch((err) => console.warn(`[mitra] sync ${p.id} error:`, err.message))
      .finally(() => running.delete(p.id));
  }
}

function startScheduler() {
  if (timer) return;
  timer = setInterval(tick, 60 * 1000);
  timer.unref();
  setTimeout(tick, 5000).unref();
}

module.exports = {
  ID_RE,
  loaderWarnings,
  fallbackLoader,
  TOKEN_RE,
  tokenSource,
  publicView,
  list,
  get,
  tokenEnvName,
  tokenFor,
  scriptNames,
  normalizeUrl,
  parseUidList,
  syncUids,
  syncScripts,
  partnerAccess,
  resolveAccess,
  partnerOfScript,
  sanitizeConfig,
  startScheduler,
};
