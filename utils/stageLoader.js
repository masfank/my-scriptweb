'use strict';

/**
 * utils/stageLoader.js — generator Loader Publik & Loader Private (bertahap).
 *
 *   Loader Publik  : dibagikan ke semua buyer. Isinya hanya baseUrl + stage_key.
 *                    Tugasnya: baca UID → GET /api/stage → jalankan Loader Private.
 *   Loader Private : dibuat server per permintaan, berisi tiket sekali pakai yang
 *                    terikat ke UID itu + daftar script miliknya. Tugasnya:
 *                    (pilih script) → GET /api/verify → jalankan script.
 *
 * Membongkar Loader Publik hanya menghasilkan stage_key, yang tidak bisa dipakai
 * langsung ke /api/verify. Setiap tiket hanya untuk 1 UID terdaftar, 1 script,
 * kedaluwarsa 3 menit, dan dibatasi per UID (utils/stageSession). IP hanya dipantau.
 *
 * Kedua loader memakai cipher payload yang sama dengan loader lama
 * (utils/cryptoPayload), jadi server tidak butuh jalur dekripsi baru.
 */

const crypto = require('crypto');
const { normalizeClient } = require('./scriptClient');

const BASE_RE = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9._~/-]*)?$/;
const KEY_RE = /^[a-f0-9]{64}$/;

function luaString(value) {
  return JSON.stringify(String(value));
}

/* ------------------------------------------------------------------------- */
/* Potongan Lua bersama                                                      */
/* ------------------------------------------------------------------------- */

/* Cipher sama persis dengan cryptoPayload.deriveKey/encrypt/decrypt.
 * addm/mm menjaga semua angka <= 2147483647 agar aman di Lua 32-bit (Android/VMOS) & float. */
const LUA_CIPHER = `
local _M = 2147483647
local function _am(a, b) if b >= _M - a then return a - (_M - b) end return a + b end
local function _mm(a, b)
  local r = 0 a = a % _M
  while b > 0 do
    if b % 2 == 1 then r = _am(r, a) end
    b = math.floor(b / 2)
    if b > 0 then a = _am(a, a) end
  end
  return r
end
local function dk(sd)
  local h = 5381
  for i = 1, #sd do h = _am(_mm(h, 33), string.byte(sd, i)) end
  local k = {}
  for i = 1, 32 do h = _am(_mm(h, 1103515245), 12345) k[i] = math.floor(h / 65536) % 256 end
  return k
end
local function enc(sec, txt, t, n)
  local k, o = dk(sec .. ":" .. t .. ":" .. n), {}
  for i = 1, #txt do o[i] = string.format("%02x", (string.byte(txt, i) + k[((i - 1) % 32) + 1] + i * 13) % 256) end
  return table.concat(o)
end
local B64 = {}
do
  local a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  for i = 1, 64 do B64[string.byte(a, i)] = i - 1 end
end
local function unb64(s)
  local o, bits, cnt = {}, 0, 0
  for i = 1, #s do
    local v = B64[string.byte(s, i)]
    if v then
      bits = bits * 64 + v
      cnt = cnt + 6
      if cnt >= 8 then
        cnt = cnt - 8
        local p = 2 ^ cnt
        local b = math.floor(bits / p)
        o[#o + 1] = b % 256
        bits = bits - b * p
      end
    end
  end
  return o
end
local function dec(sec, body, t, n)
  local k, bytes = dk(sec .. ":" .. t .. ":" .. n), nil
  if body:sub(1, 4) == "EB6:" then
    bytes = unb64(body:sub(5))
  elseif body:sub(1, 4) == "ENC:" then
    bytes = {}
    local hex = body:sub(5)
    for i = 1, #hex, 2 do
      local b = tonumber(hex:sub(i, i + 1), 16)
      if not b then return nil end
      bytes[#bytes + 1] = b
    end
  else
    return body
  end
  local o, chunk = {}, {}
  for i = 1, #bytes do
    chunk[#chunk + 1] = string.char((bytes[i] - k[((i - 1) % 32) + 1] - i * 13) % 256)
    if #chunk >= 4096 then o[#o + 1] = table.concat(chunk) chunk = {} end
  end
  o[#o + 1] = table.concat(chunk)
  return table.concat(o)
end
`;

