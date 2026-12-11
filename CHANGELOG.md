# Changelog

Semua perubahan penting di proyek ini. Terbaru di atas. Tanggal dalam WIB.

File ini dibaca oleh **admin** (halaman **Perubahan** di panel, `/admin/changelog`) dan oleh
**AI/agen koding** (lihat `AGENTS.md`). Setiap perubahan perilaku, endpoint, format data, atau
command bot wajib dicatat di sini.

Format per rilis:

```
## [versi] — YYYY-MM-DD · Judul singkat
### Baru | Diubah | Diperbaiki | Keamanan | Perlu tindakan admin
- poin
### Catatan teknis
- file, field data, endpoint — untuk AI/developer
```

Kategori **Perlu tindakan admin** ditampilkan menonjol di panel. Isi hanya kalau admin
memang harus melakukan sesuatu setelah update.

---

## [3.6.1] — 2026-12-11 · Alur Loader Bertahap dipermudah

### Diubah
- **Alur Loader Bertahap dipermudah (Loader Publik terobfuskasi → Loader Private detek UID → Get Script):**
  - **Loader Publik** (`utils/stageLoader.js`) kini terobfuskasi XOR (`_K` / `_D`) tanpa perlu `GetLocal()`, `os.time()`, atau enkripsi `dk()`/`EB6:` di sisi publik; cukup memanggil `GET /api/stage` dengan `X-Stage-Key` untuk mengambil Loader Private (tetap kompatibel dengan API CGT & Bothax).
  - **Loader Private** mendeteksi UID + nama karakter (`GetLocal()`), mengecek whitelist/role UID lewat `GET /api/stage/scripts` (menampilkan menu `Pilih Script` bila 2+ script, atau dialog error bila UID belum terdaftar/banned), lalu mengambil script lewat `GET /api/stage/script`.
  - Jalur lama `?d=...` di `/api/stage` dan `/api/verify` tetap dipertahankan agar loader lama tidak langsung putus.

### Diperbaiki
- **`malformed_payload` di HP/emulator 32-bit (VMOS / VPhoneGaga / Android):** rumus `dk()` memakai aritmetika modular 32-bit (`_am`/`_mm`, semua nilai ≤ `2147483647`) dan `math.floor(os.time())`, serta `cryptoPayload.verifyAndUnpackPayload` menerima kecocokan numerik `t`.
- **Batas Loader Bertahap dilonggarkan:** masa berlaku tiket Loader Private 3 → 10 menit, batas jalan per UID 12 → 40 per 10 menit (`utils/stageSession.js`), dan rate limit `/api/stage` 15 → 60 per menit (`middleware/rateLimit.js`).

### Catatan teknis
- `routes/public.js`: tambah `GET /api/stage/scripts` dan `GET /api/stage/script` serta header CORS `X-Stage-Key`, `X-Emergency-Id`.
- `controllers/stageController.js`: `stage` (jalur sederhana `X-Stage-Key` + kompatibilitas `?d=`), `stageScripts`, `stageScript` (dengan `webConfig.injectWebConfig` & `prependLicenseNotice`).
- `utils/stageLoader.js`: `renderPublicLoader` (XOR obfuscated, tanpa `dk()`/`GetLocal()`), `renderPrivateLoader` (detek UID → `/api/stage/scripts` → `pick()` → `/api/stage/script`), tambah `script_missing` di `STAGE_ERRORS`.

---

## [3.6.0] — 2026-12-10 · Jam device tidak dicek (VMOS / VPhoneGaga), reset password admin

