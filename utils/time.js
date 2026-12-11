'use strict';

/**
 * utils/time.js — semua tampilan waktu memakai WIB (Asia/Jakarta, UTC+7).
 *
 * Data tetap disimpan sebagai ISO UTC (`toISOString()`) supaya urutan dan
 * perbandingan tidak bergantung zona. Konversi hanya terjadi saat ditampilkan,
 * dan saat menentukan "tanggal hari ini" (nama file log harian, tag backup).
 */

const TZ = 'Asia/Jakarta';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (value === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function wibParts(value) {
  const d = toDate(value);
  if (!d) return null;
  const out = {};
  for (const p of partsFmt.formatToParts(d)) out[p.type] = p.value;
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === '24' ? '00' : out.hour,
    minute: out.minute,
    second: out.second,
  };
}

/** "10 Des 2026 14:05 WIB" (atau dengan detik). Nilai kosong → "—". */
function formatWib(value, { seconds = false, suffix = true } = {}) {
  const p = wibParts(value);
  if (!p) return '—';
  const time = seconds ? `${p.hour}:${p.minute}:${p.second}` : `${p.hour}:${p.minute}`;
  return `${Number(p.day)} ${MONTHS[Number(p.month) - 1]} ${p.year} ${time}${suffix ? ' WIB' : ''}`;
}

/** "YYYY-MM-DD" menurut kalender WIB — untuk nama file log harian & tag backup. */
function wibDate(value = new Date()) {
  const p = wibParts(value);
  if (!p) return '';
  return `${p.year}-${p.month}-${p.day}`;
}

/** "5 menit lalu", "2 jam lalu", "3 hari lalu". */
function timeAgo(value, now = Date.now()) {
  const d = toDate(value);
  if (!d) return '—';
  const diff = Math.max(0, Math.floor((now - d.getTime()) / 1000));
  if (diff < 45) return 'baru saja';
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))} menit lalu`;
  if (diff < 86400) return `${Math.round(diff / 3600)} jam lalu`;
  if (diff < 86400 * 30) return `${Math.round(diff / 86400)} hari lalu`;
  return formatWib(d, { suffix: false }).split(' ').slice(0, 3).join(' ');
}

module.exports = { TZ, formatWib, wibDate, timeAgo };