/* Transport per client. Mengembalikan body (string) atau nil, {kind,status,detail}. */
function luaHttp(client) {
  if (client === 'bothax') {
    return `
local function http(url, hdr, tms)
  local okr, r = pcall(MakeRequest, url, hdr, "", { method = "GET", timeout = math.max(1, math.ceil(tms / 1000)) })
  if not okr or type(r) ~= "table" then return nil, { kind = "call", status = 0, detail = tostring(r) } end
  local st, bd = tonumber(r.status) or 0, tostring(r.content or "")
  if r.error or st == 0 then return nil, { kind = "transport", status = 0, detail = bd ~= "" and bd or ("code " .. tostring(r.code or 0)) } end
  if st ~= 200 then return nil, { kind = "http", status = st, detail = bd:sub(1, 120) } end
  if bd == "" then return nil, { kind = "empty", status = st, detail = "body kosong" } end
  return bd
end
`;
  }
  return `
local function http(url, hdr, tms)
  local okr, r = pcall(MakeRequest, url, "GET", hdr, "", tms)
  if not okr or type(r) ~= "table" then return nil, { kind = "call", status = 0, detail = tostring(r) } end
  local st, bd = tonumber(r.status) or 0, tostring(r.content or "")
  if st == 0 then return nil, { kind = "transport", status = 0, detail = tostring(r.errorMessage or r.error or "tanpa keterangan") } end
  if st ~= 200 then return nil, { kind = "http", status = st, detail = bd:sub(1, 120) } end
  if bd == "" then return nil, { kind = "empty", status = st, detail = "body kosong" } end
  return bd
end
`;
}

const LUA_HELPERS = `
local function say(m, c) pcall(LogToConsole, "\`9[lisensi]\`w " .. (c or "\`w") .. tostring(m) .. "\`0") end
local function urlenc(s)
  return (tostring(s or ""):gsub("([^%w%-_%.~])", function(c) return string.format("%%%02X", string.byte(c)) end))
end
local REASONS = {
  not_found = "UID belum terdaftar di whitelist", banned = "UID diblokir",
  no_scripts = "UID tidak punya script untuk client ini", script_mismatch = "script tidak terdaftar untuk UID ini",
  payload_expired = "jam device tidak sinkron, nyalakan jam otomatis atau minta admin matikan cek jam",
  stage_expired = "sesi loader habis, jalankan ulang loader", stage_limited = "terlalu sering, tunggu beberapa menit",
  stage_disabled = "loader bertahap dimatikan admin", rate_limited = "terlalu banyak request, tunggu 1 menit",
  replay_detected = "request ganda, jalankan ulang loader", decryption_failed = "loader rusak / versi lama, minta loader baru",
}
local function why(err)
  if err.kind == "license" then return "ditolak: " .. tostring(err.code) .. " — " .. (REASONS[err.code] or "kode tidak dikenal") end
  if err.kind == "http" then return "server membalas HTTP " .. tostring(err.status) end
  if err.kind == "transport" then return "gagal konek / timeout (" .. tostring(err.detail) .. ")" end
  return tostring(err.kind) .. ": " .. tostring(err.detail)
end
`;

/* Tampilkan error di console + dialog in-game, lalu laporkan ke panel. */
function luaNotify(client) {
  const req = client === 'bothax'
    ? 'pcall(MakeRequest, u, hdr, "", { method = "GET", timeout = 5 })'
    : 'pcall(MakeRequest, u, "GET", hdr, "", 5000)';
  return `
local function notify(title, lines, stage, code)
  for _, l in ipairs(lines) do say(l, "\`4") end
  say("Panduan: " .. B .. "/help#" .. tostring(code or ""), "\`8")
  local dlg = { "set_default_color|\`o", "add_label_with_icon|big|\`4" .. title .. "|left|1432|", "add_spacer|small|" }
  for _, l in ipairs(lines) do dlg[#dlg + 1] = "add_textbox|\`w" .. tostring(l):gsub("|", "/") .. "|left|" end
  dlg[#dlg + 1] = "add_spacer|small|"
  dlg[#dlg + 1] = "add_textbox|\`8Panduan: " .. B .. "/help#" .. tostring(code or "") .. "|left|"
  dlg[#dlg + 1] = "add_textbox|\`8UID " .. tostring(uid) .. " · kirim screenshot ini ke admin bila perlu|left|"
  dlg[#dlg + 1] = "end_dialog|lsp_err||Tutup|"
  pcall(SendVariantList, { [0] = "OnDialogRequest", [1] = table.concat(dlg, "\\n") })
  local u = B .. "/api/report?stage=" .. (stage or "verify") .. "&status=200&detail=" .. urlenc(code or title) .. "&uid=" .. urlenc(uid) .. "&char=" .. urlenc(cn)
  ${req}
end
`;
}

