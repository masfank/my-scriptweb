'use strict';

/**
 * tests/buyer-quota.test.js — kuota & binding role per UID.
 *
 * Regresi utama: buyer dengan 2 role yang baru mendaftarkan 1 UID tidak boleh
 * otomatis mendapat script dari kedua role di UID itu. Setiap role memakai
 * UID-nya sendiri, kecuali buyer sengaja mendaftarkan UID yang sama ke role kedua.
 */

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-test-'));
process.env.DATA_DIR = dataDir;

const store = require('../db/store');
const buyerQuota = require('../utils/buyerQuota');

const BUYER = '111111111111111111';
const OTHER = '222222222222222222';
const ROLE_PNB = '900000000000000001';
const ROLE_PTHT = '900000000000000002';

async function reset() {
  fs.mkdirSync(path.join(dataDir, 'scripts'), { recursive: true });
  for (const name of ['PNB', 'PTHT', 'Extra']) {
    fs.writeFileSync(path.join(dataDir, 'scripts', `${name}.lua`), `print("${name}")\n`);
  }
  const db = {
    whitelist: {},
    scripts: { PNB: {}, PTHT: {}, Extra: {} },
    admins: {},
    settings: {
      bot_config: {
        role_scripts: [
          { role_id: ROLE_PNB, label: 'PNB', scripts: ['PNB'], max_uids: 1 },
          { role_id: ROLE_PTHT, label: 'PTHT', scripts: ['PTHT'], max_uids: 1 },
        ],
      },
    },
    tokens: {},
    buyers: {},
    configs: {},
  };
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(db, null, 2));
}

function add(uid, roleId, extra = {}) {
  return buyerQuota.addBuyerUid({
    uid,
    discordId: BUYER,
    discordName: 'buyer',
    requestedScripts: roleId === ROLE_PNB ? ['PNB'] : ['PTHT'],
    requestedRoleIds: [roleId],
    heldRoleIds: [ROLE_PNB, ROLE_PTHT],
    ...extra,
  });
}

before(reset);

test('buyer 2 role: !add satu UID hanya mendapat script role yang dipilih', async () => {
  await reset();
  const res = await add('1001', ROLE_PNB);
  assert.equal(res.body.ok, true);

  const db = await store.read();
  assert.deepEqual(db.whitelist['1001'].scripts, ['PNB']);
  assert.deepEqual(db.whitelist['1001'].roles, [ROLE_PNB]);

  /* sinkronisasi saat admin memberi role tidak boleh menempel ke UID lain */
  const granted = await buyerQuota.grantRoleScriptsToUids({ discordId: BUYER, roleId: ROLE_PTHT });
  assert.equal(granted, 0);
  assert.deepEqual((await store.read()).whitelist['1001'].scripts, ['PNB']);
});

test('setiap role punya kuota UID sendiri, UID berbeda per role', async () => {
  await reset();
  assert.equal((await add('1001', ROLE_PNB)).body.ok, true);
  assert.equal((await add('2002', ROLE_PTHT)).body.ok, true);

  const db = await store.read();
  assert.deepEqual(db.whitelist['1001'].scripts, ['PNB']);
  assert.deepEqual(db.whitelist['2002'].scripts, ['PTHT']);

  /* kuota PNB penuh (1/1) → UID ketiga untuk PNB ditolak */
  const full = await add('3003', ROLE_PNB);
  assert.equal(full.body.ok, false);
  assert.equal(full.body.error, 'quota_exceeded');

  const info = await buyerQuota.getBuyerInfo(BUYER, [ROLE_PNB, ROLE_PTHT]);
  const pnb = info.body.quotas.find((q) => q.role_id === ROLE_PNB);
  const ptht = info.body.quotas.find((q) => q.role_id === ROLE_PTHT);
  assert.deepEqual([pnb.used, pnb.max, pnb.uids], [1, 1, ['1001']]);
  assert.deepEqual([ptht.used, ptht.max, ptht.uids], [1, 1, ['2002']]);
});

test('UID yang sama boleh didaftarkan ke role kedua secara sengaja', async () => {
  await reset();
  await add('1001', ROLE_PNB);
  const res = await add('1001', ROLE_PTHT);
  assert.equal(res.body.ok, true);
  const entry = (await store.read()).whitelist['1001'];
  assert.deepEqual(entry.scripts.sort(), ['PNB', 'PTHT']);
  assert.deepEqual(entry.roles.sort(), [ROLE_PNB, ROLE_PTHT].sort());
});

