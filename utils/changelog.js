'use strict';

/**
 * utils/changelog.js — baca CHANGELOG.md jadi data terstruktur untuk halaman panel.
 *
 * Sengaja parser kecil (tanpa library markdown): hanya mengenal struktur yang
 * dipakai CHANGELOG.md — "## [versi] — tanggal · judul", "### Kategori", dan
 * butir "- ". Teks inline hanya mendukung `kode` dan **tebal**; hasilnya berupa
 * token, jadi view tetap meng-escape semua isi (tidak ada HTML mentah).
 */

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'CHANGELOG.md');
const RELEASE_RE = /^## \[([^\]]+)\]\s*[—-]\s*(\d{4}-\d{2}-\d{2})\s*(?:·\s*(.+))?$/;

const KIND = {
  'Perlu tindakan admin': 'action',
  Baru: 'new',
  Diubah: 'changed',
  Diperbaiki: 'fixed',
  Keamanan: 'security',
  'Catatan teknis': 'tech',
};

/** "pakai `kode` dan **tebal**" → [{t:'text'},{t:'code'},{t:'bold'}] */
function inline(text) {
  const out = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    out.push(m[1] !== undefined ? { t: 'code', v: m[1] } : { t: 'bold', v: m[2] });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

function parse(md) {
  const releases = [];
  let rel = null;
  let sec = null;
  for (const raw of String(md).replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const r = line.match(RELEASE_RE);
    if (r) {
      rel = { version: r[1], date: r[2], title: (r[3] || '').trim(), sections: [] };
      releases.push(rel);
      sec = null;
      continue;
    }
    if (!rel) continue;
    if (line.startsWith('### ')) {
      const name = line.slice(4).trim();
      sec = { name, kind: KIND[name] || 'other', items: [] };
      rel.sections.push(sec);
      continue;
    }
    if (/^- /.test(line) && sec) {
      sec.items.push(inline(line.slice(2).trim()));
      continue;
    }
    /* baris lanjutan dari butir sebelumnya (indentasi) */
    if (/^\s{2,}\S/.test(raw) && sec && sec.items.length) {
      sec.items[sec.items.length - 1].push({ t: 'text', v: ' ' }, ...inline(line.trim()));
    }
  }
  return releases;
}

let cache = { mtimeMs: 0, releases: [] };

function load() {
  try {
    const stat = fs.statSync(FILE);
    if (stat.mtimeMs !== cache.mtimeMs) {
      cache = { mtimeMs: stat.mtimeMs, releases: parse(fs.readFileSync(FILE, 'utf8')) };
    }
  } catch {
    cache = { mtimeMs: 0, releases: [] };
  }
  return cache.releases;
}

function latestVersion() {
  const r = load()[0];
  return r ? r.version : '';
}

module.exports = { FILE, parse, load, latestVersion, inline, KIND };
