'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CATALOG, ALIASES, lookup, classifyLog } = require('../utils/errorCatalog');
const { STAGE_ERRORS } = require('../utils/stageLoader');

test('setiap entri katalog lengkap', () => {
  for (const [code, e] of Object.entries(CATALOG)) {
    for (const k of ['title', 'stage', 'who', 'cause']) assert.ok(e[k], `${code}.${k}`);
    assert.ok(e.buyer.length > 0, `${code}.buyer`);
    assert.ok(e.admin.length > 0, `${code}.admin`);
  }
  for (const target of Object.values(ALIASES)) assert.ok(CATALOG[target], `alias ke ${target}`);
});

test('setiap kode yang dikirim server terdokumentasi', () => {
  const root = path.join(__dirname, '..');
  const src = ['controllers/stageController.js', 'controllers/verifyController.js', 'utils/cryptoPayload.js']
    .map((f) => fs.readFileSync(path.join(root, f), 'utf8'))
    .join('\n');
  const codes = new Set();
  for (const m of src.matchAll(/(?:fail|result:|error:)\s*\(?\s*'([a-z_]+)'/g)) codes.add(m[1]);
  for (const code of Object.keys(STAGE_ERRORS)) codes.add(code);
  codes.delete('ok');
  for (const code of codes) assert.ok(lookup(code), `kode "${code}" belum ada di errorCatalog`);
});

test('laporan device: status 0 = timeout, kode eksplisit dipakai apa adanya', () => {
  assert.equal(classifyLog({ result: 'client_init', detail: '0 tanpa keterangan' }).code, 'transport');
  assert.equal(classifyLog({ result: 'client_verify', detail: '200 not_found' }).code, 'not_found');
  assert.equal(classifyLog({ result: 'client_verify', detail: '502 Bad Gateway' }).code, 'http');
  assert.equal(classifyLog({ result: 'client_run', detail: '200 runtime' }).code, 'runtime');
  assert.equal(classifyLog({ result: 'ok' }), null);
});
