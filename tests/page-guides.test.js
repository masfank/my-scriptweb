'use strict';

/**
 * tests/page-guides.test.js — panduan per halaman untuk admin baru.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PAGES, TASKS } = require('../utils/pageGuides');

const VIEWS = path.join(__dirname, '..', 'views');

test('setiap guideKey yang dipakai view punya isi panduan', () => {
  const used = new Set();
  for (const file of fs.readdirSync(VIEWS).filter((f) => f.endsWith('.ejs'))) {
    const src = fs.readFileSync(path.join(VIEWS, file), 'utf8');
    for (const m of src.matchAll(/page_guide', \{ guideKey: '([a-z-]+)' \}/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 8, `baru ${used.size} halaman memakai panduan`);
  for (const key of used) assert.ok(PAGES[key], `panduan "${key}" belum ada di utils/pageGuides.js`);
});

test('isi panduan lengkap dan tidak kosong', () => {
  for (const [key, p] of Object.entries(PAGES)) {
    assert.ok(p.title && p.what, `${key}: title/what`);
    assert.ok(p.steps.length > 0, `${key}: steps`);
    for (const t of p.terms) assert.equal(t.length, 2, `${key}: term harus [istilah, arti]`);
  }
  for (const t of TASKS) assert.ok(t.q && t.a.length, 'task');
});
