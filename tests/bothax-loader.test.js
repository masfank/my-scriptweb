'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { renderLoader } = require('../utils/loaderTemplate');
const { inferScriptClient, normalizeClient, detectRequestClient } = require('../utils/scriptClient');
const cryptoPayload = require('../utils/cryptoPayload');

const TOKEN = 'a'.repeat(64);
const BASE_URL = 'https://panel.example.com';

test('scriptClient: inferScriptClient dan normalizeClient', () => {
  assert.equal(normalizeClient('BOTHAX'), 'bothax');
  assert.equal(normalizeClient('cgt'), 'cgt');
  assert.equal(normalizeClient('other'), null);

  assert.equal(inferScriptClient('PTHT-Bothax', null), 'bothax');
  assert.equal(inferScriptClient('PTHT-CGT', null), 'cgt');
  assert.equal(inferScriptClient('CustomScript', { client: 'bothax' }), 'bothax');

  const fakeReq = (q, hdrs) => ({
    query: q || {},
    get: (k) => (hdrs && hdrs[k.toLowerCase()]) || '',
  });
  assert.equal(detectRequestClient(fakeReq({ client: 'bothax' })), 'bothax');
  assert.equal(detectRequestClient(fakeReq({}, { 'user-agent': 'Bothax-License-Loader' })), 'bothax');
  assert.equal(detectRequestClient(fakeReq({}, { 'user-agent': 'CGT-License-Loader' })), 'cgt');
  assert.equal(detectRequestClient(fakeReq({}, {})), null);
});

test('Bothax loader full & mini memakai API Bothax (MakeRequest, load, pcall(fn), AddHook text)', () => {
  for (const mode of ['full', 'mini']) {
    const out = renderLoader({
      client: 'bothax',
      mode,
      baseUrl: BASE_URL,
      token: TOKEN,
      script: 'auto',
    });
    assert.ok(out.includes('Bothax-License-Loader'), `${mode}: missing Bothax User-Agent`);
    assert.ok(out.includes('client=bothax'), `${mode}: missing client=bothax query`);
    assert.ok(out.includes('load(src'), `${mode}: missing load(src)`);
    assert.ok(out.includes('pcall(fn)'), `${mode}: missing pcall(fn)`);
    assert.ok(!out.includes('RunThread(fn)'), `${mode}: should not wrap script in RunThread(fn)`);
    assert.ok(out.includes('AddHook("text"') || out.includes("AddHook('text'"), `${mode}: missing AddHook text`);
    assert.ok(!out.includes('OnDialogResult'), `${mode}: should not use CGT-only OnDialogResult`);
  }
});

test('Bothax loader obf_load bisa didekripsi balik menggunakan sha256 + base64', () => {
  const out = renderLoader({
    client: 'bothax',
    mode: 'obf_load',
    baseUrl: BASE_URL,
    token: TOKEN,
    script: 'PTHT-Bothax',
  });

  const saltMatch = out.match(/local _S="([^"]+)"/);
  const payMatch = out.match(/local _P="([^"]+)"/);
  const offMatch = out.match(/\+(\d+)\)&255/);
  assert.ok(saltMatch && payMatch && offMatch, 'stub obf_load tidak lengkap');

  const keyHex = crypto.createHash('sha256').update(saltMatch[1]).digest('hex');
  const encBuf = Buffer.from(payMatch[1], 'base64');
  const offset = Number(offMatch[1]);
  const keyBytes = Array.from(Buffer.from(keyHex, 'utf8'));
  const decBuf = Buffer.alloc(encBuf.length);
  for (let i = 0; i < encBuf.length; i++) {
    decBuf[i] = (encBuf[i] ^ keyBytes[i % keyBytes.length] ^ ((i * 7 + offset) & 0xff)) & 0xff;
  }
  const plain = decBuf.toString('utf8');
  assert.ok(plain.includes('Bothax-License-Loader'));
  assert.ok(plain.includes('load(src'));
  assert.ok(plain.includes('PTHT-Bothax'));
});