### Diubah
- **Halaman Bot Discord (`/admin/bot`) dirapikan dengan navigasi Tabs** (`Role → Script`, `Slot UID Buyer`, `Sinkron Role`, `Pengaturan Bot`) dengan sinkronisasi hash URL agar tidak menumpuk ke bawah.
- **Editor Role → Script untuk 1 role = 2+ script:** tombol **Ubah** pada tiap kartu role (otomatis mengisi Role ID, label, kuota, dan script yang sudah terpilih), auto-load mapping saat memilih role dari dropdown, highlight script terpilih, penghitung jumlah script, serta tombol **Pilih semua / Kosongkan** per grup client (CGT & Bothax).
- **Error "jam device tidak sinkron" (`payload_expired`) tidak muncul lagi secara default.** Buyer yang menjalankan script di emulator seperti VMOS / VPhoneGaga (jamnya sering meleset) tetap bisa jalan. Berlaku untuk Loader Publik dan loader lama.
- Kalau mau dinyalakan lagi: **Keamanan Loader → Cek jam device**, pilih toleransi 2 menit – 1 jam.
- Halaman bantuan buyer (`/help`) tidak lagi menampilkan bagian **Alur loader** (Publik → Private → Script). Panduan Error versi admin tetap menampilkannya.

### Baru
- **Loader Publik versi Compact (`mini`)** di Generator Loader (CGT & Bothax): kode diringkas jadi 1 baris di bawah komentar header, namun seluruh info error (`REASONS`, `why()`, `/help#...`, panduan jaringan, dan `/api/report`) tetap dipertahankan.
- **Reset password admin dari terminal:** `npm run reset-password -- <username>` (password diketik tersembunyi, hanya `password_hash` yang berubah). Tanpa argumen menampilkan daftar akun.

### Keamanan
- Anti-replay tetap aktif: URL request yang dikirim ulang persis sama tetap ditolak (`replay_detected`). Ingatan anti-replay diperpanjang dari 3 menit ke 24 jam (maks 200.000 entri) karena jam device tidak lagi dibatasi.

### Catatan teknis
- `utils/stageLoader.js`: `renderPublicLoader({ ..., mode })` mendukung `mode: 'mini'` (compact); `controllers/loaderGenController.js` meneruskan `req.query.mode`; `public/js/admin.js` membuka pilihan `Full Loader` & `Compact Loader (Pendek)` saat `auth === 'stage'`.
- `cryptoPayload.verifyAndUnpackPayload({ ..., maxSkewSec })`: 0 = tidak dicek (default). `cryptoPayload.maxSkewFrom(settings)` membaca `settings.clock_skew_sec` (integer ≥ 0). Endpoint `POST /admin/secret/clock`.
- File baru: `db/reset-password.js` (script npm `reset-password`), `tests/reset-password.test.js`, `tests/clock-skew.test.js`.

---

## [3.5.0] — 2026-12-10 · Sinkron role Discord otomatis

### Perlu tindakan admin
- Discord Developer Portal → aplikasi bot → **Bot** → nyalakan **Server Members Intent**, lalu restart server. Tanpa ini bot tetap jalan, tapi sinkron otomatis mati (panel Bot Discord menampilkan statusnya) dan admin harus memakai `!sync`.
- Setelah aktif, klik **Bot Discord → Sinkron sekarang** sekali (centang "Termasuk UID lama") untuk membersihkan buyer yang role-nya sudah hilang sebelum update ini.

### Baru
- **Sinkron role otomatis:** role buyer dicabut di Discord → akses script role itu langsung dicabut dari UID-nya. Buyer keluar / di-kick dari server → semua akses role dicabut. Script dari role lain dan script default bot tetap.
- Pemeriksaan semua buyer saat bot online dan tiap 6 jam, untuk menangkap perubahan saat bot mati.
- Panel Bot Discord: status sinkron (aktif / intent mati / dimatikan), pemeriksaan terakhir, tombol **Sinkron sekarang**, dan **riwayat pencabutan** (siapa, role, UID, script).
- Saklar **Sinkron role otomatis** di Pengaturan bot (default menyala).

### Diubah
- `!sync` jadi cadangan: `!sync @buyer` untuk satu buyer (juga bisa untuk buyer yang sudah keluar server), `!sync` tanpa @ untuk semua buyer.

