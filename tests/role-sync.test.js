'use strict';

/**
 * tests/role-sync.test.js — sinkron role Discord otomatis (bot/roleSync.js)
 * dengan objek Discord palsu.
 */

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'role-sync-'));
process.env.DATA_DIR = dataDir;

const store = require('../db/store');
const roleSync = require('../bot/roleSync');

const ROLE_PNB = '900000000000000001';
const ROLE_PTHT = '900000000000000002';
const BUYER = '111111111111111111';
const OTHER = '222222222222222222';

function seed(extra = {}) {
  fs.mkdirSync(path.join(dataDir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  const now = new Date().toISOString();
  const wl = (scripts, roles, owner) => ({ status: 'active', scripts, ...(roles ? { roles } : {}), discord_id: owner, note: '', created_at: now, last_check: null, check_count: 0 });
  fs.writeFileSync(
    path.join(dataDir, 'db.json'),
    JSON.stringify({
      whitelist: {
        1001: wl(['PNB'], [ROLE_PNB], BUYER),
        1002: wl(['PTHT', 'Bonus'], [ROLE_PTHT], BUYER),
        1003: wl(['PTHT'], null, BUYER), // UID lama: role hanya ditebak dari script
        2001: wl(['PNB'], [ROLE_PNB], OTHER),
        ...extra,
      },
      scripts: { PNB: {}, PTHT: {}, Bonus: {} },
      admins: {},
      settings: {
        bot_config: {
          default_scripts: ['Bonus'],
          role_scripts: [
            { role_id: ROLE_PNB, label: 'PNB', scripts: ['PNB'], max_uids: 2 },
            { role_id: ROLE_PTHT, label: 'PTHT', scripts: ['PTHT'], max_uids: 2 },
          ],
        },
      },
      tokens: {},
      buyers: {},
      configs: {},
    })
  );
}

function member(id, roles, extra = {}) {
  return { id, partial: false, user: { username: 'u' + id.slice(-3) }, roles: { cache: new Map(roles.map((r) => [r, { id: r }])) }, ...extra };
}

function fakeClient(guildMembers) {
  const guild = {
    id: 'g1',
    members: {
      fetch: async (id) => {
        if (id === undefined) return new Map(guildMembers.map((m) => [m.id, m]));
        const m = guildMembers.find((x) => x.id === id);
        if (!m) throw new Error('Unknown Member');
        return m;
      },
    },
  };
  return { user: { tag: 'bot#1' }, guilds: { cache: new Map([['g1', guild]]) } };
}

beforeEach(() => seed());

test('role PTHT dicabut di Discord → hanya script PTHT dilepas dari UID yang terikat', async () => {
  await roleSync.onMemberUpdate(member(BUYER, [ROLE_PNB, ROLE_PTHT]), member(BUYER, [ROLE_PNB]));
  const wl = (await store.read()).whitelist;
  assert.deepEqual(wl['1002'].scripts, ['Bonus'], 'script default tidak dicabut');
  assert.deepEqual(wl['1002'].roles, []);
  assert.deepEqual(wl['1001'].scripts, ['PNB'], 'role PNB tidak tersentuh');
  assert.deepEqual(wl['1003'].scripts, ['PTHT'], 'UID lama tanpa roles tidak dicabut otomatis');
  const ev = (await store.read()).settings.role_sync.events[0];
  assert.equal(ev.source, 'otomatis');
  assert.deepEqual(ev.uids, ['1002']);
  assert.deepEqual(ev.roles, ['PTHT']);
});

test('buyer keluar server → semua role ter-mapping dilepas', async () => {
  const m = member(BUYER, []);
  m.guild = { id: 'g1' };
  m.client = fakeClient([]);
  await roleSync.onMemberRemove(m);
  const wl = (await store.read()).whitelist;
  assert.deepEqual(wl['1001'].scripts, []);
  assert.deepEqual(wl['1002'].scripts, ['Bonus']);
  assert.deepEqual(wl['2001'].scripts, ['PNB'], 'buyer lain tidak tersentuh');
});

test('sinkron mati di pengaturan → event diabaikan', async () => {
  await store.update((db) => {
    db.settings.bot_config.auto_sync = false;
  });
  await roleSync.onMemberUpdate(member(BUYER, [ROLE_PNB, ROLE_PTHT]), member(BUYER, []));
  assert.deepEqual((await store.read()).whitelist['1001'].scripts, ['PNB']);
});

test('sweep: menangkap role yang hilang saat bot mati; manual bisa ikut UID lama', async () => {
  const client = fakeClient([member(BUYER, [ROLE_PNB]), member(OTHER, [ROLE_PNB])]);
  const r = await roleSync.sweep(client, { source: 'test' });
  assert.equal(r.ok, true);
  assert.equal(r.checked, 2);
  let wl = (await store.read()).whitelist;
  assert.deepEqual(wl['1002'].scripts, ['Bonus']);
  assert.deepEqual(wl['1003'].scripts, ['PTHT'], 'otomatis: UID lama tidak disentuh');

  const manual = await roleSync.sweep(client, { source: 'manual', force: true, explicitOnly: false });
  assert.equal(manual.ok, true);
  wl = (await store.read()).whitelist;
  assert.deepEqual(wl['1003'].scripts, [], 'manual: UID lama ikut dibersihkan');
  assert.equal((await store.read()).settings.role_sync.last_sweep.ok, true);
});

test('sweep dibatalkan kalau akan mencabut lebih dari separuh buyer (Discord bermasalah)', async () => {
  const extra = {};
  for (let i = 0; i < 4; i++) {
    extra[String(3000 + i)] = { status: 'active', scripts: ['PNB'], roles: [ROLE_PNB], discord_id: `33333333333333333${i}`, note: '', created_at: new Date().toISOString(), last_check: null, check_count: 0 };
  }
  seed(extra);
  /* Discord mengembalikan daftar member kosong */
  const r = await roleSync.sweep(fakeClient([]), { source: 'test' });
  assert.equal(r.ok, false);
  assert.match(r.message, /Dibatalkan/);
  assert.deepEqual((await store.read()).whitelist['3000'].scripts, ['PNB'], 'tidak ada yang dicabut');
});

test('sweep tanpa Server Members Intent → gagal dengan pesan jelas, data aman', async () => {
  const client = fakeClient([]);
  client.guilds.cache.get('g1').members.fetch = async () => {
    throw new Error('Used disallowed intents');
  };
  const r = await roleSync.sweep(client, { source: 'test' });
  assert.equal(r.ok, false);
  assert.match(r.message, /Server Members Intent/);
  assert.equal(roleSync._state.intent, false);
  assert.deepEqual((await store.read()).whitelist['1001'].scripts, ['PNB']);
});
