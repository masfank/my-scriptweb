'use strict';

/**
 * tests/partners.test.js — Mitra (daftar UID di GitHub/Pastebin) + command !error.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partners-'));
const dataDir = path.join(tmpDir, 'data');
process.env.DATA_DIR = dataDir;

const store = require('../db/store');
const partners = require('../utils/partners');
const cryptoPayload = require('../utils/cryptoPayload');
const errorHelp = require('../bot/errorHelp');

const ROOT = path.join(__dirname, '..');
const SECRET = 'e'.repeat(64);
const STAGE_KEY = 'f'.repeat(64);
const OWN_UID = '976115'; /* buyer panel ini, juga terdaftar di mitra */
const PARTNER_UID = '777777'; /* hanya di mitra */
const BANNED_UID = '888888'; /* di mitra, tapi dibanned di panel ini */
const EXPIRED_UID = '999999'; /* di mitra, sudah kedaluwarsa */
const PORT = 39000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;

let server;
let serverLog = '';

function writeDb() {
  const now = new Date().toISOString();
  fs.mkdirSync(path.join(dataDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'scripts', 'Alpha.lua'), 'STAGE_RESULT = "alpha"\n');
  fs.writeFileSync(path.join(dataDir, 'scripts', 'ZX-PNB.lua'), 'STAGE_RESULT = "zx-pnb"\n');
  fs.writeFileSync(path.join(dataDir, 'scripts', 'ZB-Loader.lua'), 'STAGE_RESULT = "loader-mitra-bothax"\n');
  const db = {
    whitelist: {
      [OWN_UID]: { status: 'active', scripts: ['Alpha'], note: 't', created_at: now, last_check: null, check_count: 0 },
      [BANNED_UID]: { status: 'banned', scripts: [], note: 't', created_at: now, last_check: null, check_count: 0 },
    },
    scripts: { Alpha: {}, 'ZX-PNB': { client: 'cgt', partner: 'zx' }, 'ZB-Loader': { client: 'bothax', partner: 'zb' } },
    admins: {},
    settings: {
      app_secret: SECRET,
      stage_key: STAGE_KEY,
      legacy_plaintext: false,
      partners: {
        zx: {
          name: 'ZX',
          enabled: true,
          client: 'cgt',
          uid_url: 'https://example.invalid/uids.txt',
          scripts: [{ name: 'ZX-PNB' }],
          interval_min: 120,
          synced_at: now,
          uids: {
            [OWN_UID]: {},
            [PARTNER_UID]: { name: 'Budi' },
            [BANNED_UID]: {},
            [EXPIRED_UID]: { expires: '2020-01-01T00:00:00.000Z' },
          },
        },
        /* mitra Bothax tanpa daftar UID: loader-nya jadi cadangan */
        zb: { name: 'ZB', enabled: true, client: 'bothax', uid_url: '', fallback: true, loader_script: 'ZB-Loader', scripts: [], uids: {} },
      },
    },
    tokens: {},
    buyers: {},
    configs: {},
  };
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(db, null, 2));
}