### Keamanan
- Otomatis hanya menyentuh UID yang role-nya tercatat (didaftarkan lewat `!add`/`!forceadd`/`!bind`). UID lama/manual hanya dibersihkan lewat `!sync` atau centang "Termasuk UID lama".
- Pemeriksaan berkala dibatalkan (dan dicatat) kalau akan mencabut lebih dari separuh buyer sekaligus — tanda Discord sedang bermasalah.

### Catatan teknis
- File baru: `bot/roleSync.js` (`guildMemberUpdate`, `guildMemberRemove`, `sweep`), `tests/role-sync.test.js`. Intent baru `GuildMembers`; kalau Discord menolak (4014 disallowed intents) bot login ulang tanpa intent itu.
- Field data: `settings.bot_config.auto_sync` (default true), `settings.role_sync = { last_sweep, events[≤40] }`. Endpoint `POST /admin/bot/sync`.
- `buyerQuota.revokeRolesForOwner({ discordId, roleIds, keepScripts, explicitOnly })`; `detachFromOwner` mengembalikan `uidList`.

---

## [3.4.0] — 2026-12-10 · Panel mudah dipahami admin baru, `!myuid` menampilkan role mitra

### Baru
- **Panduan Admin** (`/admin/panduan`, menu baru): cara kerja panel dalam 4 langkah, "Saya mau…" (buyer baru, loader error, timeout, ganti akun, tambah slot, jual script baru, mitra, buyer curang), arti tiap menu, dan command Discord yang sering dipakai.
- **Kotak "Cara pakai halaman ini"** di atas Whitelist, Bot Discord, Mitra, Loader Private, Scripts, Log, Keamanan Loader, Token, Config: apa fungsi halaman, langkah tugas umum, dan arti istilah. Bisa ditutup; browser mengingatnya per halaman.

### Diubah
- **Halaman Bot Discord disusun ulang** jadi 3 langkah bernomor: (1) **Role → Script** berupa kartu per role (nama role Discord, script + client, slot UID, jumlah UID terdaftar; script hilang ditandai ⚠), form tambah dilipat dan script dikelompokkan CGT/Bothax; (2) **Slot UID per buyer** per buyer (nama, role yang dipakai, "x dipakai dari [n]"), role yang belum dipakai dilipat; (3) **Pengaturan bot** (prefix, role admin, script default) dilipat karena jarang diubah, dengan penjelasan bahasa awam.
- Halaman Mitra: kotak "Cek UID" hanya muncul kalau ada mitra yang memakai daftar UID.

### Diperbaiki
- **`!myuid` tidak menampilkan role mitra** (mis. "PNB BOTHEX" → loader mitra) kalau UID-nya didaftarkan lewat panel atau role Discord buyer tidak terbaca dari cache. Sekarang `!myuid` mengambil role Discord terbaru, menampilkan semua role yang terikat ke UID buyer (ditandai ⚠ kalau role Discord-nya sudah tidak dimiliki), menandai role/script mitra, dan menampilkan script tiap UID.

### Catatan teknis
- File baru: `utils/pageGuides.js` (teks panduan per halaman + TASKS), `views/partials/page_guide.ejs`, `views/guide.ejs`, `controllers/guideController.js` (`locals` mengisi `res.locals.guides`), `tests/page-guides.test.js`.
- `buyerQuota.getBuyerInfo(discordId, held, { includeBound })`: role terikat ikut dihitung; kuota punya `partner`, UID punya `partnerScripts`. `getBuyerQuotaOverview` menambah `defaultMax`.
- `botController.showPage` mengirim `scriptInfo` (client/partner/missing), `roleUidCount`, `roleNames`. CSS v3.4: `.page-guide`, `.step-head`, `.role-card`, `.buyer-quota*`, `.settings-box`, `.flow-steps`, `.task`, `.guide-card`.

---

## [3.3.0] — 2026-12-10 · Loader mitra (cadangan & role Discord), IP tidak memblokir