/* Ambil UID + nama karakter. CGT punya beberapa sumber nama; Bothax cukup me.name. */
const LUA_PLAYER = `
local okp, me = pcall(GetLocal)
if not okp or type(me) ~= "table" then say("GetLocal gagal (masuk world dulu)", "\`4") return end
local uid = me.userid or me.userID
if uid == nil or uid == -1 then say("UID tidak terbaca (masuk world dulu)", "\`4") return end
uid = tostring(math.floor(tonumber(uid) or -1))
if not uid:match("^%d+$") then say("UID tidak valid: " .. uid, "\`4") return end
local cn = me.name
if (not cn or cn == "") and type(Client) == "table" and type(Client.GetLocalState) == "function" then
  local o, st = pcall(Client.GetLocalState) if o and type(st) == "table" and st.name then cn = st.name end
end
cn = tostring(cn or ""):gsub("\`.", ""):gsub("[:\\r\\n]", ""):gsub("^%s*(.-)%s*$", "%1")
`;

/* ------------------------------------------------------------------------- */
/* Loader Publik                                                             */
/* ------------------------------------------------------------------------- */

function renderPublicLoader({ client, baseUrl, stageKey, script = 'auto', timeout = 30000, emergencyId = '', emergencyUid = '', expires = '', mode = 'full' }) {
  const c = normalizeClient(client) || 'cgt';
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!BASE_RE.test(base)) throw new Error('baseUrl tidak valid');
  if (!KEY_RE.test(String(stageKey || ''))) throw new Error('stage key belum dibuat');
  const scr = String(script || 'auto').trim() || 'auto';
  if (scr !== 'auto' && !/^[A-Za-z0-9_-]{1,64}$/.test(scr)) throw new Error('nama script tidak valid');
  const isCompact = mode === 'mini';

  const key = xorKey();
  const H = (v) => hide(v, key);
  const ua = c === 'bothax' ? 'Bothax-Stage-Loader' : 'CGT-Stage-Loader';
  const runPrivate = c === 'bothax'
    ? `local fn, lerr = load(src, "@loader")
if not fn then say("loader private rusak: " .. tostring(lerr), "\`4") return end
local okr, rerr = pcall(fn)
if not okr then say("loader private error: " .. tostring(rerr), "\`4") end`
    : `if type(RunThread) ~= "function" then say("RunThread tidak tersedia (butuh CGT v1.5.1+)", "\`4") return end
local okr, q = pcall(RunThread, src, "loader")
if not (okr and q) then say("RunThread menolak loader private", "\`4") end`;

  const header = emergencyId
    ? `-- LOADER DARURAT (${c === 'bothax' ? 'Bothax' : 'CGT'}) — khusus UID ${emergencyUid}, berlaku s/d ${expires}.
-- Alternatif sementara kalau Loader Publik gagal (timeout/diblokir). Jangan dibagikan.`
    : isCompact
      ? `-- Loader Publik (${c === 'bothax' ? 'Bothax' : 'CGT'}) [Compact] — aman dibagikan ke semua buyer.`
      : `-- Loader Publik (${c === 'bothax' ? 'Bothax' : 'CGT'}) — aman dibagikan ke semua buyer.
-- Terobfuskasi: mengambil Loader Private dari server, lalu deteksi UID & role di dalam game.`;
  const hdrExtra = emergencyId ? `, [${H('X-Emergency-Id')}] = ${H(emergencyId)}` : '';
  const ep = `/api/stage?client=${c}&script=${encodeURIComponent(scr)}`;

  const body = `local _K = {${key.join(',')}}
local function _D(t) local r = {} for i = 1, #t do r[i] = string.char(t[i] ~ _K[((i - 1) % #_K) + 1]) end return table.concat(r) end
${LUA_HELPERS}${luaHttp(c)}
local B, EP, TM = ${H(base)}, ${H(ep)}, ${Number(timeout) || 30000}
local hdr = { [${H('User-Agent')}] = ${H(ua)}, [${H('X-Client')}] = ${H(c)}, [${H('X-Stage-Key')}] = ${H(stageKey)}${hdrExtra} }
local src, err
for attempt = 1, 2 do
  local body
  body, err = http(B .. EP, hdr, TM)
  if body then
    if body:sub(1, 6) == "ERROR:" then
      err = { kind = "license", status = 200, code = body:sub(7):match("^([%w_]+)") or body:sub(7) }
      break
    end
    src = body
    break
  end
  if err.kind ~= "transport" and err.kind ~= "call" then break end
  if attempt == 1 then say("koneksi lambat, mencoba lagi...", "\`8") if type(Sleep) == "function" then Sleep(1500) end end
end
if not src then
  say(why(err), "\`4")
  if err.kind == "transport" or err.kind == "call" then
    say("  Loader private belum bisa diambil dari " .. B, "\`8")
    say("  Coba: ganti jaringan (WiFi/data seluler), matikan VPN / DNS khusus / proxy.", "\`8")
  end
  say("  Panduan error: " .. B .. "/help#" .. tostring(err.code or err.kind), "\`8")
  return
end
${runPrivate}`;

  if (isCompact) {
    const minified = body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(' ');
    return `${header}\n${minified}\n`;
  }

  return `${header}\n${body}\n`;
}