test('cabut role hanya melepas script role itu dan menyisakan script manual', async () => {
  await reset();
  await add('1001', ROLE_PNB);
  await add('1001', ROLE_PTHT);
  await store.update((db) => {
    db.whitelist['1001'].scripts.push('Extra');
  });

  const out = await buyerQuota.revokeRoleScriptsFromUids({ discordId: BUYER, roleId: ROLE_PTHT });
  assert.deepEqual(out.scripts, ['PTHT']);
  const entry = (await store.read()).whitelist['1001'];
  assert.deepEqual(entry.scripts.sort(), ['Extra', 'PNB']);
  assert.deepEqual(entry.roles, [ROLE_PNB]);
});

test('entri lama tanpa field roles tetap terhitung lewat script-nya', async () => {
  await reset();
  await store.update((db) => {
    db.whitelist['5005'] = {
      status: 'active',
      scripts: ['PTHT'],
      discord_id: BUYER,
      note: 'lama',
      created_at: new Date().toISOString(),
      last_check: null,
      check_count: 0,
    };
  });
  const info = await buyerQuota.getBuyerInfo(BUYER, [ROLE_PNB, ROLE_PTHT]);
  const ptht = info.body.quotas.find((q) => q.role_id === ROLE_PTHT);
  assert.deepEqual(ptht.uids, ['5005']);

  /* PTHT sudah penuh oleh entri lama, PNB masih kosong */
  assert.equal((await add('6006', ROLE_PTHT)).body.ok, false);
  assert.equal((await add('6006', ROLE_PNB)).body.ok, true);
});

test('admin bind/unbind dan transfer kepemilikan dengan force', async () => {
  await reset();
  await add('1001', ROLE_PNB);
  const bound = await buyerQuota.bindRoleToUid({ uid: '1001', roleId: ROLE_PTHT });
  assert.equal(bound.ok, true);
  assert.deepEqual((await store.read()).whitelist['1001'].scripts.sort(), ['PNB', 'PTHT']);

  const unbound = await buyerQuota.unbindRoleFromUid({ uid: '1001', roleId: ROLE_PTHT });
  assert.equal(unbound.ok, true);
  assert.deepEqual((await store.read()).whitelist['1001'].scripts, ['PNB']);

  const taken = await buyerQuota.addBuyerUid({
    uid: '1001',
    discordId: OTHER,
    requestedScripts: ['PTHT'],
    requestedRoleIds: [ROLE_PTHT],
  });
  assert.equal(taken.body.error, 'uid_taken');

  const moved = await buyerQuota.addBuyerUid({
    uid: '1001',
    discordId: OTHER,
    requestedScripts: ['PTHT'],
    requestedRoleIds: [ROLE_PTHT],
    force: true,
  });
  assert.equal(moved.body.ok, true);
  const entry = (await store.read()).whitelist['1001'];
  assert.equal(entry.discord_id, OTHER);
  assert.deepEqual(entry.scripts, ['PTHT']);
});

test('!myuid: UID yang memegang loader mitra (ditambah lewat panel) tetap tampil dengan role mitra', async () => {
  const ROLE_MITRA = '900000000000000009';
  await store.update((db) => {
    db.settings.bot_config.role_scripts.push({ role_id: ROLE_MITRA, label: 'PNB BOTHEX', scripts: ['zx-loader'], max_uids: 1 });
    db.scripts['zx-loader'] = { client: 'bothax', partner: 'zx' };
    db.settings.partners = { zx: { name: 'ZX', loader_script: 'zx-loader', scripts: [], uids: {} } };
    /* entri lama tanpa field roles, script ditambahkan manual di panel */
    db.whitelist['5005'] = { status: 'active', scripts: ['zx-loader'], discord_id: BUYER, note: '', created_at: new Date().toISOString(), last_check: null, check_count: 0 };
  });
  /* buyer hanya memegang role PNB di Discord: role mitra tetap ditampilkan karena terikat ke UID */
  const r = await buyerQuota.getBuyerInfo(BUYER, [ROLE_PNB], { includeBound: true });
  const q = r.body.quotas.find((x) => x.role_id === ROLE_MITRA);
  assert.ok(q, 'role mitra harus muncul di kuota');
  assert.equal(q.partner, 'zx');
  assert.deepEqual(q.uids, ['5005']);
  const u = r.body.uids.find((x) => x.uid === '5005');
  assert.deepEqual(u.roles.map((x) => x.label), ['PNB BOTHEX']);
  assert.deepEqual(u.partnerScripts, ['zx-loader']);
  /* tanpa includeBound (pemanggil lama) perilaku tetap sama */
  const old = await buyerQuota.getBuyerInfo(BUYER, [ROLE_PNB]);
  assert.ok(!old.body.quotas.some((x) => x.role_id === ROLE_MITRA));
});
