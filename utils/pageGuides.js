'use strict';

/**
 * utils/pageGuides.js — teks panduan untuk admin baru.
 *
 * Dipakai oleh:
 *   - views/partials/page_guide.ejs  (kotak "Cara pakai halaman ini" di atas tiap halaman)
 *   - views/guide.ejs                (/admin/panduan: tugas umum + istilah)
 *
 * Tulis dengan bahasa sehari-hari. Setiap langkah = satu tindakan yang bisa diklik.
 */

const PAGES = {
  dashboard: {
    title: 'Whitelist UID',
    what: 'Daftar akun Growtopia (UID) yang boleh menjalankan script. Biasanya terisi sendiri saat buyer mengetik !add di Discord.',
    steps: [
      'Lihat kotak <strong>Perlu perhatian</strong> dulu — isinya hal yang harus dibereskan hari ini.',
      'Cari buyer: ketik UID, nama char, catatan, atau nama role di kolom filter.',
      'Buyer mengeluh error? Klik <strong>Diagnosa</strong> di baris UID-nya.',
      'Buyer kena tipu / share akun? Klik <strong>Ban</strong>. Bisa dibuka lagi kapan saja.',
    ],
    terms: [
      ['Role', 'Role Discord yang membuat UID ini dapat script. Tiap role punya kuota UID sendiri.'],
      ['⚠ merah', 'Script yang file .lua-nya tidak ada di server — buyer pasti gagal untuk script itu.'],
      ['Hits', 'Berapa kali UID ini berhasil memuat script.'],
    ],
  },
  bot: {
    title: 'Bot Discord',
    what: 'Menentukan role Discord mana memberi script apa, dan berapa UID yang boleh didaftarkan tiap buyer.',
    steps: [
      'Jual script baru → di bagian <strong>1. Role → Script</strong> klik <strong>+ Tambah / ubah role</strong>, pilih role Discord, centang script, simpan.',
      'Buyer minta tambah slot UID → di bagian <strong>2. Slot UID per buyer</strong> ubah angkanya lalu Simpan (buyer baru: <strong>+ Tambah slot untuk buyer lain</strong>).',
      'Buyer cukup mengetik <code>!add &lt;uid&gt; &lt;role&gt;</code> di Discord. Tidak perlu input manual di panel.',
      'Role buyer dicabut / buyer keluar server → akses otomatis dicabut (lihat <strong>Sinkron role otomatis</strong>). Tombol <strong>Sinkron sekarang</strong> atau <code>!sync</code> untuk cadangan.',
    ],
    terms: [
      ['Mapping', 'Pasangan role Discord → script. Contoh: role "PNB" memberi script PNBV1-CGT.'],
      ['Kuota / Slot', 'Jumlah UID yang boleh didaftarkan satu buyer untuk satu role. Default dari mapping, bisa ditambah per buyer.'],
      ['Umum', 'UID yang tidak terikat role mana pun (didaftarkan manual atau dari versi lama).'],
      ['Sinkron', 'Mencocokkan UID dengan role Discord buyer saat ini; script dari role yang sudah hilang dicabut.'],
    ],
  },
  partners: {
    title: 'Mitra',
    what: 'Penjual lain yang punya loader sendiri. Buyer mereka tetap memakai Loader Publik kita.',
    steps: [
      'Tempel isi loader mitra di <strong>Ubah pengaturan</strong>.',
      'Mau buyer mitra terdeteksi dari role Discord? Buka <a href="/admin/bot">Bot Discord</a>, mapping role mitra ke script loader mitra.',
      'Centang <strong>Cadangan</strong> kalau UID yang tidak terdaftar di panel ini harus langsung menjalankan loader mitra.',
    ],
    terms: [
      ['Loader mitra', 'Loader asli milik mitra. Dikirim apa adanya; error di dalamnya urusan mitra.'],
      ['Cadangan', 'UID tak dikenal di client mitra (Bothax) langsung dikirimi loader mitra, bukan pesan "UID belum terdaftar".'],
      ['Daftar UID', 'Opsional. File UID mitra di GitHub/Pastebin yang dibaca otomatis tiap beberapa menit.'],
    ],
  },
  'loader-private': {
    title: 'Loader Private',
    what: 'Tempat mencari tahu kenapa loader buyer gagal, lalu memperbaikinya.',
    steps: [
      'Ketik UID buyer di <strong>Diagnosa UID</strong> → lihat langkah yang merah.',
      'Klik tombol perbaikan di kotak masalah (Unban, Reset batas, Ikat role, Daftarkan).',
      'Buyer terus <em>timeout</em> padahal server normal? Buat <strong>Loader Darurat</strong> untuk UID itu.',
      'Kirim buyer ke <code>!error &lt;kode&gt;</code> di Discord atau halaman <a href="/help" target="_blank" rel="noopener">/help</a> untuk langkah dari sisi buyer.',
    ],
    terms: [
      ['Loader Publik', 'Loader yang dibagikan ke buyer. Tidak berisi kunci rahasia.'],
      ['Loader Private', 'Dibuat server khusus satu UID setiap kali loader dijalankan; berlaku 3 menit.'],
      ['Loader Darurat', 'Loader sementara khusus satu UID: timeout lebih lama, bisa pakai alamat server cadangan.'],
      ['Pantauan IP', 'IP yang dipakai beberapa pemilik berbeda. Tidak diblokir otomatis — kamu yang menilai.'],
    ],
  },
  scripts: {
    title: 'Scripts Lua',
    what: 'File script yang dikirim ke buyer. Hanya Admin yang bisa melihat dan mengubah isinya.',
    steps: [
      'Update script: klik nama script → tempel versi baru → simpan. Buyer langsung dapat versi baru di run berikutnya.',
      'Pastikan client benar (CGT / Bothax) — salah client = buyer dapat pesan "tidak punya script".',
      'Jangan hapus script yang masih dipakai UID (lihat kolom jumlah UID).',
    ],
    terms: [['Mitra', 'Script milik mitra. Sebaiknya diubah lewat halaman Mitra.']],
  },
  logs: {
    title: 'Log Aktivitas',
    what: 'Semua percobaan loader, terbaru di atas, dalam jam WIB.',
    steps: [
      'Filter UID buyer untuk melihat riwayatnya.',
      'Baris merah = gagal. Kode di kolom hasil bisa dicari di <a href="/admin/loader-private/docs">Panduan Error</a> atau <code>!error &lt;kode&gt;</code>.',
    ],
    terms: [
      ['Loader Bertahap', 'Loader Publik → Private (cara baru).'],
      ['Loader Mitra', 'UID diarahkan ke loader mitra (cadangan).'],
      ['Gagal di device', 'Laporan dari HP/PC buyer: request tidak sampai, biasanya masalah jaringan buyer.'],
    ],
  },
  secret: {
    title: 'Keamanan Loader',
    what: 'Pengaturan loader bertahap dan kunci. Jarang perlu diubah.',
    steps: [
      'Bagikan Loader Publik dari tombol <strong>Buat Loader Publik</strong>.',
      'Rotasi kunci hanya kalau Loader Publik bocor dan disalahgunakan — semua buyer harus pakai loader baru setelahnya.',
    ],
    terms: [
      ['Wajib bertahap', 'Loader lama (secret) ditolak. Nyalakan setelah semua buyer pindah.'],
      ['Cek jam device', 'Tolak request kalau jam HP/emulator buyer meleset. Default mati supaya VMOS / VPhoneGaga tetap jalan.'],
    ],
  },
  tokens: {
    title: 'Token Buyer',
    what: 'Cara lama memberi akses per buyer. Untuk buyer baru, pakai Loader Publik + role Discord.',
    steps: ['Token hanya ditampilkan sekali saat dibuat — salin dan kirim ke buyer.'],
    terms: [],
  },
  configs: {
    title: 'Config Buyer',
    what: 'Settingan yang disimpan buyer dari dalam script (Save Config). Dimuat otomatis saat script dijalankan.',
    steps: ['Buyer bilang settingan hilang? Cari UID-nya di sini.'],
    terms: [],
  },
};

