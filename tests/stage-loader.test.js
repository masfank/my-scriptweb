'use strict';

/**
 * tests/stage-loader.test.js — Loader Publik → Loader Private → script.
 *
 * Bagian e2e menjalankan Lua asli (kalau `lua` 5.3+/5.4 tersedia) dengan
 * MakeRequest/RunThread palsu yang memanggil server sungguhan lewat curl.
 * Juga memastikan loader lama (secret global & token) tetap berfungsi.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const cryptoPayload = require('../utils/cryptoPayload');
const { renderPublicLoader } = require('../utils/stageLoader');
const { renderLoader } = require('../utils/loaderTemplate');

const ROOT = path.join(__dirname, '..');
const UID = '976115';
const OTHER_UID = '555555';
const SECRET = 'e'.repeat(64);
const STAGE_KEY = 'f'.repeat(64);
const PORT = 37000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;

const LUA = (() => {
  for (const bin of ['lua', 'lua5.4', 'lua54']) {
    const r = spawnSync(bin, ['-v'], { encoding: 'utf8' });
    if (r.status === 0 && /Lua 5\.[34]/.test(r.stdout + r.stderr)) return bin;
  }
  return null;
})();
const HAVE_CURL = true;

let tmpDir;
let dataDir;
let server;
let serverLog = '';

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-'));
  dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(path.join(dataDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'scripts', 'Alpha.lua'), 'STAGE_RESULT = "alpha:" .. tostring(LICENSE_UID)\n');
  fs.writeFileSync(path.join(dataDir, 'scripts', 'Beta.lua'), 'STAGE_RESULT = "beta"\n');
  /* loader mitra (Bothax) untuk cadangan */
  fs.writeFileSync(path.join(dataDir, 'scripts', 'Mitra-Loader.lua'), 'STAGE_RESULT = "loader-mitra:" .. tostring(GetLocal().userid)\n');
  /* script besar (≈200 KB) untuk memastikan base64 + dekripsi Lua lancar */
  fs.writeFileSync(
    path.join(dataDir, 'scripts', 'Big.lua'),
    '-- ' + 'x'.repeat(200000) + '\nSTAGE_RESULT = "big"\n'
  );
  const now = new Date().toISOString();
  const db = {
    whitelist: {
      [UID]: { status: 'active', scripts: ['Alpha'], note: 't', created_at: now, last_check: null, check_count: 0 },
      [OTHER_UID]: { status: 'active', scripts: ['Alpha', 'Big'], note: 't', created_at: now, last_check: null, check_count: 0 },
    },
    scripts: { Alpha: {}, Beta: {}, Big: {}, 'Mitra-Loader': { client: 'bothax', partner: 'mitra' } },
    admins: {},
    settings: {
      app_secret: SECRET,
      stage_key: STAGE_KEY,
      legacy_plaintext: false,
      partners: { mitra: { name: 'Mitra', enabled: true, client: 'bothax', uid_url: '', fallback: true, loader_script: 'Mitra-Loader', scripts: [], uids: {} } },
    },
    tokens: {},
    buyers: {},
    configs: {},
  };
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(db, null, 2));

  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      SESSION_SECRET: 'stage-test',
      ADMIN_PASSWORD: '',
      DISCORD_BOT_TOKEN: '',
      PUBLIC_BASE_URL: BASE,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));

  const deadline = Date.now() + 10000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) break;
    } catch {
      /* belum siap */
    }
    if (Date.now() > deadline) throw new Error('server tidak start:\n' + serverLog);
    await new Promise((r) => setTimeout(r, 100));
  }
});