before(async () => {
  writeDb();
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: dataDir, SESSION_SECRET: 'p-test', ADMIN_PASSWORD: '', DISCORD_BOT_TOKEN: '', PUBLIC_BASE_URL: BASE },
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
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function payload(uid, script, key) {
  const t = String(Math.floor(Date.now() / 1000));
  const n = String(Math.floor(Math.random() * 9e6) + 1e6);
  const mu = cryptoPayload.calcMathUid(uid, t);
  const d = cryptoPayload.encryptPayload(`${uid}:${script}:${t}:${n}:${mu}:Tester`, key, t, n);
  return { d, t, n };
}

function decodeB64(body, key, t, n) {
  assert.ok(body.startsWith('EB6:'), `body tak terduga: ${body.slice(0, 80)}`);
  return cryptoPayload.decryptPayload(Buffer.from(body.slice(4), 'base64').toString('hex'), key, t, n);
}

async function stage(uid, client = 'cgt') {
  const p = payload(uid, '_stage', STAGE_KEY);
  /* IP publik beda per UID (meniru buyer sungguhan) */
  const ip = `203.0.${Number(uid.slice(-4)) % 250}.${(Number(uid.slice(-2)) % 250) + 1}`;
  const body = await (await fetch(`${BASE}/api/stage?d=${p.d}&t=${p.t}&n=${p.n}&client=${client}`, { headers: { 'CF-Connecting-IP': ip } })).text();
  const priv = decodeB64(body, STAGE_KEY, p.t, p.n);
  const keyMatch = priv.match(/local _K = \{([\d,]+)\}/);
  if (!keyMatch) return { priv };
  const K = keyMatch[1].split(',').map(Number);
  const lits = [...priv.matchAll(/_D\(\{([\d,]+)\}\)/g)].map((m) =>
    Buffer.from(m[1].split(',').map((b, i) => Number(b) ^ K[i % K.length])).toString('utf8')
  );
  return { priv, lits, ticketKey: lits.find((x) => /^[a-f0-9]{64}$/.test(x)), ticketId: lits.find((x) => /^[a-f0-9]{24}$/.test(x)) };
}

async function verify(s, uid, script) {
  const p = payload(uid, script, s.ticketKey);
  const res = await fetch(`${BASE}/api/verify?d=${p.d}&t=${p.t}&n=${p.n}&client=cgt`, { headers: { 'X-Stage-Ticket': s.ticketId } });
  const body = await res.text();
  return body.startsWith('EB6:') ? decodeB64(body, s.ticketKey, p.t, p.n) : body;
}

/* ------------------------------------------------------------ parsing */

test('parseUidList: teks, JSON, tabel Lua, kedaluwarsa & nonaktif', () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const txt = partners.parseUidList('-- daftar\n123456 Budi\n234567|2027-01-01\n345678 2025-01-01\n\n# komentar 999\nabc\n', now);
  assert.deepEqual(Object.keys(txt.uids).sort(), ['123456', '234567']);
  assert.equal(txt.uids['123456'].name, 'Budi');
  assert.equal(txt.stats.expired, 1);

  const arr = partners.parseUidList('["111111", 222222, {"uid": "333333", "expires": "2020-01-01"}, {"uid": 444444, "status": "banned"}]', now);
  assert.deepEqual(Object.keys(arr.uids).sort(), ['111111', '222222']);
  assert.equal(arr.stats.expired, 1);
  assert.equal(arr.stats.disabled, 1);

  const obj = partners.parseUidList('{"whitelist": {"555555": true, "666666": "2027-05-05", "777777": false, "888888": "Andi"}}', now);
  assert.deepEqual(Object.keys(obj.uids).sort(), ['555555', '666666', '888888']);
  assert.equal(obj.uids['888888'].name, 'Andi');
  assert.ok(obj.uids['666666'].expires.startsWith('2027-05-05'));

  const lua = partners.parseUidList('return {\n  "121212",\n  343434, -- buyer x\n}\n', now);
  assert.deepEqual(Object.keys(lua.uids).sort(), ['121212', '343434']);
});

test('normalizeUrl: link biasa Pastebin/GitHub jadi raw, http ditolak', () => {
  assert.equal(partners.normalizeUrl('https://pastebin.com/AbCd12'), 'https://pastebin.com/raw/AbCd12');
  assert.equal(partners.normalizeUrl('https://github.com/u/r/blob/main/data/uid.txt'), 'https://raw.githubusercontent.com/u/r/main/data/uid.txt');
  assert.equal(partners.normalizeUrl('https://gist.github.com/u/abc123'), 'https://gist.githubusercontent.com/u/abc123/raw');
  assert.equal(partners.normalizeUrl('http://pastebin.com/raw/x'), null);
  assert.equal(partners.normalizeUrl('bukan url'), null);
});