/* ------------------------------------------------------------------------- */
/* Loader Private (dibuat per tiket)                                         */
/* ------------------------------------------------------------------------- */

function xorKey() {
  return Array.from(crypto.randomBytes(8)).map((b) => (b % 190) + 31);
}

/** Obfuscation ringan: semua literal penting jadi tabel byte XOR dengan kunci acak per tiket. */
function hide(value, key) {
  const bytes = Array.from(Buffer.from(String(value), 'utf8'));
  return '_D({' + bytes.map((b, i) => b ^ key[i % key.length]).join(',') + '})';
}

function renderPrivateLoader({ client, baseUrl, ticket, stageKey = '', emergencyId = '', uid, charName, scripts = [], picked, script = 'auto', timeout = 30000 }) {
  const c = normalizeClient(client) || 'cgt';
  const key = xorKey();
  const H = (v) => hide(v, key);

  const pick = c === 'bothax'
    ? `
local function pick(ls)
  local ch, can = nil, false
  local function on(tx)
    if ch or can or type(tx) ~= "string" or not tx:find("lsp_pick", 1, true) then return false end
    local i = tx:match("buttonClicked|pick_(%d+)")
    if i and ls[tonumber(i)] then ch = ls[tonumber(i)] else can = true end
    return true
  end
  AddHook("text", "lsp_pick_txt", function(_, p) return on(p) end)
  local dlg = { "set_default_color|\`o", "add_label_with_icon|big|\`wPilih Script|left|32|", "add_spacer|small|" }
  for i, nm in ipairs(ls) do dlg[#dlg + 1] = "add_button|pick_" .. i .. "|\`2" .. nm .. "|noflags|0|0|" end
  dlg[#dlg + 1] = "add_button|pick_cancel|\`4Batal|noflags|0|0|"
  dlg[#dlg + 1] = "end_dialog|lsp_pick|||"
  SendVariantList({ [0] = "OnDialogRequest", [1] = table.concat(dlg, "\\n") })
  local w = 0 while not ch and not can and w < 60000 do Sleep(100) w = w + 100 end
  if type(RemoveHook) == "function" then pcall(RemoveHook, "lsp_pick_txt") end
  return ch
end`
    : `
local function pick(ls)
  local ch, can = nil, false
  local function on(tx)
    if ch or can or type(tx) ~= "string" or not tx:find("lsp_pick", 1, true) then return false end
    local i = tx:match("buttonClicked|pick_(%d+)")
    if i and ls[tonumber(i)] then ch = ls[tonumber(i)] else can = true end
    return true
  end
  AddHook("OnDialogResult", "lsp_pick_d", on)
  AddHook("OnSendPacket", "lsp_pick_p", function(_, p) return on(p) end)
  local dlg = { "set_default_color|\`o", "add_label_with_icon|big|\`wPilih Script|left|32|", "add_spacer|small|" }
  for i, nm in ipairs(ls) do dlg[#dlg + 1] = "add_button|pick_" .. i .. "|\`2" .. nm .. "|noflags|0|0|" end
  dlg[#dlg + 1] = "add_button|pick_cancel|\`4Batal|noflags|0|0|"
  dlg[#dlg + 1] = "end_dialog|lsp_pick|||"
  SendVariantList({ [0] = "OnDialogRequest", [1] = table.concat(dlg, "\\n") })
  local w = 0 while not ch and not can and w < 60000 do Sleep(100) w = w + 100 end
  if type(RemoveHook) == "function" then pcall(RemoveHook, "lsp_pick_d") pcall(RemoveHook, "lsp_pick_p") end
  return ch
end`;

  const run = c === 'bothax'
    ? `local fn, lerr = load(src, "@" .. scr)
if not fn then notify("Script gagal di-compile", { scr .. ": " .. tostring(lerr) }, "run", "runtime") return end
local okr, rerr = pcall(fn)
if not okr then notify("Script error saat jalan", { scr .. ": " .. tostring(rerr):sub(1, 200) }, "run", "runtime") end`
    : `local okr, q = pcall(RunThread, src, scr)
if not (okr and q) then notify("Script ditolak client", { "RunThread menolak " .. scr, "Tutup script lain (maks 12 aktif) lalu coba lagi." }, "run", "runtime") end`;

  const ua = c === 'bothax' ? 'Bothax-Stage-Loader' : 'CGT-Stage-Loader';

  /* Jalur sederhana (tanpa tiket): Loader Private detek UID → get role/scripts → pilih & jalankan script. */
  if (!ticket) {
    const hdrExtra = emergencyId ? `, [${H('X-Emergency-Id')}] = ${H(emergencyId)}` : '';
    const errTable = Object.entries(STAGE_ERRORS)
      .map(([code, [title, ...lines]]) => `${code} = { ${luaString(title)}, ${lines.map(luaString).join(', ')} }`)
      .join(',\n  ');
    const runMitra = c === 'bothax'
      ? `local fn, lerr = load(msrc, "@mitra")
  if not fn then notify("Loader mitra rusak", { tostring(lerr) }, "verify", "runtime") return end
  local okr, rerr = pcall(fn)
  if not okr then notify("Loader mitra error", { tostring(rerr):sub(1, 200) }, "verify", "runtime") end`
      : `local okr, q = pcall(RunThread, msrc, "mitra")
  if not (okr and q) then notify("Loader mitra ditolak client", { "RunThread menolak loader mitra" }, "verify", "runtime") end`;

    return `local _K = {${key.join(',')}}
local function _D(t) local r = {} for i = 1, #t do r[i] = string.char(t[i] ~ _K[((i - 1) % #_K) + 1]) end return table.concat(r) end
${LUA_HELPERS}${luaHttp(c)}${LUA_PLAYER}
local B, WANT, TM = ${H(baseUrl)}, ${H(script || 'auto')}, ${Number(timeout) || 30000}
local hdr = { [${H('User-Agent')}] = ${H(ua)}, [${H('X-Client')}] = ${H(c)}, [${H('X-Stage-Key')}] = ${H(stageKey)}${hdrExtra} }
${luaNotify(c)}
local SERR = {
  ${errTable}
}
local function failCode(code, stage)
  local info = SERR[code]
  if info then
    local lines = {}
    for i = 2, #info do lines[#lines + 1] = info[i] end
    lines[#lines + 1] = "Kode: " .. tostring(code)
    notify(info[1], lines, stage or "verify", code)
  else
    notify("Ditolak server", { why({ kind = "license", code = code }) }, stage or "verify", code)
  end
end
${pick}
local listBody, listErr
for attempt = 1, 2 do
  listBody, listErr = http(B .. ${H('/api/stage/scripts?uid=')} .. uid .. "&client=${c}&script=" .. urlenc(WANT) .. "&name=" .. urlenc(cn), hdr, TM)
  if listBody then break end
  if listErr.kind ~= "transport" and listErr.kind ~= "call" then break end
  if attempt == 1 then say("koneksi lambat, mencoba lagi...", "\`8") if type(Sleep) == "function" then Sleep(1500) end end
end
if not listBody then
  notify("Gagal cek UID", { why(listErr) }, "verify", listErr.code or ((listErr.kind == "call") and "transport" or listErr.kind))
  return
end
if listBody:sub(1, 6) == "ERROR:" then
  failCode(listBody:sub(7):match("^([%w_]+)") or listBody:sub(7), "verify")
  return
end
if listBody:sub(1, 6) == "MITRA:" then
  local msrc = listBody:sub(7):gsub("^\\r?\\n", "")
  ${runMitra}
  return
end
if listBody:sub(1, 3) ~= "OK:" then
  notify("Respon tidak dikenal", { listBody:sub(1, 120) }, "verify", "bad_request")
  return
end
local LIST = {}
for item in listBody:sub(4):gmatch("[^,]+") do
  local s = item:gsub("^%s*(.-)%s*$", "%1")
  if s ~= "" then LIST[#LIST + 1] = s end
end
if #LIST == 0 then failCode("no_scripts", "verify") return end
local scr = (#LIST == 1) and LIST[1] or pick(LIST)
if not scr then say("dibatalkan", "\`8") return end
local src, err
for attempt = 1, 2 do
  local body
  body, err = http(B .. ${H('/api/stage/script?uid=')} .. uid .. "&script=" .. urlenc(scr) .. "&client=${c}&name=" .. urlenc(cn), hdr, TM)
  if body then
    if body:sub(1, 6) == "ERROR:" then
      err = { kind = "license", status = 200, code = body:sub(7):match("^([%w_]+)") or body:sub(7) }
      break
    end
    src = body
    break
  end
  if err.kind ~= "transport" and err.kind ~= "call" then break end
  if attempt == 1 then say("download script lambat, mencoba lagi...", "\`8") if type(Sleep) == "function" then Sleep(1500) end end
end
if not src then
  if err.kind == "license" then failCode(err.code, "verify") return end
  local lines = { why(err) }
  if err.kind == "transport" or err.kind == "call" then
    lines[#lines + 1] = "Loader private sudah diterima, tapi download script " .. scr .. " gagal."
    lines[#lines + 1] = "Coba: ganti jaringan (WiFi/data), matikan VPN/DNS khusus, lalu jalankan ulang."
  end
  notify("Gagal mengambil script", lines, "verify", err.code or ((err.kind == "call") and "transport" or err.kind))
  return
end
say("ok — " .. scr .. " (" .. math.floor(#src / 1024) .. " KB)", "\`2")
LICENSE_UID, LICENSE_SCRIPT = uid, scr
${run}
`;
  }

  const list = '{' + scripts.map((s) => H(s)).join(',') + '}';

  const body = `local _K = {${key.join(',')}}
local function _D(t) local r = {} for i = 1, #t do r[i] = string.char(t[i] ~ _K[((i - 1) % #_K) + 1]) end return table.concat(r) end
${LUA_HELPERS}${LUA_CIPHER}${luaHttp(c)}
local B, TK, TID, uid, cn = ${H(baseUrl)}, ${H(ticket.key)}, ${H(ticket.id)}, ${H(uid)}, ${luaString(charName || '')}
local LIST = ${list}
local hdr = { ["User-Agent"] = ${luaString(ua)}, ["X-Client"] = ${luaString(c)}, [${H('X-Stage-Ticket')}] = TID }
${luaNotify(c)}
${pick}
local scr = ${picked ? H(picked) : 'nil'}
if not scr then
  if #LIST == 1 then scr = LIST[1] else scr = pick(LIST) end
end
if not scr then say("dibatalkan", "\`8") return end
local src, err
for attempt = 1, 2 do
  local t = math.floor(os.time())
  local n = tostring(math.random(100000, 9999999)) .. tostring(attempt)
  local mu = tostring(math.floor((tonumber(uid) or 0) * 31 + 648321 + (((t % 1000) + 7) * 17)))
  local d = enc(TK, uid .. ":" .. scr .. ":" .. t .. ":" .. n .. ":" .. mu .. ":" .. cn, t, n)
  local body
  body, err = http(B .. ${H('/api/verify?d=')} .. d .. "&t=" .. t .. "&n=" .. n .. "&client=${c}", hdr, ${Number(timeout) || 30000})
  if body then
    if body:sub(1, 6) == "ERROR:" then
      err = { kind = "license", status = 200, code = body:sub(7):match("^([%w_]+)") or body:sub(7) }
      break
    end
    src = dec(TK, body, t, n)
    if not src then err = { kind = "crypto", status = 200, detail = "dekripsi gagal" } end
    break
  end
  if err.kind ~= "transport" and err.kind ~= "call" then break end
  if attempt == 1 then say("download script lambat, mencoba lagi...", "\`8") Sleep(1500) end
end
if not src then
  local lines = { why(err) }
  if err.kind == "transport" or err.kind == "call" then
    lines[#lines + 1] = "Loader private sudah diterima, tapi download script " .. scr .. " gagal."
    lines[#lines + 1] = "Coba: ganti jaringan (WiFi/data), matikan VPN/DNS khusus, lalu jalankan ulang."
  end
  notify("Gagal mengambil script", lines, "verify", err.code or ((err.kind == "call") and "transport" or err.kind))
  return
end
say("ok — " .. scr .. " (" .. math.floor(#src / 1024) .. " KB)", "\`2")
LICENSE_UID, LICENSE_SCRIPT = uid, scr
${run}
`;
  return body;
}

