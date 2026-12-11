'use strict';

/**
 * tests/reset-password.test.js — db/reset-password.js hanya mengganti password_hash.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcryptjs');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'db', 'reset-password.js');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-pass-'));
  fs.writeFileSync(
    path.join(dir, 'db.json'),
    JSON.stringify({
      whitelist: {},
      scripts: {},
      admins: { boss: { password_hash: bcrypt.hashSync('lama123', 4), api_token: 'a'.repeat(64), role: 'admin', seen_version: '3.5.0' } },
      settings: {},
      tokens: {},
      buyers: {},
      configs: {},
    })
  );
  return dir;
}

function run(dir, args, input) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, input, encoding: 'utf8', env: { ...process.env, DATA_DIR: dir } });
}

test('ganti password: hanya password_hash berubah, api_token & role tetap', () => {
  const dir = setup();
  const r = run(dir, ['boss'], 'baru1234\nbaru1234\n');
  assert.equal(r.status, 0, r.stderr);
  const a = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8')).admins.boss;
  assert.ok(bcrypt.compareSync('baru1234', a.password_hash));
  assert.equal(a.api_token, 'a'.repeat(64));
  assert.equal(a.role, 'admin');
  assert.equal(a.seen_version, '3.5.0');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('password tidak sama / terlalu pendek / akun tidak ada → tidak ada yang diubah', () => {
  const dir = setup();
  assert.notEqual(run(dir, ['boss'], 'baru1234\nbeda1234\n').status, 0);
  assert.notEqual(run(dir, ['boss'], 'abc\nabc\n').status, 0);
  assert.notEqual(run(dir, ['siapa'], 'baru1234\nbaru1234\n').status, 0);
  const a = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8')).admins.boss;
  assert.ok(bcrypt.compareSync('lama123', a.password_hash));
  const list = run(dir, [], '');
  assert.match(list.stdout, /boss/);
  fs.rmSync(dir, { recursive: true, force: true });
});