after(() => {
  if (server) server.kill();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

function payload(uid, script, key, name = 'Tester') {
  const t = String(Math.floor(Date.now() / 1000));
  const n = String(Math.floor(Math.random() * 9e6) + 1e6);
  const mu = cryptoPayload.calcMathUid(uid, t);
  const d = cryptoPayload.encryptPayload(`${uid}:${script}:${t}:${n}:${mu}:${name}`, key, t, n);
  return { d, t, n };
}

function decodeB64(body, key, t, n) {
  assert.ok(body.startsWith('EB6:'), `body tak terduga: ${body.slice(0, 80)}`);
  const bytes = Buffer.from(body.slice(4), 'base64');
  const hex = bytes.toString('hex');
  return cryptoPayload.decryptPayload(hex, key, t, n);
}

async function getStage(uid, extra = '') {
  const p = payload(uid, '_stage', STAGE_KEY);
  const res = await fetch(`${BASE}/api/stage?d=${p.d}&t=${p.t}&n=${p.n}&client=cgt${extra}`);
  const body = await res.text();
  return { body, ...p };
}

test('stage key tidak bisa dipakai langsung ke /api/verify', async () => {
  const p = payload(UID, 'Alpha', STAGE_KEY);
  const res = await fetch(`${BASE}/api/verify?d=${p.d}&t=${p.t}&n=${p.n}`);
  const body = await res.text();
  assert.match(body, /^ERROR:/);
});

test('Loader Private: hanya berisi script milik UID dan tiket sekali pakai', async () => {
  const s = await getStage(UID);
  const priv = decodeB64(s.body, STAGE_KEY, s.t, s.n);
  assert.ok(priv.includes('/api/verify') === false, 'endpoint harus tersamar');
  assert.ok(!priv.includes('Beta'), 'script milik UID lain tidak boleh ikut');

  /* ambil tiket dari loader private lewat server: decode literal _D({...}) */
  const keyMatch = priv.match(/local _K = \{([\d,]+)\}/);
  const K = keyMatch[1].split(',').map(Number);
  const lits = [...priv.matchAll(/_D\(\{([\d,]+)\}\)/g)].map((m) =>
    Buffer.from(m[1].split(',').map((b, i) => Number(b) ^ K[i % K.length])).toString('utf8')
  );
  const ticketKey = lits.find((x) => /^[a-f0-9]{64}$/.test(x));
  const ticketId = lits.find((x) => /^[a-f0-9]{24}$/.test(x));
  assert.ok(ticketKey && ticketId);

  const verify = async (uid, script) => {
    const p = payload(uid, script, ticketKey);
    const res = await fetch(`${BASE}/api/verify?d=${p.d}&t=${p.t}&n=${p.n}&client=cgt`, {
      headers: { 'X-Stage-Ticket': ticketId },
    });
    return { body: await res.text(), ...p };
  };

  /* UID lain dengan tiket ini → ditolak */
  assert.equal((await verify(OTHER_UID, 'Alpha')).body, 'ERROR:stage_uid_mismatch');
  /* script yang bukan milik UID → ditolak */
  assert.equal((await verify(UID, 'Beta')).body, 'ERROR:script_mismatch');

  const ok = await verify(UID, 'Alpha');
  assert.match(decodeB64(ok.body, ticketKey, ok.t, ok.n), /STAGE_RESULT = "alpha:"/);
  /* satu retry boleh, setelah itu tiket hangus */
  const retry = await verify(UID, 'Alpha');
  assert.ok(retry.body.startsWith('EB6:'));
  assert.equal((await verify(UID, 'Alpha')).body, 'ERROR:stage_expired');
});

test('UID tidak terdaftar: Loader Private berisi pesan error, tanpa tiket', async () => {
  const s = await getStage('123456789');
  const priv = decodeB64(s.body, STAGE_KEY, s.t, s.n);
  assert.match(priv, /UID belum terdaftar/);
  assert.match(priv, /not_found/);
  assert.ok(!/X-Stage-Ticket/.test(priv));
});

test('loader lama (secret global) tetap jalan', async () => {
  const p = payload(UID, 'Alpha', SECRET);
  const res = await fetch(`${BASE}/api/verify?d=${p.d}&t=${p.t}&n=${p.n}`, {
    headers: { 'X-App-Secret': SECRET },
  });
  const body = await res.text();
  assert.ok(body.startsWith('ENC:'), body);
  assert.match(cryptoPayload.decryptPayload(body.slice(4), SECRET, p.t, p.n), /alpha/);
});

/* --------------------------------------------------------------------------
 * e2e Lua: jalankan loader asli dengan MakeRequest palsu (curl).
 * ------------------------------------------------------------------------ */

const HARNESS = `
local OUT = os.getenv("STAGE_OUT")
local DIR = os.getenv("STAGE_DIR")
local seq = 0
function LogToConsole(m) io.stderr:write(tostring(m), "\\n") end
function Sleep() end
function AddHook() end
function RemoveHook() end
function SendVariantList() end
function GetLocal() return { userid = tonumber(os.getenv("STAGE_UID")), name = "\`2Tester" } end
function MakeRequest(url, method, headers, content, timeout)
  -- Bothax: MakeRequest(url, headers, body, opts) — CGT: MakeRequest(url, method, headers, body, ms)
  if type(method) == "table" then headers = method end
  -- Request ditulis ke file lalu dikirim oleh helper Node (tanpa quoting shell).
  seq = seq + 1
  local req = DIR .. "/req" .. seq .. ".txt"
  local res = DIR .. "/res" .. seq .. ".txt"
  local f = assert(io.open(req, "wb"))
  f:write(url, "\\n")
  for k, v in pairs(headers or {}) do f:write(k, "\\t", v, "\\n") end
  f:close()
  os.execute('node "' .. os.getenv("STAGE_FETCH") .. '" "' .. req .. '" "' .. res .. '"')
  local r = io.open(res, "rb")
  if not r then return { status = 0, content = "" } end
  local all = r:read("a") r:close()
  local code, body = all:match("^(%d+)\\n(.*)$")
  return { status = tonumber(code) or 0, content = body or "" }
end
function RunThread(src, name)
  local env = setmetatable({}, { __index = _G, __newindex = _G })
  local fn, err = load(src, "@" .. tostring(name), "t", env)
  if not fn then error(err) end
  fn()
  return true
end
local f = assert(io.open(arg[1], "rb"))
local src = f:read("a") f:close()
assert(load(src, "@public"))()
local o = assert(io.open(OUT, "w"))
o:write(tostring(STAGE_RESULT)) o:close()
`;

const FETCH_HELPER = `
const fs = require('fs');
const [reqFile, resFile] = process.argv.slice(2);
const [url, ...lines] = fs.readFileSync(reqFile, 'utf8').split('\\n').filter(Boolean);
const headers = Object.fromEntries(lines.map((l) => l.split('\\t')));
fetch(url, { headers })
  .then(async (r) => fs.writeFileSync(resFile, r.status + '\\n' + (await r.text())))
  .catch(() => fs.writeFileSync(resFile, '0\\n'));
`;

function runLua(loaderSrc, uid) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-lua-'));
  const loaderFile = path.join(dir, 'loader.lua');
  const harnessFile = path.join(dir, 'harness.lua');
  const outFile = path.join(dir, 'out.txt');
  fs.writeFileSync(loaderFile, loaderSrc);
  fs.writeFileSync(harnessFile, HARNESS);
  const fetchFile = path.join(dir, 'fetch.js');
  fs.writeFileSync(fetchFile, FETCH_HELPER);
  const r = spawnSync(LUA, [harnessFile, loaderFile], {
    encoding: 'utf8',
    env: { ...process.env, STAGE_UID: uid, STAGE_OUT: outFile, STAGE_DIR: dir, STAGE_FETCH: fetchFile },
    timeout: 60000,
  });
  const out = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
  fs.rmSync(dir, { recursive: true, force: true });
  return { out, log: (r.stdout || '') + (r.stderr || '') };
}

test('e2e Lua: Loader Publik → Private → script jalan', { skip: !LUA || !HAVE_CURL }, () => {
  const loader = renderPublicLoader({ client: 'cgt', baseUrl: BASE, stageKey: STAGE_KEY });
  assert.ok(!loader.includes(SECRET), 'app_secret tidak boleh ada di loader publik');
  const r = runLua(loader, UID);
  assert.equal(r.out, `alpha:${UID}`, r.log);
});

test('e2e Lua: Loader Publik Compact (mini) → Private → script jalan & info error tetap ada', { skip: !LUA || !HAVE_CURL }, () => {
  const full = renderPublicLoader({ client: 'cgt', baseUrl: BASE, stageKey: STAGE_KEY, mode: 'full' });
  const mini = renderPublicLoader({ client: 'cgt', baseUrl: BASE, stageKey: STAGE_KEY, mode: 'mini' });
  assert.equal(mini.trim().split(/\r?\n/).length, 2, 'compact harus 2 baris (header + 1 baris kode)');
  assert.ok(mini.length < full.length, 'compact harus lebih pendek dari full');
  assert.ok(mini.includes('REASONS') && mini.includes('/help#') && mini.includes('/api/report'), 'info error harus tetap ada');

  const ok = runLua(mini, UID);
  assert.equal(ok.out, `alpha:${UID}`, ok.log);

  const err = runLua(mini, '424242');
  assert.equal(err.out, 'nil');
  assert.match(err.log, /UID ini belum masuk whitelist/, err.log);

  const bhMini = renderPublicLoader({ client: 'bothax', baseUrl: BASE, stageKey: STAGE_KEY, mode: 'mini' });
  assert.equal(bhMini.trim().split(/\r?\n/).length, 2);
  assert.equal(runLua(bhMini, '434343').out, 'loader-mitra:434343');
});

test('e2e Lua (Bothax): UID tak terdaftar → loader mitra dijalankan', { skip: !LUA }, () => {
  const loader = renderPublicLoader({ client: 'bothax', baseUrl: BASE, stageKey: STAGE_KEY });
  const r = runLua(loader, '434343');
  assert.equal(r.out, 'loader-mitra:434343', r.log);
});

test('e2e Lua: UID tak terdaftar → pesan error tampil di game', { skip: !LUA || !HAVE_CURL }, () => {
  const loader = renderPublicLoader({ client: 'cgt', baseUrl: BASE, stageKey: STAGE_KEY });
  const r = runLua(loader, '424242');
  assert.equal(r.out, 'nil');
  assert.match(r.log, /UID ini belum masuk whitelist/, r.log);
});

test('e2e Lua: script besar (base64) terdekripsi utuh', { skip: !LUA || !HAVE_CURL }, () => {
  const loader = renderPublicLoader({ client: 'cgt', baseUrl: BASE, stageKey: STAGE_KEY, script: 'Big' });
  const r = runLua(loader, OTHER_UID);
  assert.equal(r.out, 'big', r.log);
});

test('e2e Lua: loader lama (mini, secret) tetap jalan', { skip: !LUA || !HAVE_CURL }, () => {
  const loader = renderLoader({ client: 'cgt', mode: 'mini', baseUrl: BASE, secret: SECRET, script: 'Alpha' });
  const r = runLua(loader, UID);
  assert.equal(r.out, `alpha:${UID}`, r.log);
});

test('e2e Lua: loader lama (full loader.lua, secret, auto) tetap jalan', { skip: !LUA }, () => {
  const loader = renderLoader({ client: 'cgt', mode: 'full', baseUrl: BASE, secret: SECRET, script: 'auto' });
  const r = runLua(loader, UID);
  assert.equal(r.out, `alpha:${UID}`, r.log);
});

/* --------------------------------------------------------------------------
 * Loader Darurat
 * ------------------------------------------------------------------------ */

async function addEmergency(fields) {
  const dbFile = path.join(dataDir, 'db.json');
  const db = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  const id = 'abcdef0123456789';
  db.settings.emergency_loaders = {
    [id]: {
      uid: UID,
      key: 'd'.repeat(64),
      created: new Date().toISOString(),
      expires: new Date(Date.now() + 3600000).toISOString(),
      timeout: 60000,
      base: '',
      note: 'test',
      uses: 0,
      ...fields,
    },
  };
  fs.writeFileSync(dbFile, JSON.stringify(db, null, 2));
  return id;
}

test('e2e Lua: Loader Darurat jalan untuk UID-nya, ditolak untuk UID lain', { skip: !LUA }, async () => {
  const id = await addEmergency({});
  const loader = renderPublicLoader({
    client: 'cgt', baseUrl: BASE, stageKey: 'd'.repeat(64), timeout: 60000,
    emergencyId: id, emergencyUid: UID, expires: 'besok',
  });
  assert.match(loader, /LOADER DARURAT/);
  assert.equal(runLua(loader, UID).out, `alpha:${UID}`);

  const other = runLua(loader, OTHER_UID);
  assert.equal(other.out, 'nil');
  assert.match(other.log, /Loader ini hanya untuk satu UID/, other.log);
});

test('Loader Darurat kedaluwarsa ditolak', async () => {
  const id = await addEmergency({ expires: new Date(Date.now() - 1000).toISOString() });
  const p = payload(UID, '_stage', 'd'.repeat(64));
  const res = await fetch(`${BASE}/api/stage?d=${p.d}&t=${p.t}&n=${p.n}&client=cgt`, { headers: { 'X-Emergency-Id': id } });
  assert.equal(await res.text(), 'ERROR:emergency_expired');
});

test('/help publik menampilkan semua kode error tanpa kolom admin', async () => {
  const res = await fetch(`${BASE}/help`);
  assert.equal(res.status, 200);
  const html = await res.text();
  const { CATALOG } = require('../utils/errorCatalog');
  for (const code of Object.keys(CATALOG)) assert.ok(html.includes(`id="${code}"`), `help tanpa ${code}`);
  assert.ok(!html.includes('Perbaikan admin'));
  assert.ok(!html.includes('Alur loader'), '/help tidak menampilkan alur loader');
});