### Perlu tindakan admin
- Buka **Mitra → Ubah pengaturan**, tempel isi loader mitra (Bothax) dan centang **Cadangan** kalau UID yang tidak terdaftar di panel ini harus langsung menjalankan loader mitra.
- Kalau buyer mitra mau dideteksi lewat role Discord: di **Bot Discord**, mapping role buyer mitra → script loader mitra (mis. `zuante-loader`). Buyer mitra lalu `!add <uid> <role>`.

### Baru
- **Loader mitra:** loader asli milik mitra disimpan di panel (tempel di form Mitra) sebagai script biasa dan dikirim apa adanya ke buyer mitra.
- **Cadangan:** UID yang tidak terdaftar di panel ini (atau tidak punya script untuk client itu) langsung menjalankan loader mitra, bukan pesan "UID belum terdaftar". Hanya untuk client mitra (Bothax); CGT tidak terpengaruh. UID banned tetap ditolak.
- **Deteksi role Discord untuk mitra:** cukup mapping role → script loader mitra di Bot Discord; kuota UID per role berlaku seperti role biasa. Halaman Mitra menampilkan role yang memberi loader dan jumlah UID-nya.
- Peringatan otomatis kalau loader mitra berisi token GitHub teks biasa atau diacak dengan XOR sederhana.
- **Pantauan IP** di Loader Private: IP yang dipakai beberapa pemilik berbeda dalam 30 menit beserta UID-nya, untuk dinilai admin.

### Diubah
- **IP tidak lagi memblokir loader otomatis** (sebelumnya 1 IP maks 2 pemilik / 30 menit → `stage_ip_blocked`). Buyer satu WiFi/warnet/CGNAT tidak lagi kena. Keputusan ban diserahkan ke admin.
- Daftar UID GitHub/Pastebin di Mitra sekarang opsional.
- Log menampilkan label **Loader Mitra**; `!diag` menyebut kalau UID diarahkan ke loader mitra.

### Catatan teknis
- `settings.partners[id]`: field baru `fallback` (bool), `loader_script` (nama script); `uid_url` boleh kosong. `partners.fallbackLoader(data, client)`, `partners.loaderWarnings(src)`.
- `/api/stage`: kalau UID tidak punya script untuk client tsb (dan bukan Loader Darurat) → kirim `EB6:` berisi loader mitra; log `via: 'partner'`. Batas 12/10 menit per UID tetap berlaku.
- `stageSession.hitIpOwner` → `noteIpOwner` (tidak menolak). `snapshot().ipBlocks` → `ipWatch` (`{ ip, owners[{owner, uids, at}], uids }`). Kode `stage_ip_blocked` tetap di katalog untuk log lama.

---

## [3.2.0] — 2026-12-10 · Mitra (UID dari GitHub/Pastebin) & `!error` di bot

### Perlu tindakan admin
- Kalau memakai loader mitra yang menyimpan token GitHub di dalam loader: **cabut token itu di GitHub** dan buat token baru *read-only* khusus satu repo. Isi token baru di **Mitra → Ubah pengaturan → Token GitHub**, jangan di loader.
- Tambahkan mitra di **Mitra → + Tambah Mitra**, lalu upload/tarik script mitra sampai tanda ⚠ "belum ada file" hilang.
- Bagikan **Loader Publik** yang sama ke buyer mitra.

### Baru
- **Mitra** (`/admin/partners`, khusus Admin): gabungkan penjual lain yang daftar UID-nya ada di GitHub raw / Pastebin / gist. Server menyinkron daftar tiap beberapa menit; buyer mitra memakai Loader Publik yang sama dan langsung dapat script mitra. UID yang terdaftar di dua tempat mendapat gabungan script.
- Format daftar UID fleksibel: teks per baris (nama & tanggal kedaluwarsa opsional), JSON array/object, atau tabel Lua. UID kedaluwarsa/banned dilewati.
- Script mitra bisa ditarik dari repo GitHub private. **Token GitHub diatur dari panel** (kolom password, setelah disimpan hanya tampil `••••1234`, bisa diganti/dihapus). Token tidak pernah dikirim ke buyer, hanya dipakai ke host GitHub, dan tidak ikut file backup.
- **Command bot `!error`** (buyer & admin): `!error` menampilkan semua jenis error per tahap; `!error <kode/kata>` memberi penyebab + solusi (mis. `!error timeout`, `!error jam`, `!error ERROR:banned`). Admin juga melihat langkah admin & alternatif sementara.

