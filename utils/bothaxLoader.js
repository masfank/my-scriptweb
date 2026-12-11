'use strict';

/**
 * utils/bothaxLoader.js — generator loader khusus Bothax (B'Internal, Lua 5.4.8).
 *
 * Perbedaan API Bothax vs CGT:
 *   - MakeRequest(url, headers, data, { method = "GET", timeout = sec })
 *   - HTTPResponse.error adalah boolean; pesan error ada di HTTPResponse.content
 *   - RunThread(fn) menerima function, bukan string -> kompilasi dulu via load(src)
 *   - Hook dialog memakai AddHook("text", id, fn)
 *   - Mendukung mode obf_load & obf_vm berbasis load(), b64decode(), dan sha256()
 */

const crypto = require('crypto');
const { prependLicenseNotice } = require('./licenseNotice');

const PLACEHOLDER = 'TOKEN_DARI_PANEL_ADMIN';

function luaString(value) {
  return JSON.stringify(String(value));
}

function deterministicKey(seed) {
  let h = 2166136261;
  const s = String(seed || 'bothax');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const key = [];
  for (let i = 0; i < 8; i++) {
    h ^= h >>> 13;
    h = Math.imul(h, 1274126177);
    key.push(((h >>> 0) % 190) + 31);
  }
  return key;
}

function xorBytes(value, key) {
  const bytes = Array.from(Buffer.from(String(value), 'utf8'));
  return '_0xD({' + bytes.map((b, i) => b ^ key[i % key.length]).join(',') + '})';
}

