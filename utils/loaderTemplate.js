'use strict';

/**
 * utils/loaderTemplate.js — satu sumber kebenaran untuk loader yang diunduh buyer.
 *
 * Sumber aslinya `loader.lua` di root repo. Generator panel tidak menyimpan salinan
 * logika sendiri: ia hanya mengganti blok `local CFG = { … }` dengan konfigurasi
 * buyer (baseUrl, token/secret, script). Dengan begitu loader yang diunduh dari
 * panel selalu identik dengan loader yang diuji di repo — tidak ada versi kedua
 * yang bisa basi.
 */

const fs = require('fs');
const path = require('path');
const { renderBothaxLoader } = require('./bothaxLoader');
const { normalizeClient } = require('./scriptClient');

const SOURCE_FILE = path.join(__dirname, '..', 'loader.lua');
const CFG_RE = /local CFG = \{[\s\S]*?\n\}/;
const TOKEN_RE = /^[a-f0-9]{64}$/i;
const BASE_RE = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9._~/-]*)?$/;
const SCRIPT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PLACEHOLDER = 'TOKEN_DARI_PANEL_ADMIN';

function luaString(value) {
  // JSON string literal valid di Lua (escape " dan \ sama).
  return JSON.stringify(String(value));
}

function deterministicKey(seed) {
  let h = 2166136261;
  const s = String(seed || 'cgt');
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

function cfgBlock({ baseUrl, token, secret, script, obfuscated }) {
  const key = obfuscated ? deterministicKey(baseUrl) : null;
  const lit = (value) => (obfuscated ? xorBytes(value, key) : luaString(value));
  const lines = ['local CFG = {'];

  lines.push(`    baseUrl = ${lit(baseUrl)},`);
  if (secret) {
    lines.push('    token   = "",');
    lines.push(`    secret  = ${lit(secret)},`);
  } else {
    lines.push(`    token   = ${lit(token || PLACEHOLDER)},`);
    lines.push('    secret  = "",');
  }
  lines.push(`    script  = ${lit(script)},`);
  lines.push('    timeout = 30000,');
  lines.push('    quiet   = false,');
  lines.push('    debug   = false,');
  lines.push('    report  = true,');
  lines.push('    legacy  = true,');
  lines.push('}');

  if (!obfuscated) return lines.join('\n');

  return [
    '-- DONT EDIT',
    'local _0xK={' + key.join(',') + '}',
    'local function _0xD(t) local r={} for i=1,#t do r[i]=string.char(t[i]~_0xK[((i-1)%#_0xK)+1]) end return table.concat(r) end',
    ...lines,
  ].join('\n');
}

function miniLoader({ baseUrl, token, secret, script, obfuscated }) {
  const key = obfuscated ? deterministicKey(baseUrl) : null;
  const L = (value) => (obfuscated ? xorBytes(value, key) : luaString(value));

  const hdr = obfuscated
    ? [
        '-- DONT EDIT',
        'local _0xK={' + key.join(',') + '}',
        'local function _0xD(t) local r={} for i=1,#t do r[i]=string.char(t[i]~_0xK[((i-1)%#_0xK)+1]) end return table.concat(r) end',
      ]
    : [];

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
    `local B = tostring(CFG.baseUrl or ${L('') }):gsub(${L('/+$')}, ${L('')})`,
    `if not B:match(${L('^%a[%w+.-]*://')}) then B = ${L('https://')} .. B end`,
    `if not (B:match(${L('^https://')}) or B:match(${L('^http://localhost[:/]')}) or B:match(${L('^http://localhost$')}) or B:match(${L('^http://127%.0%.0%.1[:/]')}) or B:match(${L('^http://127%.0%.0%.1$')})) then`,
    `    say(${L('baseUrl harus https://')}, ${L('`4')}) return`,
    'end',
    'local ok, me = pcall(GetLocal)',
    `if not ok or type(me) ~= ${L('table')} then say(${L('GetLocal gagal: ')} .. tostring(me), ${L('`4')}) return end`,
    'local uid = me.userid or me.userID',
    `if uid == nil or uid == -1 then say(${L('UID tidak terbaca (belum masuk world)')}, ${L('`4')}) return end`,
    'uid = tostring(uid)',
    `if uid == ${L('-1')} or not uid:match(${L('^%d+$')}) then say(${L('UID tidak valid: ')} .. uid, ${L('`4')}) return end`,
    'local cn = me.name',
    `if (not cn or cn == ${L('')}) and type(Client) == ${L('table')} and type(Client.GetLocalState) == ${L('function')} then`,
    `    local o, st = pcall(Client.GetLocalState) if o and type(st) == ${L('table')} and st.name and st.name ~= ${L('')} then cn = st.name end`,
    'end',
    `if (not cn or cn == ${L('')}) and me.netid and me.netid ~= -1 and type(GetPlayer) == ${L('function')} then`,
    `    local o, pl = pcall(GetPlayer, me.netid) if o and type(pl) == ${L('table')} and pl.name and pl.name ~= ${L('')} then cn = pl.name end`,
    'end',
    `cn = tostring(cn or ${L('')}):gsub(${L('`.')}, ${L('')}):gsub(${L('^%s*(.-)%s*$')}, ${L('%1')})`,
    `local sec = (CFG.token and CFG.token ~= ${L('')} and CFG.token ~= ${L(PLACEHOLDER)}) and CFG.token or (CFG.secret or ${L('')})`,
    `local hdr = { [${L('User-Agent')}] = ${L('CGT-License-Loader')} }`,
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
    `    local okr, r = pcall(MakeRequest, B .. ep .. ${L('?d=')} .. d .. ${L('&t=')} .. t .. ${L('&n=')} .. n, ${L('GET')}, hdr, ${L('')}, CFG.timeout or 10000)`,
    `    if not okr or type(r) ~= ${L('table')} then return nil, ${L('request gagal')} end`,
    `    local st, bd = tonumber(r.status) or 0, tostring(r.content or ${L('')})`,
    `    if st == 0 then return nil, tostring(r.errorMessage or r.error or ${L('koneksi gagal')}) end`,
    `    if st ~= 200 then return nil, ${L('HTTP ')} .. st end`,
    `    if bd == ${L('')} then return nil, ${L('body kosong')} end`,
    `    if bd:sub(1, 4) == ${L('ENC:')} then bd = dec(bd:sub(5), t, n) if not bd then return nil, ${L('dekripsi gagal')} end end`,
    `    if bd:sub(1, 6) == ${L('ERROR:')} then return nil, bd end`,
    '    return bd',
    'end',
    'local function pick(list)',
    '    local ch, can = nil, false',
    `    local hd, hp = ${L('cgt_lp_d')}, ${L('cgt_lp_p')}`,
    '    local function on(tx)',
    `        if ch or can or type(tx) ~= ${L('string')} or not tx:find(${L('cgt_lp')}, 1, true) then return false end`,
    `        local i = tx:match(${L('buttonClicked|pick_(%d+)')})`,
    '        if i and list[tonumber(i)] then ch = list[tonumber(i)] else can = true end',
    '        return true',
    '    end',
    `    AddHook(${L('OnDialogResult')}, hd, on)`,
    `    AddHook(${L('OnSendPacket')}, hp, function(_, p) return on(p) end)`,
    `    local dlg = { ${L('set_default_color|`o')}, ${L('add_label_with_icon|big|`wPilih Script|left|32|')}, ${L('add_spacer|small|')}, ${L('add_textbox|`wUID `2')} .. uid .. ${L('`w memiliki beberapa script:|left|')}, ${L('add_spacer|small|')} }`,
    `    for i, nm in ipairs(list) do dlg[#dlg + 1] = ${L('add_button|pick_')} .. i .. ${L('|`2')} .. nm .. ${L('|noflags|0|0|')} end`,
    `    dlg[#dlg + 1] = ${L('add_spacer|small|')} dlg[#dlg + 1] = ${L('add_button|pick_cancel|`4Batal|noflags|0|0|')} dlg[#dlg + 1] = ${L('end_dialog|cgt_lp|||')}`,
    `    SendVariantList({ [0] = ${L('OnDialogRequest')}, [1] = table.concat(dlg, ${L('\n')}) })`,
    '    local w = 0 while not ch and not can and w < 60000 do Sleep(100) w = w + 100 end',
    `    if type(RemoveHook) == ${L('function')} then pcall(RemoveHook, hd) pcall(RemoveHook, hp) end`,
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
    '    if #ls == 1 then scr = ls[1] else local c, pe = pick(ls) if not c then say(pe, ' + L('`4') + ') return end scr = c end',
    'end',
    `local src, err = req(${L('/api/verify')}, scr)`,
    `if not src then say(err, ${L('`4')}) return end`,
    `if not CFG.quiet then say(${L('ok — ')} .. #src .. ${L(' byte (')} .. scr .. ${L(')')}, ${L('`2')}) end`,
    'LICENSE_UID, LICENSE_SCRIPT = uid, scr',
    `if type(RunThread) ~= ${L('function')} then say(${L('RunThread tidak tersedia (butuh CGT v1.5.1+)')}, ${L('`4')}) return end`,
    'local okr, q = pcall(RunThread, src, scr)',
    `if not (okr and q) then say(${L('RunThread menolak ')} .. scr, ${L('`4')}) end`,
  ];

  if (!obfuscated) {
    return [...cfg, ...body].join('\n') + '\n';
  }

  // Minify compactly for obfuscated output (collapse leading spaces, join lines with single space)
  const minified = [...cfg, ...body].map((line) => line.trim()).join(' ');
  return [...hdr, minified].join('\n') + '\n';
}

