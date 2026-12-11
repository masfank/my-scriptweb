'use strict';

/**
 * controllers/logController.js — riwayat aktivitas eksekusi script buyer (/api/verify).
 */

const store = require('../db/store');
const { formatWib, timeAgo } = require('../utils/time');
const asyncHandler = require('../middleware/asyncHandler');

const PAGE_SIZE = 50;

const RESULT_LABELS = {
  ok: 'OK · Script Terkirim',
  invalid_secret: 'Ditolak · Token / Secret Salah',
  bad_request: 'Ditolak · Parameter Tidak Valid',
  not_found: 'Ditolak · UID Belum Terdaftar',
  banned: 'Ditolak · UID Banned',
  uid_locked: 'Ditolak · Terkunci ke UID Lain',
  uid_not_allowed: 'Ditolak · UID Tidak Diizinkan',
  script_mismatch: 'Ditolak · Tidak Punya Izin Script',
  script_missing: 'Error · File .lua Tidak Ditemukan',
  token_revoked: 'Ditolak · Token Nonaktif / Dicabut',
  stage_expired: 'Ditolak · Sesi Loader Habis',
  stage_limited: 'Ditolak · Loader Terlalu Sering',
  stage_ip_blocked: 'Ditolak · IP Diblokir Sementara',
  stage_uid_mismatch: 'Ditolak · Tiket Dipakai UID Lain',
  stage_required: 'Ditolak · Wajib Loader Bertahap',
  stage_disabled: 'Ditolak · Loader Bertahap Mati',
  payload_expired: 'Ditolak · Jam Device Tidak Sinkron',
  replay_detected: 'Ditolak · Request Ganda',
  encrypted_payload_required: 'Ditolak · Loader Versi Lama',
  client_list: 'Gagal di Client · Daftar Script',
  client_verify: 'Gagal di Client · Verifikasi',
  client_run: 'Gagal di Client · Jalankan Script',
  client_init: 'Gagal di Client · Inisialisasi',
  client_unknown: 'Gagal di Client · Tidak Diketahui',
};

function displayTimeFull(iso) {
  return formatWib(iso, { seconds: true });
}

function buildQuery(q, status, script) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (status && status !== 'semua') params.set('status', status);
  if (script && script !== 'semua') params.set('script', script);
  return params;
}

exports.list = asyncHandler(async (req, res) => {
  const data = await store.read();
  const files = await store.listScripts();

  const scriptSet = new Set([
    ...Object.keys(data.scripts),
    ...files.map((f) => f.name),
  ]);

  const rawLogs = await store.readLogs();
  for (const item of rawLogs) {
    if (item && item.script && store.isSafeName(item.script) && !item.script.startsWith('_')) {
      scriptSet.add(item.script);
    }
  }
  const scripts = Array.from(scriptSet).sort((a, b) => a.localeCompare(b));

  const totalCount = rawLogs.length;
  const okCount = rawLogs.filter((l) => l && l.result === 'ok').length;
  const clientCount = rawLogs.filter((l) => l && String(l.result).startsWith('client_')).length;
  const rejectedCount = totalCount - okCount;

  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const statusRaw = typeof req.query.status === 'string' ? req.query.status : 'semua';
  const status = ['semua', 'ok', 'rejected', 'client'].includes(statusRaw) ? statusRaw : 'semua';
  const scriptFilter =
    typeof req.query.script === 'string' && req.query.script !== 'semua'
      ? req.query.script.trim()
      : 'semua';

  let entries = rawLogs.map((l) => {
    const uid = l.uid || '';
    const wl = uid && data.whitelist[uid] ? data.whitelist[uid] : null;
    const tok = l.token_id && data.tokens[l.token_id] ? data.tokens[l.token_id] : null;
    const result = l.result || 'unknown';
    const resultLabel = RESULT_LABELS[result] || `Ditolak · ${result}`;

    return {
      id: l.id || '',
      at: l.at || '',
      at_display: displayTimeFull(l.at),
      at_date: formatWib(l.at, { suffix: false }).split(' ').slice(0, 3).join(' '),
      at_time: (formatWib(l.at, { seconds: true, suffix: false }).split(' ')[3] || '') + ' WIB',
      at_ago: timeAgo(l.at),
      uid,
      char_name: l.char_name || '',
      in_whitelist: Boolean(wl),
      discord_id: wl && wl.discord_id ? wl.discord_id : '',
      buyer_note: wl && wl.note ? wl.note : '',
      script: l.script || '',
      result,
      is_ok: result === 'ok',
      is_client: result.startsWith('client_'),
      result_label: resultLabel,
      detail: l.detail || '',
      via: l.via || '-',
      token_id: l.token_id || '',
      token_label: l.token_label || (tok ? tok.label : ''),
      ip: l.ip || '—',
    };
  });

  if (status === 'ok') {
    entries = entries.filter((e) => e.is_ok);
  } else if (status === 'rejected') {
    entries = entries.filter((e) => !e.is_ok);
  } else if (status === 'client') {
    entries = entries.filter((e) => e.is_client);
  }

  if (scriptFilter !== 'semua') {
    entries = entries.filter((e) => e.script === scriptFilter);
  }

  const qLower = q.toLowerCase();
  if (qLower) {
    entries = entries.filter(
      (e) =>
        e.uid.toLowerCase().includes(qLower) ||
        e.char_name.toLowerCase().includes(qLower) ||
        e.discord_id.toLowerCase().includes(qLower) ||
        e.buyer_note.toLowerCase().includes(qLower) ||
        e.script.toLowerCase().includes(qLower) ||
        e.token_label.toLowerCase().includes(qLower) ||
        e.token_id.toLowerCase().includes(qLower) ||
        e.ip.toLowerCase().includes(qLower) ||
        e.result.toLowerCase().includes(qLower) ||
        e.result_label.toLowerCase().includes(qLower)
    );
  }

  const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(req.query.page) || 1));
  const start = (page - 1) * PAGE_SIZE;
  const rows = entries.slice(start, start + PAGE_SIZE);

  const query = buildQuery(q, status, scriptFilter);
  const pageUrl = (n) => {
    const params = new URLSearchParams(query);
    params.set('page', String(n));
    return '/admin/logs?' + params.toString();
  };

  res.render('logs', {
    title: 'Log Aktivitas Buyer',
    admin: req.admin,
    rows,
    stats: {
      total: totalCount,
      ok: okCount,
      rejected: rejectedCount,
      client: clientCount,
      max: store.MAX_LOGS,
    },
    filters: { q, status, script: scriptFilter },
    scripts,
    page,
    pages,
    totalRows: entries.length,
    discordWebhook: data.settings.discord_webhook || '',
    msg: typeof req.query.ok === 'string' ? req.query.ok : null,
    err: typeof req.query.err === 'string' ? req.query.err : null,
    prevUrl: page > 1 ? pageUrl(page - 1) : null,
    nextUrl: page < pages ? pageUrl(page + 1) : null,
  });
});

exports.clear = asyncHandler(async (req, res) => {
  await store.clearLogs();

  if (req.accepts(['html', 'json']) === 'json') {
    return res.json({ ok: true });
  }
  return res.redirect(
    '/admin/logs?ok=' + encodeURIComponent('Seluruh riwayat log aktivitas berhasil dibersihkan.')
  );
});
