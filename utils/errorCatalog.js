'use strict';

/**
 * utils/errorCatalog.js — satu sumber kebenaran untuk semua kode error loader.
 *
 * Dipakai oleh:
 *   - halaman admin /admin/loader-private (diagnosa + tombol fix)
 *   - halaman publik /help            (dokumentasi untuk buyer)
 *   - Loader Private                  (pesan dialog in-game)
 *   - bot !diag                        (saran perbaikan)
 *
 * Setiap entri:
 *   title    judul singkat
 *   stage    tahap tempat error muncul: publik | private | script | device
 *   who      siapa yang harus bertindak: buyer | admin | keduanya
 *   cause    penyebab, bahasa awam
 *   buyer    langkah untuk buyer (array)
 *   admin    langkah untuk admin (array)
 *   fix      id aksi otomatis di halaman admin (opsional)
 *   fallback alternatif sementara (opsional)
 */

const CATALOG = {
  /* ---- tahap Loader Publik → server (/api/stage) ---- */
  transport: {
    title: 'Gagal konek / request timeout',
    stage: 'device',
    who: 'buyer',
    cause: 'Request dari game tidak sampai ke server atau balasannya tidak selesai diunduh. Biasanya karena jaringan device: DNS/ISP memblokir domain, VPN/proxy, atau koneksi lambat saat mengunduh script besar.',
    buyer: [
      'Ganti jaringan: WiFi ↔ data seluler.',
      'Matikan VPN, proxy, DNS khusus (1.1.1.1, AdGuard, NextDNS).',
      'Kalau bisa ubah DNS: pakai 8.8.8.8 / 8.8.4.4.',
      'Jalankan ulang loader. Loader otomatis mencoba 1x lagi.',
    ],
    admin: [
      'Cek di Loader Private → Diagnosa UID: kalau "belum ada request", masalahnya pasti di jaringan buyer.',
      'Buat Loader Darurat untuk UID itu: timeout 60 detik + base URL alternatif (mis. domain Railway asli, bukan custom domain).',
      'Kalau banyak buyer kena bersamaan: cek status hosting / domain.',
    ],
    fix: 'emergency',
    fallback: 'Loader Darurat dengan base URL alternatif + timeout 60 detik.',
  },
  http: {
    title: 'Server membalas HTTP selain 200',
    stage: 'device',
    who: 'admin',
    cause: 'Server atau proxy di depannya (Cloudflare/Railway) membalas error, mis. 502/503 saat server restart atau 403 dari firewall.',
    buyer: ['Tunggu 1–2 menit lalu jalankan ulang.', 'Kalau tetap, kirim screenshot ke admin.'],
    admin: ['Cek log deploy hosting dan /healthz.', 'Kalau 403: cek aturan firewall/WAF Cloudflare untuk path /api/*.'],
  },
  not_found: {
    title: 'UID belum terdaftar',
    stage: 'private',
    who: 'buyer',
    cause: 'UID akun Growtopia ini belum ada di whitelist.',
    buyer: ['Daftarkan lewat bot Discord: !add <uid> <role>.', 'Pastikan UID yang didaftarkan sama dengan akun yang sedang dipakai (cek !myuid).'],
    admin: ['Cek apakah buyer punya role buyer.', 'Daftarkan manual: !forceadd <uid> @buyer <role>, atau tombol Tambah di panel.'],
    fix: 'register',
  },
  banned: {
    title: 'UID diblokir',
    stage: 'private',
    who: 'admin',
    cause: 'Status UID adalah banned.',
    buyer: ['Hubungi admin.'],
    admin: ['Kalau tidak sengaja: Unban dari halaman ini atau !unban <uid>.'],
    fix: 'unban',
  },
  no_scripts: {
    title: 'UID tidak punya script untuk client ini',
    stage: 'private',
    who: 'keduanya',
    cause: 'UID terdaftar tapi tidak punya script untuk client yang dipakai (CGT vs Bothax), atau script-nya dicabut karena role hilang.',
    buyer: ['Pastikan memakai loader client yang benar (CGT atau Bothax).', 'Cek role Discord masih ada, lalu !myuid.'],
    admin: ['Cek role buyer dengan !buyer @buyer.', 'Ikat ulang role ke UID: !bind <uid> <role>.'],
    fix: 'bind',
  },
  script_mismatch: {
    title: 'Script tidak dimiliki UID',
    stage: 'private',
    who: 'keduanya',
    cause: 'Loader meminta script tertentu yang tidak terdaftar untuk UID ini.',
    buyer: ['Pakai loader dengan script "auto".', 'Kalau beli role baru: !add <uid> <role> untuk UID ini.'],
    admin: ['Ikat role yang benar ke UID: !bind <uid> <role>.'],
    fix: 'bind',
  },
  payload_expired: {
    title: 'Jam device tidak sinkron',
    stage: 'publik',
    who: 'buyer',
    cause: 'Jam di HP/PC/emulator buyer meleset lebih jauh dari toleransi yang diatur admin. Hanya muncul kalau admin menyalakan "Cek jam device" (default mati).',
    buyer: ['Nyalakan "Tanggal & waktu otomatis" dan "Zona waktu otomatis".', 'Pakai VMOS / VPhoneGaga? Samakan jam emulator dengan jam HP, atau minta admin.', 'Restart game lalu jalankan ulang loader.'],
    admin: ['Keamanan Loader → Cek jam device → pilih "Tidak dicek", atau perbesar toleransinya.'],
  },
  replay_detected: {
    title: 'Request ganda',
    stage: 'publik',
    who: 'buyer',
    cause: 'URL request yang persis sama dikirim dua kali (biasanya double-execute atau retry terlalu cepat).',
    buyer: ['Jalankan loader sekali saja, tunggu sampai selesai.'],
    admin: ['Abaikan kalau sesekali. Kalau terus-menerus dari IP tak dikenal: kemungkinan percobaan replay.'],
  },
  decryption_failed: {
    title: 'Loader rusak / versi lama',
    stage: 'publik',
    who: 'keduanya',
    cause: 'Kunci di loader tidak cocok dengan server, biasanya karena kunci Loader Publik sudah dirotasi atau file loader diedit.',
    buyer: ['Minta / unduh Loader Publik terbaru.'],
    admin: ['Bagikan ulang Loader Publik terbaru dari halaman Keamanan Loader.'],
  },
  malformed_payload: {
    title: 'Payload tidak valid',
    stage: 'publik',
    who: 'keduanya',
    cause: 'Isi request tidak sesuai format (file loader diedit, atau nama char berisi karakter aneh).',
    buyer: ['Unduh ulang Loader Publik, jangan edit isinya.'],
    admin: ['Bagikan ulang Loader Publik terbaru.'],
  },
  stage_disabled: {
    title: 'Loader bertahap dimatikan',
    stage: 'publik',
    who: 'admin',
    cause: 'Admin mematikan endpoint /api/stage.',
    buyer: ['Hubungi admin, atau pakai loader lama sementara.'],
    admin: ['Aktifkan lagi di Keamanan Loader.'],
  },
  stage_limited: {
    title: 'Loader dijalankan terlalu sering',
    stage: 'private',
    who: 'buyer',
    cause: 'Lebih dari 12 permintaan loader untuk UID ini dalam 10 menit.',
    buyer: ['Tunggu sekitar 10 menit lalu coba lagi.'],
    admin: ['Reset batas UID dari halaman Loader Private kalau buyer memang sedang dibantu.'],
    fix: 'reset_limits',
  },
  stage_ip_blocked: {
    title: 'IP diblokir sementara (lama)',
    stage: 'private',
    who: 'keduanya',
    cause: 'Kode dari versi lama. Sejak v3.3 server tidak lagi memblokir IP otomatis; IP yang dipakai banyak pemilik hanya ditandai di Loader Private → Pantauan IP.',
    buyer: ['Jalankan ulang loader. Kalau tetap muncul, hubungi admin.'],
    admin: ['Tidak dikirim lagi oleh server. Kalau masih muncul, pastikan server sudah di-deploy versi terbaru.', 'Nilai IP bersama di Loader Private → Pantauan IP, lalu Ban UID bila memang berbagi akun.'],
    fix: 'reset_limits',
  },
  stage_expired: {
    title: 'Sesi loader habis',
    stage: 'script',
    who: 'buyer',
    cause: 'Tiket Loader Private berlaku 3 menit dan maksimal 2 kali ambil script. Dialog pilih script dibiarkan terlalu lama, atau server baru restart.',
    buyer: ['Jalankan ulang Loader Publik.'],
    admin: ['Tidak perlu tindakan, kecuali sering terjadi setelah deploy.'],
  },
  stage_uid_mismatch: {
    title: 'Tiket dipakai UID lain',
    stage: 'script',
    who: 'admin',
    cause: 'Loader Private milik satu UID dipakai untuk UID lain — tanda Loader Private dibagikan/dibongkar.',
    buyer: ['Jalankan Loader Publik dari akun sendiri.'],
    admin: ['Cek IP di log. Kalau berulang: ban UID terkait atau rotasi kunci Loader Publik.'],
  },
  stage_required: {
    title: 'Wajib Loader Bertahap',
    stage: 'publik',
    who: 'buyer',
    cause: 'Admin menonaktifkan loader lama berbasis secret global.',
    buyer: ['Minta Loader Publik terbaru dari admin.'],
    admin: ['Bagikan Loader Publik, atau buat Loader Darurat untuk buyer ini.'],
    fix: 'emergency',
  },
  emergency_expired: {
    title: 'Loader Darurat kedaluwarsa',
    stage: 'publik',
    who: 'buyer',
    cause: 'Loader Darurat hanya berlaku sementara dan sudah lewat masa berlakunya, atau dicabut admin.',
    buyer: ['Pakai Loader Publik biasa, atau minta Loader Darurat baru.'],
    admin: ['Buat Loader Darurat baru di halaman Loader Private.'],
    fix: 'emergency',
  },
  emergency_uid: {
    title: 'Loader Darurat untuk UID lain',
    stage: 'publik',
    who: 'buyer',
    cause: 'Loader Darurat terkunci ke satu UID dan dijalankan di akun lain.',
    buyer: ['Jalankan di akun yang UID-nya sesuai, atau minta Loader Darurat untuk akun ini.'],
    admin: ['Buat Loader Darurat untuk UID yang benar.'],
  },
  rate_limited: {
    title: 'Terlalu banyak request',
    stage: 'publik',
    who: 'buyer',
    cause: 'Batas request per menit per IP tercapai (beberapa buyer di NAT/warnet yang sama berbagi batas).',
    buyer: ['Tunggu 1 menit lalu coba lagi.'],
    admin: ['Kalau sering terjadi untuk buyer sah, naikkan limit di middleware/rateLimit.js.'],
  },
  crypto: {
    title: 'Balasan tidak bisa didekripsi',
    stage: 'script',
    who: 'keduanya',
    cause: 'Data terpotong di jalan (koneksi putus) atau loader tidak cocok dengan versi server.',
    buyer: ['Jalankan ulang. Kalau tetap: ganti jaringan.', 'Unduh Loader Publik terbaru.'],
    admin: ['Kalau hanya satu buyer: perlakukan seperti timeout (Loader Darurat).'],
    fix: 'emergency',
  },
  runtime: {
    title: 'Script error saat dijalankan',
    stage: 'script',
    who: 'admin',
    cause: 'Script berhasil diunduh tapi error saat compile/jalan (bug di script, atau API client berubah).',
    buyer: ['Kirim screenshot pesan error ke admin.'],
    admin: ['Cek baris error di pesan. Perbaiki di Scripts Lua lalu simpan.'],
  },
  uid_locked: {
    title: 'Token terkunci ke UID lain (loader token lama)',
    stage: 'publik',
    who: 'keduanya',
    cause: 'Loader lama berbasis token sudah terkunci ke UID pertama yang memakainya, lalu dijalankan di akun lain.',
    buyer: ['Jalankan di akun pertama, atau pakai Loader Publik (tanpa token).'],
    admin: ['Buka kunci token di Token Buyer, atau pindahkan buyer ke Loader Publik.'],
  },
  uid_not_allowed: {
    title: 'UID tidak diizinkan untuk token (loader token lama)',
    stage: 'publik',
    who: 'admin',
    cause: 'Token belum terkunci dan UID terlalu pendek (1–3 digit) untuk dikunci otomatis.',
    buyer: ['Hubungi admin.'],
    admin: ['Isi UID izin token di Token Buyer, atau pindahkan buyer ke Loader Publik.'],
  },
  script_missing: {
    title: 'File script hilang di server',
    stage: 'script',
    who: 'admin',
    cause: 'UID punya akses ke script yang file .lua-nya tidak ada di server.',
    buyer: ['Hubungi admin.'],
    admin: ['Upload ulang script di Scripts Lua, atau pulihkan dari backup.'],
  },
};

