# Dokumentasi Config Buyer

Kontrak Save & Load Config versi server. Ikuti bagian ini saat mem-patch script Lua baru.

> Salinan Markdown dari halaman `/admin/configs/docs` (`views/config_docs.ejs`).

## Ringkasan

Satu slot config per **UID** per **script**, disimpan di server (`data/db.json`). Tidak ada penyimpanan lokal: CGT tidak menyediakan `io`/`dofile`, jadi server adalah satu-satunya persistensi.

- **Load otomatis** — saat loader memanggil `/api/verify`, server menyuntik config tersimpan ke slot `*_SAVED_CONFIG` di dalam source sebelum dienkripsi.
- **Save manual** — tombol Save di UI skrip mengirim `POST /api/config` dengan kunci HMAC yang juga disuntik server. Tidak perlu token buyer di dalam script.
- **Identitas** — UID dari `GetLocal().userid`, nama char dari `GetLocal().name` (dokumentasi CGT bagian data game). Nama char ikut tercatat saat verifikasi sukses.

## 1. Slot di script

Script harus punya deklarasi slot di top-level dengan nilai awal string kosong. Ketiga bentuk ini diterima:

```lua
local NAMA_SAVED_CONFIG = ""
local NAMA_SAVED_CONFIG = ''
local NAMA_SAVED_CONFIG = [[]]
```

Server mendeteksi pola `local <NAMA>_SAVED_CONFIG = <string kosong>` di awal baris (komentar `-- local ...` tidak dihitung). Nama bebas: `PNB_SAVED_CONFIG`, `PTHT_SAVED_CONFIG`, `FARM_SAVED_CONFIG`, dst. Script yang sudah punya mekanisme auto-apply cukup memanggil parser-nya saat nilai ini tidak kosong.

Nama script tidak dipaksa server: pakai nama yang sama di whitelist dan file, termasuk nama seperti `PNBV1` atau `PTHT-v1`. Slot `*_SAVED_CONFIG` tetap dideteksi apa pun nama filenya.

```lua
if NAMA_SAVED_CONFIG ~= "" then
  local ok, detail = applyMyConfig(NAMA_SAVED_CONFIG)
  LogToConsole(ok and "config web dimuat" or ("config gagal: " .. tostring(detail)))
end
```

## 2. Variabel yang disuntik server

Blok ini ditambahkan tepat di atas deklarasi slot, hanya jika slot terdeteksi. Jangan buat variabel dengan nama yang sama di script.

| Global | Isi |
|---|---|
| `CGT_CFG_URL` | `https://panelmu/api/config` |
| `CGT_CFG_KEY` | HMAC-SHA256(app_secret, `"uid\|script"`), 64 hex. Hanya bisa menulis slot UID+script itu. |
| `CGT_CFG_UID` | UID yang sedang memakai script. |
| `CGT_CFG_SCRIPT` | Nama script yang sedang dijalankan. |

Kunci ini **bukan** token buyer dan tidak bisa dipakai untuk verifikasi lisensi. Rotasi `app_secret` membatalkan kunci lama; script yang sedang berjalan gagal save sampai run berikutnya.

## 3. Endpoint Save

```http
POST /api/config
Content-Type: application/x-www-form-urlencoded
X-Config-Key: <CGT_CFG_KEY>

uid=976115&script=PNBV1&config=PNBCFG1%3BPosisi_x%3D98%3B...
```

| Balasan | Arti |
|---|---|
| `OK:saved` | Config tersimpan. |
| `ERROR:invalid_key` | Kunci tidak cocok / secret sudah dirotasi. |
| `ERROR:not_found` | UID tidak ada atau sedang banned. |
| `ERROR:script_mismatch` | Script tidak terdaftar untuk UID itu. |
| `ERROR:bad_config` | Kosong, prefix salah, atau mengandung NUL. |
| `ERROR:config_too_large` | Lebih dari 8192 karakter. |
| `ERROR:rate_limited` | Lebih dari 10 request config/menit per IP (save + load). |

Aturan validasi server: prefix wajib `^[A-Z][A-Z0-9_]{2,15};` (contoh `PNBCFG1;`), maksimal 8192 karakter, tanpa karakter NUL. Isi field sepenuhnya divalidasi parser milik script.

## 4. Endpoint Load

Load otomatis tidak memakai endpoint ini — server sudah menyuntik config ke slot saat `/api/verify`. Endpoint ini hanya untuk tombol **Load dari Web** yang menarik config terbaru tanpa menunggu run berikutnya.

```http
GET /api/config?uid=976115&script=PNBV1
X-Config-Key: <CGT_CFG_KEY>

200: PNBCFG1;Posisi_x=98;...
ERROR:invalid_key      (secret dirotasi)
ERROR:not_found        (slot kosong / UID tidak ada)
ERROR:script_mismatch  (script tidak terdaftar untuk UID)
ERROR:rate_limited     (lebih dari 10 request/menit)
```

Rate limit dihitung gabungan save + load: 10 request/menit per IP.

## 5. Snippet Save di Lua

`MakeRequest` tidak boleh dipanggil dari hook/callback UI. Pakai flag, lalu eksekusi dari main loop — pola yang sama dengan test webhook.

