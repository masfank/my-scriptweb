'use strict';

/**
 * utils/webConfig.js — Save & Load Config per UID per script.
 *
 * Load  : source Lua punya slot `local <NAMA>_SAVED_CONFIG = ""`. Saat
 *         /api/verify mengirim source, server mengganti slot itu dengan config
 *         tersimpan dan menambah blok global CGT_CFG_* untuk tombol Save.
 * Save  : skrip POST ke /api/config dengan header X-Config-Key. Kunci =
 *         HMAC-SHA256(app_secret, "<uid>|<script>") sehingga hanya bisa
 *         menulis slot miliknya sendiri.
 *
 * Format config tetap milik script (PNBCFG1;, PTHTCFG1;, ...) — server tidak
 * memvalidasi isi field, hanya prefix, ukuran, dan karakter NUL.
 */

const crypto = require('crypto');

const MAX_CONFIG_LEN = 8192;
const MARKER_RE = /^([ \t]*)local\s+([A-Za-z_][A-Za-z0-9_]*_SAVED_CONFIG)\s*=\s*(?:""|''|\[\[\]\])/m;
const PREFIX_RE = /^[A-Z][A-Z0-9_]{2,15};/;
const KEY_RE = /^[a-f0-9]{64}$/;

function deriveConfigKey(appSecret, uid, script) {
  return crypto
    .createHmac('sha256', String(appSecret || ''))
    .update(`${uid}|${script}`)
    .digest('hex');
}

function isConfigKey(value) {
  return typeof value === 'string' && KEY_RE.test(value);
}

function normalizeConfigText(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'bad_config' };
  const value = raw.trim();
  if (!value) return { ok: false, error: 'bad_config' };
  if (value.length > MAX_CONFIG_LEN) return { ok: false, error: 'config_too_large' };
  if (value.includes('\u0000')) return { ok: false, error: 'bad_config' };
  if (!PREFIX_RE.test(value)) return { ok: false, error: 'bad_config' };
  return { ok: true, value };
}

function trimBaseUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

/* JSON string literal juga literal string Lua yang valid (escape " dan \ sama). */
function luaString(value) {
  return JSON.stringify(String(value));
}

/** Base URL panel untuk tombol Save. PUBLIC_BASE_URL menang atas header Host. */
function publicBaseUrl(req) {
  const configured = trimBaseUrl(process.env.PUBLIC_BASE_URL);
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
}

/**
 * Ganti slot `local X_SAVED_CONFIG = ""` dengan config tersimpan dan suntik
 * blok kredensial Save. Source tanpa slot config dikembalikan apa adanya.
 */
function injectWebConfig(source, { value, key, baseUrl, uid, script }) {
  const match = MARKER_RE.exec(source);
  if (!match) return source;
  const indent = match[1] || '';
  const slot = match[2];

  const endpoint = `${trimBaseUrl(baseUrl)}/api/config`;
  const block = [
    '-- [web-config] disuntik server: Load otomatis, Save lewat panel',
    `CGT_CFG_URL = ${luaString(endpoint)}`,
    `CGT_CFG_KEY = ${luaString(key || '')}`,
    `CGT_CFG_UID = ${luaString(uid)}`,
    `CGT_CFG_SCRIPT = ${luaString(script)}`,
  ].join('\n');

  const declaration = value
    ? `${indent}local ${slot} = ${luaString(value)}`
    : match[0];

  return source.replace(match[0], `${block}\n${declaration}`);
}

module.exports = {
  MAX_CONFIG_LEN,
  MARKER_RE,
  PREFIX_RE,
  deriveConfigKey,
  isConfigKey,
  normalizeConfigText,
  publicBaseUrl,
  injectWebConfig,
};