/* kode log server → kunci katalog */
const ALIASES = {
  client_init: 'transport',
  client_list: 'transport',
  client_verify: 'transport',
  client_run: 'runtime',
  client_unknown: 'transport',
  tampered_math_uid: 'malformed_payload',
  missing_payload_params: 'malformed_payload',
  payload_mismatch: 'malformed_payload',
  bad_request: 'malformed_payload',
  invalid_timestamp: 'payload_expired',
  invalid_secret: 'decryption_failed',
  encrypted_payload_required: 'decryption_failed',
  call: 'transport',
  empty: 'http',
  frame: 'http',
};

function lookup(code) {
  const key = CATALOG[code] ? code : ALIASES[code];
  if (!key) return null;
  return { code: key, ...CATALOG[key] };
}

/* kata yang biasa diketik buyer/admin di Discord → kode katalog */
const KEYWORDS = {
  timeout: 'transport',
  'request timeout': 'transport',
  'time out': 'transport',
  konek: 'transport',
  koneksi: 'transport',
  jaringan: 'transport',
  sinyal: 'transport',
  'gagal konek': 'transport',
  'belum terdaftar': 'not_found',
  'tidak terdaftar': 'not_found',
  'uid salah': 'not_found',
  ban: 'banned',
  blokir: 'banned',
  'tidak ada script': 'no_scripts',
  'script kosong': 'no_scripts',
  jam: 'payload_expired',
  waktu: 'payload_expired',
  expired: 'payload_expired',
  kedaluwarsa: 'payload_expired',
  'terlalu sering': 'stage_limited',
  limit: 'stage_limited',
  ip: 'stage_ip_blocked',
  tiket: 'stage_expired',
  sesi: 'stage_expired',
  darurat: 'emergency_expired',
  dekripsi: 'decryption_failed',
  secret: 'decryption_failed',
  crash: 'runtime',
  'script error': 'runtime',
  'file hilang': 'script_missing',
  502: 'http',
  503: 'http',
  403: 'http',
};

