'use strict';

/**
 * tests/changelog.test.js — CHANGELOG.md harus bisa dibaca halaman panel.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const changelog = require('../utils/changelog');
const { _cmpVersion } = require('../controllers/changelogController');

test('CHANGELOG.md valid: rilis berurutan, tanggal & kategori dikenal', () => {
  const releases = changelog.parse(fs.readFileSync(changelog.FILE, 'utf8'));
  assert.ok(releases.length > 0, 'tidak ada rilis');
  for (let i = 0; i < releases.length; i++) {
    const r = releases[i];
    assert.match(r.version, /^\d+\.\d+\.\d+$/, `versi "${r.version}"`);
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(r.title, `v${r.version} tanpa judul`);
    assert.ok(r.sections.length > 0, `v${r.version} tanpa kategori`);
    for (const s of r.sections) {
      assert.notEqual(s.kind, 'other', `v${r.version}: kategori "${s.name}" tidak dikenal`);
      assert.ok(s.items.length > 0, `v${r.version}: kategori "${s.name}" kosong`);
    }
    if (i > 0) {
      assert.ok(_cmpVersion(releases[i - 1].version, r.version) > 0, `urutan versi salah di v${r.version}`);
      assert.ok(releases[i - 1].date >= r.date, `urutan tanggal salah di v${r.version}`);
    }
  }
});

test('inline: kode dan tebal jadi token, bukan HTML mentah', () => {
  assert.deepEqual(changelog.inline('pakai `<x>` dan **ini**'), [
    { t: 'text', v: 'pakai ' },
    { t: 'code', v: '<x>' },
    { t: 'text', v: ' dan ' },
    { t: 'bold', v: 'ini' },
  ]);
});

test('perbandingan versi', () => {
  assert.ok(_cmpVersion('3.0.0', '2.4.0') > 0);
  assert.ok(_cmpVersion('2.10.0', '2.9.1') > 0);
  assert.equal(_cmpVersion('1.0.0', '1.0.0'), 0);
});