function buildBothaxBody({ baseUrl, token, secret, script, obfuscated, compact }) {
  const key = obfuscated ? deterministicKey(baseUrl + ':bh') : null;
  const L = (value) => (obfuscated ? xorBytes(value, key) : luaString(value));

  const hdr = obfuscated
    ? [
        '-- DONT EDIT (Bothax Loader)',
        'local _0xK={' + key.join(',') + '}',
        'local function _0xD(t) local r={} for i=1,#t do r[i]=string.char(t[i]~_0xK[((i-1)%#_0xK)+1]) end return table.concat(r) end',
      ]
    : ['-- Bothax (B\'Internal) UID License Loader'];

  const cfg = [
    'local CFG = {',
    `    baseUrl = ${L(baseUrl)},`,
    secret ? `    token   = ${L('')},` : `    token   = ${L(token || PLACEHOLDER)},`,
    secret ? `    secret  = ${L(secret)},` : `    secret  = ${L('')},`,
    `    script  = ${L(script)},`,
    '    timeout = 30000,',
    '    quiet   = false,',
    '}',
  ];

  const body = [
    `local function say(m, c) pcall(LogToConsole, ${L('`9[lisensi]`w ')} .. (c or ${L('`w')}) .. tostring(m) .. ${L('`0')}) end`,
    `local B = tostring(CFG.baseUrl or ${L('')}):gsub(${L('/+$')}, ${L('')})`,
    `if not B:match(${L('^%a[%w+.-]*://')}) then B = ${L('https://')} .. B end`,
    `if not (B:match(${L('^https://')}) or B:match(${L('^http://localhost[:/]')}) or B:match(${L('^http://localhost$')}) or B:match(${L('^http://127%.0%.0%.1[:/]')}) or B:match(${L('^http://127%.0%.0%.1$')})) then`,
    `    say(${L('baseUrl harus https://')}, ${L('`4')}) return`,
    'end',
    'local ok, me = pcall(GetLocal)',
    `if not ok or type(me) ~= ${L('table')} then say(${L('GetLocal gagal (belum masuk world)')}, ${L('`4')}) return end`,
    'local uid = me.userid or me.userID',
    `if uid == nil or uid == -1 then say(${L('UID tidak terbaca (belum masuk world)')}, ${L('`4')}) return end`,
    'uid = tostring(uid)',
    `if uid == ${L('-1')} or not uid:match(${L('^%d+$')}) then say(${L('UID tidak valid: ')} .. uid, ${L('`4')}) return end`,
    `local cn = tostring(me.name or ${L('')}):gsub(${L('`.')}, ${L('')}):gsub(${L('^%s*(.-)%s*$')}, ${L('%1')})`,
    `local sec = (CFG.token and CFG.token ~= ${L('')} and CFG.token ~= ${L(PLACEHOLDER)}) and CFG.token or (CFG.secret or ${L('')})`,
    `local hdr = { [${L('User-Agent')}] = ${L('Bothax-License-Loader')}, [${L('X-Client')}] = ${L('bothax')} }`,
    `if CFG.token and CFG.token ~= ${L('')} and CFG.token ~= ${L(PLACEHOLDER)} then hdr[${L('X-Buyer-Token')}] = CFG.token`,
    `elseif CFG.secret and CFG.secret ~= ${L('')} then hdr[${L('X-App-Secret')}] = CFG.secret`,
    `else hdr[${L('X-Buyer-Token')}] = CFG.token or ${L('')} end`,
    'local function dk(sd)',
    '    local h = 5381',
    '    for i = 1, #sd do h = (h * 33 + string.byte(sd, i)) % 2147483647 end',
    '    local k = {}',
    '    for i = 1, 32 do h = (h * 1103515245 + 12345) % 2147483647 k[i] = math.floor(h / 65536) % 256 end',
    '    return k',
    'end',
    'local function enc(txt, t, n)',
    `    local k, o = dk(sec .. ${L(':')} .. t .. ${L(':')} .. n), {}`,
    `    for i = 1, #txt do o[i] = string.format(${L('%02x')}, (string.byte(txt, i) + k[((i - 1) % 32) + 1] + i * 13) % 256) end`,
    '    return table.concat(o)',
    'end',
    'local function dec(hex, t, n)',
    `    local k, o, idx = dk(sec .. ${L(':')} .. t .. ${L(':')} .. n), {}, 1`,
    '    for i = 1, #hex, 2 do',
    '        local b = tonumber(hex:sub(i, i + 1), 16)',
    '        if not b then return nil end',
    '        local v = (b - k[((idx - 1) % 32) + 1] - idx * 13) % 256',
    '        if v < 0 then v = v + 256 end',
    '        o[idx] = string.char(v) idx = idx + 1',
    '    end',
    '    return table.concat(o)',
    'end',
    'local seq = 0',
    'local function req(ep, sn)',
    '    local t = os.time() seq = seq + 1',
    '    local n = tostring(math.random(100000, 9999999)) .. tostring(seq)',
    '    local mu = tostring(math.floor((tonumber(uid) or 0) * 31 + 648321 + (((t % 1000) + 7) * 17)))',
    `    local d = enc(uid .. ${L(':')} .. sn .. ${L(':')} .. t .. ${L(':')} .. n .. ${L(':')} .. mu .. ${L(':')} .. cn, t, n)`,
    `    local u = B .. ep .. ${L('?d=')} .. d .. ${L('&t=')} .. t .. ${L('&n=')} .. n .. ${L('&client=bothax')}`,
    '    local toSec = math.max(1, math.ceil((CFG.timeout or 10000) / 1000))',
    `    local okr, r = pcall(MakeRequest, u, hdr, ${L('')}, { method = ${L('GET')}, timeout = toSec })`,
    `    if not okr or type(r) ~= ${L('table')} then return nil, ${L('request gagal')} end`,
    '    local st = tonumber(r.status) or 0',
    `    local bd = tostring(r.content or ${L('')})`,
    `    if r.error or st == 0 then return nil, (bd ~= ${L('')} and bd or (${L('koneksi gagal (code ')} .. tostring(r.code or 0) .. ${L(')')})) end`,
    `    if st ~= 200 then return nil, ${L('HTTP ')} .. st end`,
    `    if bd == ${L('')} then return nil, ${L('body kosong')} end`,
    `    if bd:sub(1, 4) == ${L('ENC:')} then bd = dec(bd:sub(5), t, n) if not bd then return nil, ${L('dekripsi gagal')} end end`,
    `    if bd:sub(1, 6) == ${L('ERROR:')} then return nil, bd end`,
    '    return bd',
    'end',
    'local function pick(list)',
    '    local ch, can = nil, false',
    `    local hp = ${L('bh_lp_txt')}`,
    '    local function on(tx)',
    `        if ch or can or type(tx) ~= ${L('string')} or not tx:find(${L('bh_lp')}, 1, true) then return false end`,
    `        local i = tx:match(${L('buttonClicked|pick_(%d+)')})`,
    '        if i and list[tonumber(i)] then ch = list[tonumber(i)] else can = true end',
    '        return true',
    '    end',
    `    AddHook(${L('text')}, hp, function(_, p) return on(p) end)`,
    `    local dlg = { ${L('set_default_color|`o')}, ${L('add_label_with_icon|big|`wPilih Script Bothax|left|32|')}, ${L('add_spacer|small|')}, ${L('add_textbox|`wUID `2')} .. uid .. ${L('`w memiliki beberapa script:|left|')}, ${L('add_spacer|small|')} }`,
    `    for i, nm in ipairs(list) do dlg[#dlg + 1] = ${L('add_button|pick_')} .. i .. ${L('|`2')} .. nm .. ${L('|noflags|0|0|')} end`,
    `    dlg[#dlg + 1] = ${L('add_spacer|small|')} dlg[#dlg + 1] = ${L('add_button|pick_cancel|`4Batal|noflags|0|0|')} dlg[#dlg + 1] = ${L('end_dialog|bh_lp|||')}`,
    `    SendVariantList({ [0] = ${L('OnDialogRequest')}, [1] = table.concat(dlg, ${L('\n')}) })`,
    '    local w = 0 while not ch and not can and w < 60000 do Sleep(100) w = w + 100 end',
    `    if type(RemoveHook) == ${L('function')} then pcall(RemoveHook, hp) end`,
    `    if can then return nil, ${L('dibatalkan')} end`,
    `    if not ch then return nil, ${L('timeout pilih script')} end`,
    '    return ch',
    'end',
    'local scr = CFG.script',
    `if not scr or scr == ${L('')} or scr == ${L('auto')} then`,
    `    local bd, er = req(${L('/api/scripts')}, ${L('_list')})`,
    `    if not bd then say(er, ${L('`4')}) return end`,
    `    if bd:sub(1, 3) ~= ${L('OK:')} then say(${L('format list salah')}, ${L('`4')}) return end`,
    '    local ls = {}',
    `    for it in bd:sub(4):gmatch(${L('([^,]+)')}) do local tr = it:match(${L('^%s*(.-)%s*$')}) if tr ~= ${L('')} then ls[#ls + 1] = tr end end`,
    `    if #ls == 0 then say(${L('ERROR:no_scripts')}, ${L('`4')}) return end`,
    `    if #ls == 1 then scr = ls[1] else local c, pe = pick(ls) if not c then say(pe, ${L('`4')}) return end scr = c end`,
    'end',
    `local src, err = req(${L('/api/verify')}, scr)`,
    `if not src then say(err, ${L('`4')}) return end`,
    `if not CFG.quiet then say(${L('ok — ')} .. #src .. ${L(' byte (')} .. scr .. ${L(')')}, ${L('`2')}) end`,
    'LICENSE_UID, LICENSE_SCRIPT = uid, scr',
    `local fn, lerr = load(src, ${L('@')} .. scr)`,
    `if not fn then say(${L('compile gagal: ')} .. tostring(lerr), ${L('`4')}) return end`,
    'local okRun, runErr = pcall(fn)',
    `if not okRun then say(${L('runtime error: ')} .. tostring(runErr), ${L('`4')}) end`,
  ];

  if (compact) {
    const minified = [...cfg, ...body].map((line) => line.trim()).join(' ');
    return [...hdr, minified].join('\n') + '\n';
  }
  return [...hdr, ...cfg, ...body].join('\n') + '\n';
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str), 'utf8').digest('hex');
}