### Diubah
- `!diag` dan `!uid` menampilkan status mitra UID; `!diag` menyarankan `!error <kode>` untuk error terakhir.
- Diagnosa di Loader Private menampilkan langkah "Terdaftar di mitra".
- Halaman Scripts Lua menandai script milik mitra.
- Backup universal ikut menyimpan konfigurasi mitra.

### Keamanan
- Kalau sinkron gagal (server mitra down, link mengembalikan HTML, format tidak dikenali), daftar UID terakhir yang valid tetap dipakai — buyer mitra tidak mendadak terkunci, dan isi file rusak tidak mengosongkan akses.
- UID yang dibanned di panel ini tidak bisa memuat script mitra. Akses mitra hanya lewat loader bertahap (tiket), tidak lewat loader secret lama.

### Catatan teknis
- File baru: `utils/partners.js` (parse, sync, scheduler, `resolveAccess`), `controllers/partnerController.js`, `views/partners.ejs`, `views/partials/partner_form.ejs`, `bot/errorHelp.js`, `tests/partners.test.js`.
- Field data baru: `settings.partners[id] = { name, enabled, client, uid_url, scripts: [{name, path?}], repo, branch, interval_min, uids: { uid: { name?, expires? } }, synced_at, sync_ok_at, sync_error, sync_stats, scripts_synced_at, scripts_error }`; `scripts[name].partner`.
- Token mitra: `settings.partners[id].token` (+ `token_updated_at`), dibuang dari render (`partners.publicView`) dan export backup; import mempertahankan token yang sudah ada. Env `PARTNER_<ID>_TOKEN` hanya cadangan. Scheduler sinkron dimulai di `server.js` setelah `listen`.
- `/api/stage` dan `/api/verify` (hanya dengan `X-Stage-Ticket`) memakai `partners.resolveAccess`; `authenticateAndCheckUid` sekarang mengembalikan `scripts` & `partners`, `entry` bisa `null` untuk UID khusus mitra. Log verify mitra: `detail = "mitra: <id>"`.
- `utils/errorCatalog.js`: `KEYWORDS` + `search(teks)` (dipakai `!error`).

---

## [3.1.0] — 2026-12-10 · Penyegaran UI/UX

### Baru
- Dashboard: kotak **Perlu perhatian** — UID yang memegang script tanpa file, UID yang gagal 24 jam, Loader Darurat aktif, dan pengingat migrasi loader lama. Klik langsung ke halaman perbaikannya.
- Tabel whitelist menampilkan **role per UID**, nama char, "x hari lalu", dan menandai script yang file-nya hilang (⚠ merah). Tombol **Diagnosa** di setiap baris (kuning kalau ada masalah).
- Edit UID: ringkasan (dipakai, terakhir, nama char, role), peringatan file hilang, dan pilihan script dikelompokkan **CGT / Bothax**.
- Login: tautan untuk buyer ke portal settingan dan halaman bantuan.

### Diubah
- Warna aksen hijau konsisten: tombol utama, menu aktif, fokus input, checkbox, tab script portal buyer.
- Header dashboard lebih ringkas: Export/Import/Webhook/Token dipindah ke menu **Lainnya**.
- Kartu metrik lebih besar dan mudah dibaca; tombol lebih besar di layar sentuh; modal & menu dengan animasi halus (dimatikan kalau sistem minta gerak dikurangi).
- Form Tambah UID hanya menawarkan script yang file-nya ada di server.