/* Pesan untuk setiap penolakan di tahap private. */
const STAGE_ERRORS = {
  not_found: ['UID belum terdaftar', 'UID ini belum masuk whitelist.', 'Daftarkan UID lewat bot Discord: !add <uid> <role>'],
  banned: ['UID diblokir', 'Akses UID ini sedang diblokir admin.', 'Hubungi admin untuk info lebih lanjut.'],
  no_scripts: ['Tidak ada script', 'UID ini tidak punya script untuk client ini.', 'Cek role Discord-mu, atau pastikan memakai loader client yang benar (CGT/Bothax).'],
  script_mismatch: ['Script tidak dimiliki', 'Script yang diminta loader tidak terdaftar untuk UID ini.', 'Pakai loader dengan script "auto" atau cek role Discord-mu.'],
  script_missing: ['File script hilang', 'File script belum ada di server.', 'Hubungi admin untuk upload ulang file script.'],
  stage_limited: ['Terlalu sering', 'Loader dijalankan terlalu sering untuk UID ini.', 'Tunggu sekitar 10 menit lalu coba lagi.'],
  stage_ip_blocked: ['Diblokir sementara', 'Jaringan ini meminta loader untuk terlalu banyak akun berbeda.', 'Tunggu 30 menit atau hubungi admin.'],
  emergency_uid: ['Loader Darurat untuk akun lain', 'Loader ini hanya untuk satu UID tertentu.', 'Jalankan di akun yang benar atau minta loader baru ke admin.'],
};

/** Loader Private khusus error: menampilkan alasan + melapor ke panel, tanpa tiket. */
function renderErrorLoader({ client, baseUrl, uid, charName, code }) {
  const c = normalizeClient(client) || 'cgt';
  const [title, ...lines] = STAGE_ERRORS[code] || ['Ditolak server', `Kode: ${code}`];
  const ua = c === 'bothax' ? 'Bothax-Stage-Loader' : 'CGT-Stage-Loader';
  return `${LUA_HELPERS}
local B, uid, cn = ${luaString(baseUrl)}, ${luaString(uid)}, ${luaString(charName || '')}
local hdr = { ["User-Agent"] = ${luaString(ua)}, ["X-Client"] = ${luaString(c)} }
${luaNotify(c)}
notify(${luaString(title)}, { ${lines.map(luaString).join(', ')}, "Kode: ${code}" }, "verify", ${luaString(code)})
`;
}

module.exports = { renderPublicLoader, renderPrivateLoader, renderErrorLoader, STAGE_ERRORS };
