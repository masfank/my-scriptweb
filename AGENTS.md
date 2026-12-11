# Panduan untuk AI / agen koding

Baca ini sebelum mengubah kode. Riwayat perubahan dan konteks terbaru ada di **`CHANGELOG.md`** —
baca rilis teratas dulu untuk tahu kondisi sistem sekarang.

## Proyek

Server lisensi UID untuk script Lua Growtopia (client **CGT** dan **Bothax**). Node ≥ 20,
Express + EJS, data di file JSON (`data/db.json`, satu proses). Bahasa UI & pesan: Indonesia.

## Aturan wajib

1. **Catat setiap perubahan di `CHANGELOG.md`** (rilis teratas, atau buat rilis baru). Ikuti format
   di kepala file. Isi "Perlu tindakan admin" kalau admin harus melakukan sesuatu, dan
   "Catatan teknis" untuk file/field/endpoint yang berubah. Halaman `/admin/changelog` membaca file
   ini langsung; `tests/changelog.test.js` memvalidasi formatnya.
2. **Waktu tampil selalu WIB** lewat `utils/time.js` (`formatWib`, `wibDate`, `timeAgo`). Simpan
   waktu sebagai ISO UTC (`toISOString()`), jangan pernah tampilkan `... UTC`.
3. **Kode error baru** wajib ditambahkan ke `utils/errorCatalog.js` (penyebab, langkah buyer, langkah
   admin). `tests/error-catalog.test.js` gagal kalau server mengirim kode yang tidak terdokumentasi.
4. **Loader lama harus tetap jalan** (secret global & token, `ENC:` hex). Loader bertahap memakai
   `EB6:` base64. Jangan ubah cipher di `utils/cryptoPayload.js` tanpa memperbarui semua loader.
5. **Akses mitra hanya lewat loader bertahap.** Loader mitra cadangan (`fallback`) hanya untuk UID tanpa script client itu, tidak untuk UID banned / Loader Darurat. **IP tidak boleh memblokir otomatis** — hanya dicatat (`noteIpOwner`) untuk admin. Akses = whitelist + `partners.resolveAccess`. UID banned di panel ini tetap ditolak untuk script mitra. Token GitHub mitra disimpan di `settings.partners[id].token` (diatur dari panel): jangan dirender ke view (pakai `partners.publicView`), jangan diekspor di backup, jangan pernah masuk ke loader.
6. **Role terikat per UID** (`whitelist[uid].roles`). Jangan kembalikan perilaku lama yang menempelkan
   script role ke semua UID buyer.
7. **Halaman admin baru wajib punya panduan**: tambah entri di `utils/pageGuides.js` dan `include('partials/page_guide', { guideKey })` di bawah `</header>`. Tulis bahasa awam untuk admin baru.
8. CSP ketat: **tidak ada inline style/script** di view. Pakai class di `public/css/admin.css`.
9. Banyak file memakai CRLF. Pertahankan line ending file yang diedit.
10. Jalankan `npm test` sebelum selesai. Test e2e Lua butuh `lua` 5.3/5.4 di PATH (otomatis di-skip
   kalau tidak ada).

## Peta cepat

| Area | File |
|---|---|
| Alur loader bertahap | `controllers/stageController.js`, `utils/stageSession.js`, `utils/stageLoader.js` |
| Verify & loader lama | `controllers/verifyController.js`, `loader.lua`, `utils/loaderTemplate.js`, `utils/bothaxLoader.js` |
| Kuota & role per UID | `utils/buyerQuota.js` |
| Bot Discord | `bot/discordBot.js` (buyer + routing), `bot/adminCommands.js` (command admin) |
| Diagnosa & Loader Darurat | `controllers/loaderPrivateController.js`, `views/loader_private.ejs` |
| Kode error & panduan | `utils/errorCatalog.js`, `views/partials/error_docs.ejs`, `/help` |
| Changelog di panel | `controllers/changelogController.js`, `views/changelog.ejs` |
| Mitra (UID dari GitHub/Pastebin) | `utils/partners.js`, `controllers/partnerController.js`, `views/partners.ejs` |
| Command `!error` | `bot/errorHelp.js` (isi dari `utils/errorCatalog.js`) |
| Sinkron role Discord otomatis | `bot/roleSync.js` (otomatis hanya UID dengan `roles` tercatat) |
| Panduan admin (teks per halaman) | `utils/pageGuides.js`, `views/partials/page_guide.ejs`, `/admin/panduan` |
| Data & validasi | `db/store.js` |
