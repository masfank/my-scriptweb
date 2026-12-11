'use strict';

/**
 * tests/clock-skew.test.js — cek jam device opsional (VMOS / VPhoneGaga).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('../utils/cryptoPayload');

const KEY = 'k'.repeat(64);

function payload(offsetSec) {
  const t = String(Math.floor(Date.now() / 1000) + offsetSec);
  const n = String(Math.floor(Math.random() * 9e6) + 1e6);
  const mu = cp.calcMathUid('123456', t);
  const d = cp.encryptPayload(`123456:Alpha:${t}:${n}:${mu}:Tester`, KEY, t, n);
  return { hex: d, timeVal: t, nonceVal: n, secretKey: KEY };
}

test('default: jam meleset berjam-jam tetap diterima', () => {
  for (const off of [-6 * 3600, -600, 600, 26 * 3600]) {
    const r = cp.verifyAndUnpackPayload(payload(off));
    assert.equal(r.ok, true, `offset ${off}: ${r.error}`);
  }
});

test('toleransi dinyalakan: di luar batas ditolak, di dalam batas diterima', () => {
  assert.equal(cp.verifyAndUnpackPayload({ ...payload(-600), maxSkewSec: 300 }).error, 'payload_expired');
  assert.equal(cp.verifyAndUnpackPayload({ ...payload(-200), maxSkewSec: 300 }).ok, true);
});

test('anti-replay tetap jalan walau jam tidak dicek', () => {
  const p = payload(-3600);
  assert.equal(cp.verifyAndUnpackPayload(p).ok, true);
  assert.equal(cp.verifyAndUnpackPayload(p).error, 'replay_detected');
});

test('maxSkewFrom: kosong / 0 / tidak valid = tidak dicek', () => {
  assert.equal(cp.maxSkewFrom({}), 0);
  assert.equal(cp.maxSkewFrom({ clock_skew_sec: 0 }), 0);
  assert.equal(cp.maxSkewFrom({ clock_skew_sec: 'x' }), 0);
  assert.equal(cp.maxSkewFrom({ clock_skew_sec: 300 }), 300);
});