### Diperbaiki
- Portal buyer (HP): tombol **Simpan Settingan** tidak lagi menutupi field paling bawah.

### Catatan teknis
- Lapisan CSS `v3.1` di akhir `public/css/admin.css` (token `--brand*`, `--info*`, `.attention`, `.menu`, `.role-tag`, `.btn-warn`). Menu dropdown memakai `<details class="menu">` + penutup di `public/js/admin.js`.
- `whitelistController.dashboard` menghitung `attention`, `missing`, `roles`, `last_check_ago` per baris; `editForm` mengirim `scriptGroups`, `roles`, `missingCount`.

---

## [3.0.0] — 2026-12-10 · Loader bertahap, kuota per role, Loader Private

### Perlu tindakan admin
- Buat **Loader Publik** (Keamanan Loader → Buat Loader Publik) dan bagikan ke buyer. Loader lama tetap jalan sampai kamu mengaktifkan "Wajib bertahap".
- Cek UID yang memegang script yang file-nya tidak ada: buka **Loader Private → Diagnosa UID**. Di data saat update: UID `976115` (`PTHT`, `SBAIO-CGT`) dan UID `6` (`SB`).
- Setelah semua buyer pindah ke Loader Publik, centang **Wajib bertahap** supaya loader secret lama ditolak.
- Bot: beritahu buyer yang punya lebih dari satu role bahwa setiap role sekarang memakai UID sendiri (`!add <uid> <role>`).

### Baru
- **Loader bertahap (Publik → Private → Script).** Loader Publik tidak berisi secret. Server membuat Loader Private sekali pakai per UID (tiket 3 menit, 1 UID, 1 script, maks 2x ambil). Membongkar Loader Publik tidak memberi akses ke semua script.
- **Pesan error di game.** Kalau ditolak (UID belum terdaftar, banned, tidak punya script, dibatasi), Loader Private menampilkan dialog berisi alasan + link panduan, lalu melapor ke panel.
- **Halaman Loader Private** (`/admin/loader-private`): diagnosa per UID dengan pemeriksaan tiap tahap, tombol perbaikan (Unban, Reset batas UID & IP, Ikat role, Daftarkan UID), riwayat UID, dan error 24 jam terakhir dikelompokkan per jenis.
- **Loader Darurat:** loader sementara khusus satu UID (6–72 jam, timeout 60 detik, tanpa batas UID/IP, bisa memakai base URL alternatif). Bisa dicabut.
- **Panduan error:** `/help` (publik, untuk buyer) dan `/admin/loader-private/docs` (versi admin dengan langkah perbaikan).
- **Halaman Perubahan** (`/admin/changelog`) — halaman ini.
- **Command bot buyer:** `!unreg <uid>`; `!help` sekarang bisa dipakai buyer.
- **Command bot admin:** `!uid`, `!buyer`, `!diag`, `!logs`, `!recent`, `!failed`, `!find`, `!stats`, `!roles`, `!scripts`, `!forceadd`, `!bind`, `!unbind`, `!moveuid`, `!transfer`, `!ban`, `!unban`, `!banbuyer`, `!unbanbuyer`, `!note`, `!sync`.
- **Jam WIB live** di sidebar panel.

### Diubah
- Semua waktu di panel, log, dan embed bot memakai **WIB (Asia/Jakarta)**. File log harian dipisah per tanggal WIB.
- Halaman Log: jam + tanggal + "x menit lalu", nama char di bawah UID, label kredensial baru (Loader Bertahap / Secret Lama).
- Generator Loader: mode default **Loader Bertahap**; pilihan format/obfuscation hanya muncul untuk loader lama.
- Menu "Legacy Secret" menjadi **Keamanan Loader** (pengaturan loader bertahap, rotasi kunci, secret lama).
- Timeout default loader lama naik dari 10 ke **30 detik**; loader baru otomatis mencoba ulang 1x saat timeout.
- Balasan `/api/verify` dan `/api/stage` dikompres gzip bila client mendukung.