/**
 * Cari entri dari teks bebas: kode persis ("not_found"), alias ("client_verify"),
 * kata kunci ("timeout"), atau potongan judul. Mengembalikan daftar (maks 5).
 */
function search(query) {
  const q = String(query || '').trim().toLowerCase().replace(/^error:/, '').replace(/[`'"]/g, '');
  if (!q) return [];
  const exact = lookup(q) || lookup(q.replace(/[\s-]+/g, '_'));
  if (exact) return [exact];
  if (KEYWORDS[q]) return [lookup(KEYWORDS[q])];
  const out = new Map();
  const words = ` ${q.replace(/[^a-z0-9_]+/g, ' ')} `;
  for (const [kw, code] of Object.entries(KEYWORDS)) if (words.includes(` ${kw} `)) out.set(code, lookup(code));
  for (const [code, e] of Object.entries(CATALOG)) {
    if (code.includes(q) || e.title.toLowerCase().includes(q) || e.cause.toLowerCase().includes(q)) out.set(code, lookup(code));
  }
  return [...out.values()].slice(0, 5);
}

/**
 * Laporan device ("client_*") menyimpan detail "<status> <keterangan>".
 * Bedakan timeout (status 0) dari error yang dilaporkan loader (mis. "200 not_found").
 */
function classifyLog(entry) {
  const result = String((entry && entry.result) || '');
  if (result === 'ok') return null;
  if (result.startsWith('client_')) {
    const detail = String(entry.detail || '');
    const m = detail.match(/^(\d{1,3})\s*(.*)$/);
    const status = m ? Number(m[1]) : 0;
    const rest = m ? m[2] : detail;
    const code = (rest.match(/^([a-z_]+)$/) || [])[1];
    if (code && lookup(code)) return lookup(code);
    if (status === 0) return lookup('transport');
    if (status !== 200) return lookup('http');
    return lookup(result);
  }
  return lookup(result) || { code: result, title: result, stage: 'private', who: 'admin', cause: 'Kode belum terdokumentasi.', buyer: [], admin: [] };
}

const STAGE_LABEL = {
  device: 'Jaringan device',
  publik: 'Loader Publik',
  private: 'Loader Private',
  script: 'Ambil / jalankan script',
};

const WHO_LABEL = { buyer: 'Buyer', admin: 'Admin', keduanya: 'Buyer & admin' };

module.exports = { CATALOG, ALIASES, KEYWORDS, STAGE_LABEL, WHO_LABEL, lookup, search, classifyLog };