test('Bothax loader obf_vm: chunked decode + verifikasi sha256 cocok', () => {
  const out = renderLoader({
    client: 'bothax',
    mode: 'obf_vm',
    baseUrl: BASE_URL,
    token: TOKEN,
    script: 'auto',
  });

  const master = out.match(/local _M="([^"]+)"/)[1];
  const expectedHash = out.match(/local _H="([^"]+)"/)[1];
  const tableRaw = out.match(/local _T=\{(.+)\}\nlocal _I=\{/)[1];
  const orderRaw = out.match(/local _I=\{([0-9,]+)\}/)[1];

  const entries = [];
  for (const m of tableRaw.matchAll(/\{(\d+),"([^"]+)"\}/g)) {
    entries.push({ off: Number(m[1]), b64: m[2] });
  }
  const order = orderRaw.split(',').map(Number);

  const parts = [];
  for (let idx = 1; idx <= order.length; idx++) {
    const entry = entries[order[idx - 1] - 1];
    const kHex = crypto.createHash('sha256').update(`${master}:${idx}`).digest('hex');
    const kBytes = Array.from(Buffer.from(kHex, 'utf8'));
    const encBuf = Buffer.from(entry.b64, 'base64');
    const dec = Buffer.alloc(encBuf.length);
    for (let i = 0; i < encBuf.length; i++) {
      dec[i] = (encBuf[i] ^ kBytes[i % kBytes.length] ^ ((i * 7 + entry.off) & 0xff)) & 0xff;
    }
    parts.push(dec.toString('utf8'));
  }

  const reassembled = parts.join('');
  const actualHash = crypto.createHash('sha256').update(reassembled, 'utf8').digest('hex');
  assert.equal(actualHash, expectedHash);
  assert.ok(reassembled.includes('_0xD('));
});

test('/api/scripts memfilter script berdasarkan client (bothax vs cgt)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-filter-'));
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(path.join(dataDir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'scripts', 'PTHT-CGT.lua'), 'print("cgt")\n');
  fs.writeFileSync(path.join(dataDir, 'scripts', 'PTHT-Bothax.lua'), 'print("bothax")\n');

  const uid = '976115';
  const secret = 'test-secret-bothax-filter-0123456789';
  const db = {
    whitelist: {
      [uid]: {
        status: 'active',
        scripts: ['PTHT-CGT', 'PTHT-Bothax'],
        note: 'test',
        created_at: new Date().toISOString(),
        last_check: null,
        check_count: 0,
      },
    },
    scripts: {
      'PTHT-CGT': { client: 'cgt', version: '1.0.0' },
      'PTHT-Bothax': { client: 'bothax', version: '1.0.0' },
    },
    admins: {},
    settings: { app_secret: secret, legacy_plaintext: false },
    tokens: {},
    buyers: {},
    configs: {},
  };
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(db, null, 2));

  const port = 35000 + Math.floor(Math.random() * 2000);
  const proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      SESSION_SECRET: 'test-sess',
      ADMIN_PASSWORD: '',
      DISCORD_BOT_TOKEN: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 8000;
      (function poll() {
        fetch(`http://127.0.0.1:${port}/healthz`)
          .then((r) => (r.ok ? resolve() : Promise.reject()))
          .catch(() => (Date.now() > deadline ? reject(new Error('timeout')) : setTimeout(poll, 100)));
      })();
    });

    const queryList = async (clientParam, ua) => {
      const t = Math.floor(Date.now() / 1000);
      const n = String(Math.floor(Math.random() * 900000) + 100000);
      const mu = cryptoPayload.calcMathUid(uid, t);
      const hex = cryptoPayload.encryptPayload(`${uid}:_list:${t}:${n}:${mu}:Tester`, secret, t, n);
      const url = `http://127.0.0.1:${port}/api/scripts?d=${hex}&t=${t}&n=${n}${clientParam ? `&client=${clientParam}` : ''}`;
      const res = await fetch(url, { headers: { 'X-App-Secret': secret, 'User-Agent': ua } });
      const body = await res.text();
      assert.ok(body.startsWith('ENC:'), `unexpected body: ${body}`);
      return cryptoPayload.decryptPayload(body.slice(4), secret, t, n);
    };

    assert.equal(await queryList('bothax', 'Bothax-License-Loader'), 'OK:PTHT-Bothax');
    assert.equal(await queryList('cgt', 'CGT-License-Loader'), 'OK:PTHT-CGT');
    assert.equal(await queryList('', 'Custom-Client'), 'OK:PTHT-CGT,PTHT-Bothax');
  } finally {
    proc.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
