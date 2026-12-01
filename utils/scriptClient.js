'use strict';

/**
 * utils/scriptClient.js — penentuan target client script ('cgt' | 'bothax').
 */

const VALID_CLIENTS = ['cgt', 'bothax'];

const CLIENT_LABELS = {
  cgt: 'CGT',
  bothax: 'Bothax',
};

function normalizeClient(raw) {
  const v = String(raw || '').trim().toLowerCase();
  return VALID_CLIENTS.includes(v) ? v : null;
}

function inferScriptClient(name, meta) {
  const fromMeta = meta && normalizeClient(meta.client);
  if (fromMeta) return fromMeta;
  if (/bothax/i.test(String(name || ''))) return 'bothax';
  return 'cgt';
}

function detectRequestClient(req) {
  const fromQuery = normalizeClient(req.query && req.query.client);
  if (fromQuery) return fromQuery;

  const fromHeader = normalizeClient(req.get('x-client'));
  if (fromHeader) return fromHeader;

  const ua = String(req.get('user-agent') || '').toLowerCase();
  if (ua.startsWith('bothax-license-loader')) return 'bothax';
  if (ua.startsWith('cgt-license-loader')) return 'cgt';
  return null;
}

module.exports = {
  VALID_CLIENTS,
  CLIENT_LABELS,
  normalizeClient,
  inferScriptClient,
  detectRequestClient,
};