test('syncUids: sukses mengganti daftar, gagal/kosong/HTML mempertahankan daftar lama', async () => {
  const before = Object.keys(partners.get(await store.read(), 'zx').uids).length;
  const fail = await partners.syncUids('zx', { fetcher: async () => { throw new Error('HTTP 503'); } });
  assert.equal(fail.ok, false);
  let p = partners.get(await store.read(), 'zx');
  assert.equal(Object.keys(p.uids).length, before);
  assert.match(p.sync_error, /503/);

  const html = await partners.syncUids('zx', { fetcher: async () => '<!DOCTYPE html><html>login</html>' });
  assert.equal(html.ok, false);
  assert.match(html.error, /HTML/);

  const garbage = await partners.syncUids('zx', { fetcher: async () => 'tidak ada angka di sini' });
  assert.equal(garbage.ok, false);
  assert.equal(Object.keys(partners.get(await store.read(), 'zx').uids).length, before);

  const ok = await partners.syncUids('zx', { fetcher: async (url) => { assert.match(url, /^https:\/\//); return '111111\n222222\n'; } });
  assert.equal(ok.ok, true);
  p = partners.get(await store.read(), 'zx');
  assert.deepEqual(Object.keys(p.uids).sort(), ['111111', '222222']);
  assert.equal(p.sync_error, '');
  writeDb(); /* kembalikan data untuk test alur loader */
});

test('sanitizeConfig: validasi nama script, path, repo', () => {
  const good = partners.sanitizeConfig({ name: 'ZX', uid_url: 'https://pastebin.com/abc', scripts: 'ZX-Proxy=LOADER PROXY.lua\nZX-PNB', repo: 'https://github.com/o/r.git', enabled: '1' });
  assert.deepEqual(good.errors, []);
  assert.equal(good.config.repo, 'o/r');
  assert.equal(good.config.uid_url, 'https://pastebin.com/raw/abc');
  assert.deepEqual(good.config.scripts, [{ name: 'ZX-Proxy', path: 'LOADER PROXY.lua' }, { name: 'ZX-PNB' }]);

  const bad = partners.sanitizeConfig({ name: '', uid_url: 'http://x', scripts: '../evil\nA=../../etc' });
  assert.ok(bad.errors.length >= 3);
});

test('token GitHub: dari panel dipakai di header, tidak muncul di publicView, env jadi cadangan', async () => {
  await store.update((db) => {
    db.settings.partners.zx.token = 'github_pat_TESTTOKEN1234567890abcd';
    db.settings.partners.zx.uid_url = 'https://raw.githubusercontent.com/o/r/main/uid.txt';
  });
  let seen = null;
  await partners.syncUids('zx', { fetcher: async (url, headers) => { seen = headers; return '123456\n'; } });
  assert.equal(seen.Authorization, 'Bearer github_pat_TESTTOKEN1234567890abcd');

  const p = partners.get(await store.read(), 'zx');
  const view = partners.publicView(p);
  assert.equal(view.token, undefined);
  assert.equal(view.tokenHint, '••••abcd');
  assert.equal(partners.tokenSource(p), 'panel');

  /* token tidak dikirim ke host selain GitHub */
  await store.update((db) => { db.settings.partners.zx.uid_url = 'https://pastebin.com/raw/abc'; });
  await partners.syncUids('zx', { fetcher: async (url, headers) => { seen = headers; return '123456\n'; } });
  assert.equal(seen.Authorization, undefined);

  await store.update((db) => { delete db.settings.partners.zx.token; });
  process.env.PARTNER_ZX_TOKEN = 'ghp_fromenvfromenvfromenv1234';
  assert.equal(partners.tokenSource(partners.get(await store.read(), 'zx')), 'env');
  delete process.env.PARTNER_ZX_TOKEN;
  writeDb();
});

/* ------------------------------------------------------- alur loader */

test('UID hanya di mitra: Loader Publik → Private → script mitra', async () => {
  const s = await stage(PARTNER_UID);
  assert.ok(s.ticketId, 'harus dapat tiket:\n' + s.priv.slice(0, 300));
  assert.ok(s.lits.includes('ZX-PNB'));
  assert.ok(!s.lits.includes('Alpha'), 'script panel ini tidak boleh ikut');
  assert.match(await verify(s, PARTNER_UID, 'ZX-PNB'), /STAGE_RESULT = "zx-pnb"/);
});

test('UID di panel + mitra mendapat gabungan script', async () => {
  const s = await stage(OWN_UID);
  assert.ok(s.lits.includes('Alpha') && s.lits.includes('ZX-PNB'));
  assert.match(await verify(s, OWN_UID, 'ZX-PNB'), /zx-pnb/);
});

test('UID banned di panel tidak bisa memuat script mitra; kedaluwarsa = belum terdaftar', async () => {
  assert.match((await stage(BANNED_UID)).priv, /UID diblokir/);
  assert.match((await stage(EXPIRED_UID)).priv, /UID belum terdaftar/);
});

test('loader lama (secret) tidak mendapat akses mitra', async () => {
  const p = payload(PARTNER_UID, 'ZX-PNB', SECRET);
  const body = await (await fetch(`${BASE}/api/verify?d=${p.d}&t=${p.t}&n=${p.n}`, { headers: { 'X-App-Secret': SECRET } })).text();
  assert.equal(body, 'ERROR:not_found');
  /* buyer panel ini tetap jalan seperti biasa */
  const own = payload(OWN_UID, 'Alpha', SECRET);
  const ok = await (await fetch(`${BASE}/api/verify?d=${own.d}&t=${own.t}&n=${own.n}`, { headers: { 'X-App-Secret': SECRET } })).text();
  assert.ok(ok.startsWith('ENC:'), ok);
});

test('cadangan: UID tak terdaftar di Bothax langsung menjalankan loader mitra', async () => {
  const s = await stage('123123123', 'bothax');
  assert.equal(s.priv, 'STAGE_RESULT = "loader-mitra-bothax"\n');
  /* UID buyer panel ini yang tidak punya script Bothax juga diarahkan ke loader mitra */
  assert.match((await stage(OWN_UID, 'bothax')).priv, /loader-mitra-bothax/);
  /* client CGT tidak punya loader cadangan → pesan biasa */
  assert.match((await stage('123123123', 'cgt')).priv, /UID belum terdaftar/);
  /* buyer CGT panel ini tidak terpengaruh */
  assert.ok((await stage(OWN_UID, 'cgt')).ticketId);
  /* banned tetap banned */
  assert.match((await stage(BANNED_UID, 'bothax')).priv, /UID diblokir/);

  const logs = await store.readLogs(50);
  assert.ok(logs.some((l) => l.via === 'partner' && l.uid === '123123123' && /loader mitra: zb/.test(l.detail)));
});

test('cadangan mati / mitra nonaktif → kembali ke pesan "belum terdaftar"', async () => {
  await store.update((db) => { db.settings.partners.zb.fallback = false; });
  assert.match((await stage('123123124', 'bothax')).priv, /UID belum terdaftar/);
  await store.update((db) => { db.settings.partners.zb.fallback = true; db.settings.partners.zb.enabled = false; });
  assert.match((await stage('123123125', 'bothax')).priv, /UID belum terdaftar/);
  writeDb();
});

test('sanitizeConfig: mitra cukup loader + cadangan, tanpa daftar UID', () => {
  const r = partners.sanitizeConfig({ name: 'ZB', uid_url: '', loader_script: 'ZB-Loader', fallback: '1', enabled: '1' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.config.fallback, true);
  const bad = partners.sanitizeConfig({ name: 'ZB', fallback: '1' });
  assert.ok(bad.errors.some((e) => /loader mitra/.test(e)));
});

test('loaderWarnings mendeteksi token GitHub & XOR sederhana', () => {
  const w = partners.loaderWarnings('local asc = {1,2}\nCONFIG.GITHUB_TOKEN = "github_pat_' + 'A'.repeat(40) + '"');
  assert.equal(w.length, 2);
  assert.deepEqual(partners.loaderWarnings('print(1)'), []);
});

test('role Discord mitra: !add <uid> <role> → Loader Publik Bothax memberi loader mitra lewat tiket', async () => {
  const buyerQuota = require('../utils/buyerQuota');
  const ROLE = '900000000000000777';
  const BUYER = '222222222222222222';
  await store.update((db) => {
    db.settings.bot_config = { prefix: '!', role_scripts: [{ role_id: ROLE, label: 'AIO ZB', scripts: ['ZB-Loader'], max_uids: 1 }] };
    db.settings.partners.zb.fallback = false; /* pastikan lewat role, bukan cadangan */
  });
  /* sama seperti bot !add <uid> <role>: script diambil dari mapping role */
  const r = await buyerQuota.addBuyerUid({ uid: '456456', discordId: BUYER, requestedScripts: ['ZB-Loader'], requestedRoleIds: [ROLE], heldRoleIds: [ROLE] });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  const entry = (await store.read()).whitelist['456456'];
  assert.deepEqual(entry.scripts, ['ZB-Loader']);
  assert.deepEqual(entry.roles, [ROLE]);

  const s = await stage('456456', 'bothax');
  assert.ok(s.ticketId, s.priv.match(/notify\([^\n]*/) ? s.priv.match(/notify\([^\n]*/g).pop() : s.priv.slice(-300));
  assert.ok(s.lits.includes('ZB-Loader'));
  const p = payload('456456', 'ZB-Loader', s.ticketKey);
  const body = await (await fetch(`${BASE}/api/verify?d=${p.d}&t=${p.t}&n=${p.n}&client=bothax`, { headers: { 'X-Stage-Ticket': s.ticketId } })).text();
  assert.match(decodeB64(body, s.ticketKey, p.t, p.n), /loader-mitra-bothax/);
  writeDb();
});

test('IP tidak memblokir: satu IP dipakai banyak pemilik tetap jalan, hanya ditandai', async () => {
  const uids = ['600001', '600002', '600003'];
  await store.update((db) => {
    uids.forEach((u, i) => {
      db.whitelist[u] = { status: 'active', scripts: ['Alpha'], discord_id: `33333333333333333${i}`, note: '', created_at: new Date().toISOString(), last_check: null, check_count: 0 };
    });
  });
  for (const u of uids) {
    const p = payload(u, '_stage', STAGE_KEY);
    const body = await (await fetch(`${BASE}/api/stage?d=${p.d}&t=${p.t}&n=${p.n}&client=cgt`, { headers: { 'CF-Connecting-IP': '198.51.100.7' } })).text();
    const priv = decodeB64(body, STAGE_KEY, p.t, p.n);
    assert.ok(!/stage_ip_blocked/.test(priv), `UID ${u} diblokir IP`);
    assert.match(priv, /local _K = /, `UID ${u} harus dapat Loader Private`);
  }
  writeDb();
});

/* --------------------------------------------------------------- !error */

test('!error: daftar, kode, kata kunci, admin vs buyer', () => {
  const list = errorHelp.render('', { prefix: '!' });
  assert.equal(list.title, 'Jenis Error Loader');
  assert.ok(list.fields.some((f) => f.value.includes('`not_found`')));
  for (const f of list.fields) assert.ok(f.value.length <= 1024, `field ${f.name} > 1024`);

  const buyer = errorHelp.render('timeout', { prefix: '!', isAdmin: false, baseUrl: 'https://x.test' });
  assert.match(buyer.title, /transport/);
  assert.ok(buyer.fields.some((f) => f.name.includes('buyer')));
  assert.ok(!buyer.fields.some((f) => f.name.includes('admin')), 'buyer tidak melihat langkah admin');
  assert.ok(buyer.fields.some((f) => f.value === 'https://x.test/help#transport'));

  const admin = errorHelp.render('ERROR:banned', { prefix: '!', isAdmin: true });
  assert.match(admin.title, /banned/);
  assert.ok(admin.fields.some((f) => f.name.includes('admin')));

  assert.equal(errorHelp.render('zzzz').title, 'Error Tidak Dikenal');
});