```lua
-- dekat state UI
local pendingWebSave = false

local function urlEncode(s)
  return (tostring(s or ""):gsub("([^%w%-_%.~])", function(c)
    return string.format("%%%02X", string.byte(c))
  end))
end

-- dipanggil dari main loop, BUKAN dari Script.On/AddHook
local function servicePendingWebSave()
  if not pendingWebSave then return end
  pendingWebSave = false

  if type(MakeRequest) ~= "function" or type(CGT_CFG_URL) ~= "string" or CGT_CFG_URL == "" then
    showToast("Config web tidak tersedia")
    return
  end

  local body = "uid=" .. tostring(CGT_CFG_UID)
    .. "&script=" .. tostring(CGT_CFG_SCRIPT)
    .. "&config=" .. urlEncode(serializeMyConfig())

  local headers = { ["Content-Type"] = "application/x-www-form-urlencoded" }
  if CGT_CFG_KEY and CGT_CFG_KEY ~= "" then
    headers["X-Config-Key"] = CGT_CFG_KEY
  end

  local ok, res = pcall(MakeRequest, CGT_CFG_URL, "POST", headers, body, 10000)
  if ok and type(res) == "table" and not res.error
     and tostring(res.content or ""):find("OK:saved", 1, true) then
    showToast("Config tersimpan di web")
  else
    showToast("Gagal simpan config")
    LogToConsole("`4[config] save gagal: " .. tostring(type(res) == "table" and (res.status or res.error) or res))
  end
end
```

Di tombol Save UI cukup set `pendingWebSave = true`, lalu panggil `servicePendingWebSave()` di loop utama (dekat `servicePendingWebhookTest()` / `serviceWebhook()`).

## 6. Checklist patch script baru

1. Pastikan ada slot `local NAMA_SAVED_CONFIG = ""` (atau `''` / `[[]]`) di top-level, dan kode auto-apply-nya berjalan saat nilai tidak kosong.
2. Buat serializer + parser config yang deterministik (mis. `NAMECFG1;k=v;k=v`), dengan validasi angka/enum/min-max.
3. Tambahkan tombol **Save ke Web** di editor config, set flag pending.
4. Opsional: tombol **Load dari Web** memanggil `GET /api/config` lalu menerapkan body dengan parser yang sama.
5. Tambahkan `servicePendingWebSave()` di main loop, bukan di callback UI.
6. Uji: save → cek halaman [Config Buyer](/admin/configs) → jalankan ulang script → nilai harus kembali.
7. Pastikan config tidak berisi data yang tidak boleh terlihat admin (webhook pribadi akan tersimpan; gunakan masked view di panel).

## 7. Catatan keamanan

- Kunci HMAC di-scope ke satu UID+script; bocor dari satu script tidak membuka slot buyer lain.
- Endpoint menolak UID banned dan script yang tidak ada di daftar UID tersebut.
- `data/db.json` kini menyimpan config buyer (bisa berisi webhook URL). Perlakukan folder `data/` sebagai rahasia dan ikutkan di backup.
- Rotasi `app_secret` dari halaman Secret otomatis mengganti kunci di pengiriman script berikutnya.

## 8. Prompt untuk AI Tools

Tempel prompt ini ke AI coding tool saat ingin mem-patch script CGT baru. Ganti `NAMA` dengan prefix script.

```text
PROMPT — Patch Script CGT: Save & Load Config via Panel

Konteks:
- Script Lua CGT v1.5.1+, sandbox tanpa io/require/dofile/load.
- Panel web menyimpan config per UID per script.
- Server menyuntik global: CGT_CFG_URL, CGT_CFG_KEY, CGT_CFG_UID, CGT_CFG_SCRIPT.
- Slot wajib di script: local NAMA_SAVED_CONFIG = ""   (boleh '' atau [[]])
- Load otomatis: server mengganti nilai slot saat source dikirim. Jangan fetch config saat start.

Kontrak Save (jangan diubah):
- POST CGT_CFG_URL
- Header: Content-Type: application/x-www-form-urlencoded, X-Config-Key: CGT_CFG_KEY
- Body: uid=CGT_CFG_UID&script=CGT_CFG_SCRIPT&config=urlEncode(serializeConfig())
- Sukses: HTTP 200 dengan body OK:saved

Tugas:
1. Buat serializer + parser config deterministik berprefix (mis. NAMACFG1;k=v;k=v), dengan validasi tipe, range, dan enum.
2. Pastikan script auto-apply slot *_SAVED_CONFIG saat start.
3. Tambah tombol Save ke Web di editor config; handler hanya set flag pending.
4. Tambah servicePendingWebSave() dan panggil dari main loop (dekat service webhook), bukan dari hook/OnUI.
5. Kirim dengan MakeRequest(CGT_CFG_URL, "POST", headers, body, 10000); cek content mengandung OK:saved.
6. Opsional: tombol Load dari Web memanggil MakeRequest(CGT_CFG_URL .. "?uid=..&script=..", "GET", headers, "", 10000), lalu apply body hasilnya.
7. Jangan menyimpan token buyer, jangan menambah dependency, jangan ubah kontrak server.

Batasan CGT:
- MakeRequest tidak tersedia di hook/callback; hanya dari main thread.
- Tidak ada file I/O; jangan pakai io/dofile.
- UID dan nama char: GetLocal().userid dan GetLocal().name.

Output:
- Kode/diff lengkap yang bisa langsung ditempel, tanpa stub atau TODO.
- Sebutkan lokasi tombol UI dan titik pemanggilan di main loop.
```