### Diperbaiki
- **Bot: beli 2 role, 1 UID langsung dapat script dua-duanya.** Role kini terikat per UID; `!addrole` tidak lagi menempelkan script ke semua UID buyer.
- Style inline di halaman Scripts yang diblokir CSP.

### Keamanan
- Loader Publik tidak lagi membawa `app_secret`. Penyalahgunaan dibatasi per UID (12 / 10 menit) dan per IP (2 pemilik berbeda / 30 menit).
- Kunci Loader Publik bisa dirotasi dari panel kalau bocor.

### Catatan teknis
- Endpoint baru: `GET /api/stage`, `GET /help`. Header baru: `X-Stage-Ticket`, `X-Emergency-Id`. Format balasan baru `EB6:` (base64) untuk loader bertahap; `ENC:` (hex) tetap untuk loader lama.
- Field data baru: `whitelist[uid].roles` (role terikat), `settings.stage_key`, `settings.stage_disabled`, `settings.stage_only`, `settings.emergency_loaders`. Entri lama tanpa `roles` dihitung dari script-nya.
- File baru: `utils/stageSession.js` (tiket & batas, di memori), `utils/stageLoader.js` (generator Loader Publik/Private/error), `utils/errorCatalog.js` (semua kode error), `utils/time.js` (WIB), `controllers/stageController.js`, `controllers/loaderPrivateController.js`, `controllers/changelogController.js`, `bot/adminCommands.js`, `middleware/gzipText.js`.
- `utils/buyerQuota.js`: `entryRoleIds`, `bindRoleToUid`, `unbindRoleFromUid`; `addBuyerUid` punya opsi `force`.
- Test baru: `buyer-quota`, `stage-loader` (termasuk e2e Lua 5.4), `bot-admin`, `error-catalog`, `changelog`.

---

## [2.4.0] — 2026-12-01 · Multi-client CGT & Bothax

### Baru
- Dukungan Bothax: loader khusus, mode obfuscation `obf_load` dan `obf_vm`, filter script per client.
- Rename script saat edit, referensi di whitelist/token/config ikut berubah.
- Backup tim admin.

## [2.3.0] — 2026-11-30 · Portal buyer

### Baru
- Portal `/buyer` untuk mengatur settingan script dari HP.

## [2.2.0] — 2026-11-29 · Save & Load Config

### Baru
- Config per UID per script: disimpan dari script, otomatis dimuat saat verify.
- Loader mode compact (mini) dan obfuscated pendek.
- Backup universal ikut menyimpan config buyer.

## [2.1.0] — 2026-11-24 · Diagnostik loader

### Baru
- Loader melaporkan kegagalan di device ke panel (`/api/report`).
- Filter "Gagal di Client" di halaman Log.
- Jendela plaintext sementara untuk loader lama, diatur dari panel.
- Generator memakai `loader.lua` asli dari repo.

### Diperbaiki
- Kunci payload diturunkan dari token mentah.
- URL aset memakai hash isi, panel tidak lagi memakai `admin.js` lama dari cache.
- CORS di endpoint publik.

## [2.0.0] — 2026-11-23 · Payload terenkripsi

### Keamanan
- Request verify memakai payload terenkripsi dinamis + anti-replay.

## [1.2.0] — 2026-11-21 · Kuota per role

### Diperbaiki
- Kuota UID dihitung per role; script role yang sudah tidak dipegang dicabut.

## [1.1.0] — 2026-11-15 · Bot Discord

### Baru
- Bot Discord terintegrasi: mapping role → script, `!add`, `!myuid`, `!setmax`, `!del`.
- Akun Leader, edit UID token, backup universal, halaman `/setup`.

### Diperbaiki
- Deteksi IP asli di belakang Cloudflare/Railway.

## [1.0.0] — 2026-11-14 · Rilis awal

### Baru
- Panel lisensi UID: whitelist, script Lua, token buyer, export/import JSON.