function templateSource() {
  const raw = fs.readFileSync(SOURCE_FILE, 'utf8');
  if (!CFG_RE.test(raw)) {
    throw new Error('blok "local CFG = { … }" tidak ditemukan di loader.lua');
  }
  return raw.replace(/\r\n/g, '\n');
}

/**
 * renderLoader({ client, mode, baseUrl, token, secret, script })
 *   client: 'cgt' (default) | 'bothax'
 *   mode: 'full' (default) | 'mini' | 'cfg' | 'obf' | 'obf_load' | 'obf_vm'
 * Throws on invalid input so callers can turn it into HTTP 400.
 */
function renderLoader(options) {
  const client = normalizeClient(options.client) || 'cgt';
  const allowedModes = client === 'bothax'
    ? ['full', 'mini', 'cfg', 'obf', 'obf_load', 'obf_vm']
    : ['full', 'mini', 'cfg', 'obf'];
  const mode = allowedModes.includes(options.mode) ? options.mode : 'full';
  const baseUrl = String(options.baseUrl || '').trim().replace(/\/+$/, '');
  if (!BASE_RE.test(baseUrl)) throw new Error('baseUrl tidak valid');

  const script = String(options.script || 'auto').trim() || 'auto';
  if (script !== 'auto' && !SCRIPT_RE.test(script)) throw new Error('nama script tidak valid');

  const token = String(options.token || '').trim();
  if (token && !TOKEN_RE.test(token)) throw new Error('token harus 64 hex');

  const secret = String(options.secret || '').trim();
  if (secret && !TOKEN_RE.test(secret)) throw new Error('secret harus 64 hex');

  if (mode === 'cfg') {
    return cfgBlock({ baseUrl, token, secret, script, obfuscated: false }) + '\n';
  }

  if (client === 'bothax') {
    return renderBothaxLoader({ mode, baseUrl, token, secret, script });
  }

  if (mode === 'mini' || mode === 'obf') {
    return miniLoader({ baseUrl, token, secret, script, obfuscated: mode === 'obf' });
  }

  const block = cfgBlock({ baseUrl, token, secret, script, obfuscated: false });
  return templateSource().replace(CFG_RE, block);
}

module.exports = { renderLoader, PLACEHOLDER };