function encryptStreamBytes(buf, keyHex, saltOffset) {
  const keyBytes = Array.from(Buffer.from(keyHex, 'utf8'));
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i++) {
    const k = keyBytes[i % keyBytes.length];
    out[i] = (buf[i] ^ k ^ ((i * 7 + saltOffset) & 0xff)) & 0xff;
  }
  return out;
}

/**
 * Mode 'obf_load': Enkripsi seluruh loader Bothax ke Base64 + key SHA-256 + load().
 */
function renderObfLoad(plainSource, seed) {
  const salt = sha256Hex('bh_load:' + seed).slice(0, 24);
  const keyHex = sha256Hex(salt);
  const offset = parseInt(keyHex.slice(0, 2), 16) % 251;
  const encBuf = encryptStreamBytes(Buffer.from(plainSource, 'utf8'), keyHex, offset);
  const b64 = encBuf.toString('base64');

  return [
    '-- Bothax Encrypted Loader (load + b64decode + sha256)',
    `local _S=${luaString(salt)}`,
    `local _P=${luaString(b64)}`,
    'local _K=sha256(_S)',
    'local _B=b64decode(_P)',
    'local _O,_N={},#_K',
    `for i=1,#_B do local k=string.byte(_K,((i-1)%_N)+1) _O[i]=string.char(string.byte(_B,i)~k~(((i-1)*7+${offset})&255)) end`,
    'local _F,_E=load(table.concat(_O),"@bh")',
    'if not _F then LogToConsole("`4[lisensi] load gagal: "..tostring(_E)) return end',
    '_F()',
  ].join('\n') + '\n';
}

