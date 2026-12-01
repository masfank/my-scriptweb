'use strict';

/**
 * tests/config-e2e.test.js — uji Save & Load Config untuk script nyata.
 *
 * Cakupan:
 *   1. POST /api/config + GET /api/verify memakai source PNBV1.lua & PTHT-v1.lua
 *      (config tersimpan harus masuk ke slot *_SAVED_CONFIG dan blok CGT_CFG_*).
 *   2. Kunci HMAC salah ditolak.
 *   3. Round-trip serializer/parser Lua asli (dijalankan dengan `lua` bila ada).
 *
 * Jalankan: npm test
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const cryptoPayload = require('../utils/cryptoPayload');

const UID = '976115';
const APP_SECRET = 'test-app-secret-0123456789abcdef';
const PORT = 33000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;

const PNB_FILE = fs.existsSync(path.join(ROOT, 'data/scripts/PNBV1-CGT.lua'))
  ? path.join(ROOT, 'data/scripts/PNBV1-CGT.lua')
  : path.join(ROOT, 'data/scripts/PNBV1.lua');
const PTHT_FILE = fs.existsSync(path.join(ROOT, 'data/scripts/PTHT-v1-BETA-CGT.lua'))
  ? path.join(ROOT, 'data/scripts/PTHT-v1-BETA-CGT.lua')
  : path.join(ROOT, 'data/scripts/PTHT-v1.lua');
const HAVE_SCRIPTS = fs.existsSync(PNB_FILE) && fs.existsSync(PTHT_FILE);

let tmpDir;
let dataDir;
let server;
let serverLog = '';

function writeDb() {
  const db = {
    whitelist: {
      [UID]: {
        status: 'active',
        scripts: ['PNBV1', 'PTHT-v1'],
        note: 'e2e',
        created_at: new Date().toISOString(),
        last_check: null,
        check_count: 0,
      },
    },
    scripts: { PNBV1: {}, 'PTHT-v1': {} },
    admins: {},
    settings: { app_secret: APP_SECRET, legacy_plaintext: false },
    tokens: {},
    buyers: {},
    configs: {},
  };
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(db, null, 2));
}

function configKey(script) {
  return crypto
    .createHmac('sha256', APP_SECRET)
    .update(`${UID}|${script}`)
    .digest('hex');
}

async function save(script, value, key = configKey(script)) {
  const body = new URLSearchParams({ uid: UID, script, config: value });
  const res = await fetch(`${BASE}/api/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Config-Key': key },
    body,
  });
  return res.text();
}

async function fetchSource(script) {
  const t = Math.floor(Date.now() / 1000);
  const n = crypto.randomBytes(8).toString('hex');
  const plain = [UID, script, t, n, cryptoPayload.calcMathUid(UID, t), 'E2E'].join(':');
  const hex = cryptoPayload.encryptPayload(plain, APP_SECRET, t, n);

  const res = await fetch(`${BASE}/api/verify?d=${hex}&t=${t}&n=${n}`);
  const body = await res.text();
  assert.ok(body.startsWith('ENC:'), `verify ${script} harus ENC, dapat: ${body.slice(0, 80)}`);
  const source = cryptoPayload.decryptPayload(body.slice(4), APP_SECRET, t, n);
  assert.ok(source, `dekripsi ${script} gagal`);
  return source;
}

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-e2e-'));
  dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(path.join(dataDir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });

  if (HAVE_SCRIPTS) {
    fs.copyFileSync(PNB_FILE, path.join(dataDir, 'scripts/PNBV1.lua'));
    fs.copyFileSync(PTHT_FILE, path.join(dataDir, 'scripts/PTHT-v1.lua'));
  }
  writeDb();

  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'development',
      TRUST_PROXY: '0',
      SESSION_SECRET: 'e2e-session-secret',
      DISCORD_BOT_TOKEN: '',
      DATA_DIR: dataDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => (serverLog += d.toString()));
  server.stderr.on('data', (d) => (serverLog += d.toString()));

  const deadline = Date.now() + 20000;
  for (;;) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.ok) break;
    } catch {
      /* belum siap */
    }
    if (Date.now() > deadline) throw new Error(`server tidak siap:\n${serverLog}`);
    await new Promise((r) => setTimeout(r, 200));
  }
});

