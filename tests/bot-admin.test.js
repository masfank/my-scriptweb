'use strict';

/**
 * tests/bot-admin.test.js — command admin bot dijalankan dengan objek Discord palsu.
 */

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-admin-'));
process.env.DATA_DIR = dataDir;

const store = require('../db/store');
const adminCommands = require('../bot/adminCommands');

const BUYER = '111111111111111111';
const NEW_OWNER = '333333333333333333';
const ROLE = '900000000000000001';
const roleScripts = [{ role_id: ROLE, label: 'PNB', scripts: ['PNB'], max_uids: 1 }];

before(() => {
  fs.mkdirSync(path.join(dataDir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'scripts', 'PNB.lua'), 'print(1)\n');
  const now = new Date().toISOString();
  fs.writeFileSync(
    path.join(dataDir, 'db.json'),
    JSON.stringify({
      whitelist: {
        1001: { status: 'active', scripts: ['PNB'], roles: [ROLE], discord_id: BUYER, note: 'x', created_at: now, last_check: null, check_count: 0, char_name: 'Budi' },
      },
      scripts: { PNB: {} },
      admins: {},
      settings: { bot_config: { role_scripts: roleScripts } },
      tokens: {},
      buyers: {},
      configs: { 1001: { PNB: { value: 'PNBCFG1;a=1', updated_at: now } } },
    })
  );
});

function ctx(args) {
  const replies = [];
  const role = { id: ROLE, name: 'PNB' };
  return {
    replies,
    message: { guild: { id: 'g', roles: { cache: new Map([[ROLE, role]]) } } },
    args,
    prefix: '!',
    roleScripts,
    defaultScripts: [],
    COLORS: { ok: 1, info: 2, warn: 3, err: 4 },
    replyEmbed: (m, color, title, desc, fields) => {
      replies.push({ color, title, desc: desc || '', fields: fields || [] });
      return null;
    },
    resolveRole: (g, token) => (/pnb/i.test(token) || token === ROLE ? role : null),
    resolveMember: async (g, token) => {
      const id = String(token).replace(/[<@!>]/g, '');
      return /^\d{15,22}$/.test(id) ? { id, user: { username: 'u' + id.slice(-3) }, roles: { cache: new Map() } } : null;
    },
  };
}

async function run(cmd, args) {
  const c = ctx(args);
  await adminCommands.run(cmd, c);
  return c.replies[0];
}

test('semua command terdaftar dan punya help', () => {
  const help = adminCommands.helpFields('!').map((f) => f.value).join('\n');
  for (const name of Object.keys(adminCommands.COMMANDS)) {
    assert.ok(help.includes(`!${name}`), `help tidak menyebut !${name}`);
  }
});

test('!uid menampilkan detail', async () => {
  const r = await run('uid', ['1001']);
  assert.equal(r.title, 'UID 1001');
  assert.ok(r.fields.some((f) => f.value.includes('PNB')));
});

test('!ban lalu !unban', async () => {
  assert.equal((await run('ban', ['1001', 'share', 'akun'])).title, 'UID Dibanned');
  assert.equal((await store.read()).whitelist['1001'].status, 'banned');
  assert.equal((await run('unban', ['1001'])).title, 'UID Dibuka');
  assert.equal((await store.read()).whitelist['1001'].status, 'active');
});

test('!moveuid memindahkan role & config', async () => {
  assert.equal((await run('moveuid', ['1001', '2002'])).title, 'UID Dipindah');
  const db = await store.read();
  assert.ok(!db.whitelist['1001']);
  assert.deepEqual(db.whitelist['2002'].roles, [ROLE]);
  assert.equal(db.configs['2002'].PNB.value, 'PNBCFG1;a=1');
});

test('!transfer dan !forceadd', async () => {
  await run('transfer', ['2002', `<@${NEW_OWNER}>`]);
  assert.equal((await store.read()).whitelist['2002'].discord_id, NEW_OWNER);
  const r = await run('forceadd', ['3003', `<@${BUYER}>`, 'PNB']);
  assert.equal(r.title, 'UID Didaftarkan (Admin)');
  assert.deepEqual((await store.read()).whitelist['3003'].scripts, ['PNB']);
});

test('!diag, !buyer, !stats, !recent, !failed, !find, !roles, !scripts, !logs tidak error', async () => {
  for (const [cmd, args] of [
    ['diag', ['3003']],
    ['diag', ['9999']],
    ['buyer', [`<@${BUYER}>`]],
    ['stats', []],
    ['recent', []],
    ['failed', []],
    ['find', ['Budi']],
    ['roles', []],
    ['scripts', []],
    ['logs', ['3003']],
    ['logs', [`<@${BUYER}>`]],
    ['note', ['3003', 'vip']],
    ['unbind', ['3003', 'PNB']],
    ['bind', ['3003', 'PNB']],
    ['banbuyer', [`<@${BUYER}>`]],
    ['unbanbuyer', [`<@${BUYER}>`]],
  ]) {
    const r = await run(cmd, args);
    assert.ok(r && r.title, `${cmd} tidak membalas`);
    assert.notEqual(r.title, 'Format Salah', `${cmd} ${args.join(' ')}: format salah`);
  }
});

test('!sync @buyer: buyer tanpa role (keluar server) → akses role dicabut; !sync tanpa @ butuh bot online', async () => {
  await store.update((db) => {
    db.whitelist['4004'] = { status: 'active', scripts: ['PNB'], roles: [ROLE], discord_id: '444444444444444444', note: '', created_at: new Date().toISOString(), last_check: null, check_count: 0 };
  });
  /* resolveMember palsu mengembalikan member tanpa role → role PNB dianggap hilang */
  const r = await run('sync', ['<@444444444444444444>']);
  assert.equal(r.title, 'Sinkron Role');
  assert.match(r.desc, /4004/);
  assert.deepEqual((await store.read()).whitelist['4004'].scripts, []);

  const all = await run('sync', []);
  assert.equal(all.title, 'Tidak Tersedia');
});