/**
 * Mode 'obf_vm': Pecah loader ke beberapa chunk teracak, enkripsi per-chunk,
 * cek integritas sha256 sebelum load().
 */
function renderObfVm(plainSource, seed) {
  const digest = sha256Hex(plainSource);
  const masterSalt = sha256Hex('bh_vm:' + seed).slice(0, 16);
  const chunkCount = 6;
  const buf = Buffer.from(plainSource, 'utf8');
  const step = Math.ceil(buf.length / chunkCount);

  const chunks = [];
  for (let idx = 0; idx < chunkCount; idx++) {
    const slice = buf.subarray(idx * step, (idx + 1) * step);
    const cKey = sha256Hex(`${masterSalt}:${idx + 1}`);
    const off = parseInt(cKey.slice(0, 2), 16) % 241;
    const enc = encryptStreamBytes(slice, cKey, off);
    chunks.push({ origIdx: idx + 1, off, b64: enc.toString('base64') });
  }

  // Deterministic shuffle based on seed hash
  const orderHash = sha256Hex('order:' + seed);
  chunks.sort((a, b) => {
    const ha = orderHash.charCodeAt((a.origIdx * 3) % orderHash.length);
    const hb = orderHash.charCodeAt((b.origIdx * 3) % orderHash.length);
    return ha - hb || a.origIdx - b.origIdx;
  });

  const posMap = new Array(chunkCount);
  chunks.forEach((c, pos) => {
    posMap[c.origIdx - 1] = pos + 1;
  });

  const tableEntries = chunks.map((c) => `{${c.off},${luaString(c.b64)}}`).join(',');

  return [
    '-- Bothax VM-Chunked Loader (anti-tamper sha256 + load)',
    `local _M=${luaString(masterSalt)}`,
    `local _H=${luaString(digest)}`,
    `local _T={${tableEntries}}`,
    `local _I={${posMap.join(',')}}`,
    'local _R={}',
    'for idx=1,#_I do',
    '  local e=_T[_I[idx]]',
    '  local k=sha256(_M..":"..tostring(idx))',
    '  local b=b64decode(e[2])',
    '  local o,n,off={},#k,e[1]',
    '  for i=1,#b do local kb=string.byte(k,((i-1)%n)+1) o[i]=string.char(string.byte(b,i)~kb~(((i-1)*7+off)&255)) end',
    '  _R[idx]=table.concat(o)',
    'end',
    'local _SRC=table.concat(_R)',
    'if sha256(_SRC)~=_H then LogToConsole("`4[lisensi] loader corrupt / dimodifikasi") return end',
    'local _FN,_ER=load(_SRC,"@bh_vm")',
    'if not _FN then LogToConsole("`4[lisensi] vm load gagal: "..tostring(_ER)) return end',
    '_FN()',
  ].join('\n') + '\n';
}

function renderBothaxLoader({ mode, baseUrl, token, secret, script }) {
  const seed = `${baseUrl}|${token || secret || PLACEHOLDER}|${script}`;

  if (mode === 'full') {
    return buildBothaxBody({ baseUrl, token, secret, script, obfuscated: false, compact: false });
  }
  if (mode === 'mini') {
    return buildBothaxBody({ baseUrl, token, secret, script, obfuscated: false, compact: true });
  }
  if (mode === 'obf') {
    return buildBothaxBody({ baseUrl, token, secret, script, obfuscated: true, compact: true });
  }
  if (mode === 'obf_load') {
    const inner = prependLicenseNotice(
      buildBothaxBody({ baseUrl, token, secret, script, obfuscated: false, compact: true }),
      { script: `loader:${script}`, client: 'bothax' }
    );
    return renderObfLoad(inner, seed);
  }
  if (mode === 'obf_vm') {
    const inner = prependLicenseNotice(
      buildBothaxBody({ baseUrl, token, secret, script, obfuscated: true, compact: true }),
      { script: `loader:${script}`, client: 'bothax' }
    );
    return renderObfVm(inner, seed);
  }

  throw new Error('mode loader Bothax tidak valid');
}

module.exports = { renderBothaxLoader };