after(() => {
  if (server && !server.killed) server.kill();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('PNBV1: save lalu load lewat verify', async (t) => {
  if (!HAVE_SCRIPTS) {
    t.skip('data/scripts/PNBV1.lua tidak ada');
    return;
  }
  const cfg = 'PNBCFG1;Posisi_x=321;Posisi_y=654;BreakMode=MNECK;UIScale=1.25';
  assert.equal(await save('PNBV1', cfg), 'OK:saved');

  const source = await fetchSource('PNBV1');
  assert.match(source, /CGT_CFG_URL = "http:\/\/127\.0\.0\.1:\d+\/api\/config"/);
  assert.match(source, new RegExp(`CGT_CFG_UID = "${UID}"`));
  assert.ok(
    source.includes(`local PNB_SAVED_CONFIG = ${JSON.stringify(cfg)}`),
    'config PNB tidak tersuntik ke slot'
  );
  assert.match(source, /local PNB_SAVED_CONFIG = "PNBCFG1;Posisi_x=321/);
});

test('GET /api/config mengembalikan config tersimpan', async (t) => {
  if (!HAVE_SCRIPTS) {
    t.skip('data/scripts/PNBV1.lua tidak ada');
    return;
  }
  const res = await fetch(`${BASE}/api/config?uid=${UID}&script=PNBV1`, {
    headers: { 'X-Config-Key': configKey('PNBV1') },
  });
  assert.equal(res.status, 200);
  assert.equal(
    await res.text(),
    'PNBCFG1;Posisi_x=321;Posisi_y=654;BreakMode=MNECK;UIScale=1.25'
  );
});

test('PTHT-v1: save lalu load lewat verify', async (t) => {
  if (!HAVE_SCRIPTS) {
    t.skip('data/scripts/PTHT-v1.lua tidak ada');
    return;
  }
  const cfg = 'PTHTCFG1;PT_Delay=77;Plant_Mode=horizontal;PTHT_Cycle_Max=3;PTHT_Start_Cycle=1';
  assert.equal(await save('PTHT-v1', cfg), 'OK:saved');

  const source = await fetchSource('PTHT-v1');
  assert.match(source, /CGT_CFG_URL = "http:\/\/127\.0\.0\.1:\d+\/api\/config"/);
  assert.ok(
    source.includes(`local PTHT_SAVED_CONFIG = ${JSON.stringify(cfg)}`),
    'config PTHT tidak tersuntik ke slot'
  );
});

test('kunci HMAC salah ditolak', async () => {
  const out = await save('PNBV1', 'PNBCFG1;Posisi_x=1', 'a'.repeat(64));
  assert.equal(out, 'ERROR:invalid_key');
});

test('serializer/parser Lua asli round-trip', (t) => {
  if (!HAVE_SCRIPTS) {
    t.skip('script sumber tidak ada');
    return;
  }
  const lua = spawnSync('lua', ['-v'], { encoding: 'utf8' });
  if (lua.error && lua.error.code === 'ENOENT') {
    t.skip('lua tidak terpasang di mesin ini');
    return;
  }

  const cases = [
    {
      file: 'PNBV1.lua',
      cut: '-- ============ tokenhook',
      prelude: '',
      code: `
local s = serializePnbConfig()
assert(s:sub(1, 8) == "PNBCFG1;", "prefix serialize PNB")
local parsed = parsePnbConfig(s)
assert(parsed and parsed.Posisi_x == Posisi_x, "round-trip PNB")
local ok, err = applyPnbConfig("PNBCFG1;Posisi_x=321;BreakMode=MNECK")
assert(ok, "apply PNB: " .. tostring(err))
assert(Posisi_x == 321 and BreakMode == "MNECK", "nilai PNB tidak diterapkan")
local bad, badErr = applyPnbConfig("PNBCFG1;Posisi_x=999999")
assert(bad == false and badErr ~= nil, "range PNB harus ditolak")
print("ROUNDTRIP_OK")
`,
    },
    {
      file: 'PTHT-v1.lua',
      cut: 'AddHook("OnVariant"',
      prelude: 'function SendPacket() end\nfunction LogToConsole() end\n',
      code: `
local s = serializePthtConfig()
assert(s:sub(1, 9) == "PTHTCFG1;", "prefix serialize PTHT")
local parsed = parsePthtConfig(s)
assert(parsed and parsed.PT_Delay == PT_Delay, "round-trip PTHT")
local ok, err = applyPthtConfig("PTHTCFG1;PT_Delay=77")
assert(ok, "apply PTHT: " .. tostring(err))
assert(PT_Delay == 77, "PT_Delay tidak diterapkan")
local bad, badErr = applyPthtConfig("PTHTCFG1;PTHT_Start_Cycle=5;PTHT_Cycle_Max=2")
assert(bad == false and badErr ~= nil, "start > max harus ditolak")
print("ROUNDTRIP_OK")
`,
    },
  ];

  for (const c of cases) {
    const srcPath = c.file === 'PNBV1.lua' ? PNB_FILE : c.file === 'PTHT-v1.lua' ? PTHT_FILE : path.join(ROOT, 'data/scripts', c.file);
    const src = fs.readFileSync(srcPath, 'utf8');
    const cutAt = src.indexOf(c.cut);
    assert.ok(cutAt > 0, `penanda potong tidak ditemukan di ${c.file}`);
    const harness = `${c.prelude}${src.slice(0, cutAt)}\n${c.code}`;
    const file = path.join(tmpDir, `harness-${c.file}`);
    fs.writeFileSync(file, harness);
    const run = spawnSync('lua', [file], { encoding: 'utf8' });
    assert.equal(
      run.status,
      0,
      `${c.file} harness gagal:\n${run.stdout || ''}\n${run.stderr || ''}`
    );
    assert.match(run.stdout, /ROUNDTRIP_OK/, `output harness ${c.file}`);
  }
});
