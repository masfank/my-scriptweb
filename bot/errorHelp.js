'use strict';

/**
 * bot/errorHelp.js — embed `!error` untuk Discord.
 *
 *   !error              → daftar semua jenis error, dikelompokkan per tahap
 *   !error <kode|kata>  → penyebab + langkah buyer (+ langkah admin kalau pengirim admin)
 *
 * Isi diambil dari utils/errorCatalog.js, sama dengan halaman /help dan panel.
 */

const errorCatalog = require('../utils/errorCatalog');

const STAGE_ORDER = ['device', 'publik', 'private', 'script'];
const STAGE_ICON = { device: '📡', publik: '🌐', private: '🔐', script: '📜' };
const WHO_ICON = { buyer: '🙋 Buyer', admin: '🛠️ Admin', keduanya: '🤝 Buyer & admin' };

function baseUrl() {
  return String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
}

function bullets(items, max = 1000) {
  return items.map((s, i) => `${i + 1}. ${s}`).join('\n').slice(0, max) || '—';
}

function renderList(prefix, base) {
  const fields = [];
  for (const stage of STAGE_ORDER) {
    const rows = Object.entries(errorCatalog.CATALOG)
      .filter(([, e]) => e.stage === stage)
      .map(([code, e]) => `\`${code}\` — ${e.title}`);
    if (rows.length) {
      fields.push({
        name: `${STAGE_ICON[stage]} ${errorCatalog.STAGE_LABEL[stage] || stage}`,
        value: rows.join('\n').slice(0, 1024),
      });
    }
  }
  return {
    color: 'info',
    title: 'Jenis Error Loader',
    description: [
      `Ketik \`${prefix}error <kode>\` untuk penyebab & solusi, mis. \`${prefix}error not_found\`.`,
      `Bisa juga kata biasa: \`${prefix}error timeout\`, \`${prefix}error jam\`, \`${prefix}error banned\`.`,
      'Kode error tertulis di dialog/console game setelah "Kode:".',
      base ? `Panduan lengkap: ${base}/help` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    fields,
  };
}

function renderOne(e, { isAdmin, base }) {
  const fields = [
    { name: 'Tahap', value: `${STAGE_ICON[e.stage] || ''} ${errorCatalog.STAGE_LABEL[e.stage] || e.stage}`, inline: true },
    { name: 'Yang bertindak', value: WHO_ICON[e.who] || e.who, inline: true },
    { name: '🙋 Solusi untuk buyer', value: bullets(e.buyer) },
  ];
  if (isAdmin) fields.push({ name: '🛠️ Langkah admin', value: bullets(e.admin) });
  if (isAdmin && e.fallback) fields.push({ name: '🩹 Alternatif sementara', value: e.fallback.slice(0, 1024) });
  if (!isAdmin && e.who !== 'buyer') {
    fields.push({ name: 'Masih gagal?', value: 'Kirim screenshot dialog error + UID kamu ke admin.' });
  }
  if (base) fields.push({ name: 'Panduan', value: `${base}/help#${e.code}` });
  return {
    color: e.who === 'buyer' ? 'warn' : 'err',
    title: `${e.title} · ${e.code}`,
    description: e.cause,
    fields,
  };
}

/** @returns {{color, title, description, fields}} */
function render(query, { prefix = '!', isAdmin = false, baseUrl: base = '' } = {}) {
  const q = String(query || '').trim();
  if (!q || /^(list|semua|all|daftar)$/i.test(q)) return renderList(prefix, base);
  const hits = errorCatalog.search(q);
  if (hits.length === 1) return renderOne(hits[0], { isAdmin, base });
  if (hits.length > 1) {
    return {
      color: 'info',
      title: `Beberapa error cocok dengan "${q.slice(0, 40)}"`,
      description: hits.map((e) => `\`${prefix}error ${e.code}\` — ${e.title}`).join('\n'),
      fields: [],
    };
  }
  return {
    color: 'warn',
    title: 'Error Tidak Dikenal',
    description: `Tidak ada error yang cocok dengan \`${q.slice(0, 40)}\`.\nKetik \`${prefix}error\` untuk melihat semua jenis error.`,
    fields: [],
  };
}

module.exports = { render, baseUrl };