/* Halaman /admin/panduan: "Saya mau…" → langkah. */
const TASKS = [
  {
    q: 'Buyer baru beli script',
    a: [
      'Beri buyer role Discord yang sesuai.',
      'Buyer mengetik <code>!add &lt;uid&gt; &lt;role&gt;</code> di Discord.',
      'Bagikan Loader Publik (CGT atau Bothax) dari <a href="/admin/secret">Keamanan Loader</a>.',
    ],
  },
  {
    q: 'Buyer bilang loader error / tidak jalan',
    a: [
      'Minta UID dan kode error yang tampil di game (setelah "Kode:").',
      'Buka <a href="/admin/loader-private">Loader Private</a> → Diagnosa UID → ikuti langkah yang merah.',
      'Atau di Discord: <code>!diag &lt;uid&gt;</code> lalu <code>!error &lt;kode&gt;</code>.',
    ],
  },
  {
    q: 'Buyer terus "request timeout"',
    a: [
      'Diagnosa UID. Kalau "belum ada request", masalahnya jaringan buyer (DNS/VPN/ISP).',
      'Suruh buyer ganti WiFi ↔ data, matikan VPN/DNS khusus.',
      'Masih gagal: buat <strong>Loader Darurat</strong> di Loader Private.',
    ],
  },
  {
    q: 'Buyer mau ganti akun (UID baru)',
    a: ['Di Discord: <code>!moveuid &lt;uid lama&gt; &lt;uid baru&gt;</code> — role dan config ikut pindah.'],
  },
  {
    q: 'Buyer minta tambah slot UID',
    a: ['<a href="/admin/bot#slot">Bot Discord → Tambah Slot Buyer</a>, atau <code>!setmax @buyer &lt;role&gt; &lt;jumlah&gt;</code>.'],
  },
  {
    q: 'Jual script baru',
    a: [
      'Upload di <a href="/admin/scripts">Scripts Lua</a> (pilih client CGT/Bothax).',
      'Buat role Discord, lalu mapping di <a href="/admin/bot">Bot Discord</a> → Role → Script.',
    ],
  },
  {
    q: 'Gabung dengan penjual lain (mitra)',
    a: [
      'Buka <a href="/admin/partners">Mitra</a> → Tambah Mitra, tempel loader mitra.',
      'Mapping role buyer mitra ke script loader mitra di Bot Discord, dan/atau nyalakan Cadangan.',
    ],
  },
  {
    q: 'Buyer curang / share akun',
    a: [
      'Cek <a href="/admin/loader-private">Loader Private → Pantauan IP</a> dan riwayat UID.',
      'Ban satu UID: tombol Ban di Whitelist atau <code>!ban &lt;uid&gt;</code>. Semua UID buyer: <code>!banbuyer @buyer</code>.',
    ],
  },
];

function get(key) {
  return PAGES[key] || null;
}

module.exports = { PAGES, TASKS, get };
