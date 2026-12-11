'use strict';

const rateLimit = require('express-rate-limit');

/* 20 verify / menit / IP. Buyer di belakang NAT berbagi kuota — lihat README. */
const verifyLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).type('text/plain').send('ERROR:rate_limited');
  },
});

/* 10 percobaan login / 15 menit / IP. */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).type('text/plain').send('Terlalu banyak percobaan login. Coba lagi nanti.');
  },
});

/* Laporan gagal dari loader di sisi buyer. Longgar: buyer di belakang NAT
 * berbagi IP, dan satu run bisa melapor sekali per tahap. */
const reportLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).type('text/plain').send('ERROR:rate_limited');
  },
});

/* Save config dari skrip buyer. Satu save = satu tulis db.json. */
const configLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).type('text/plain').send('ERROR:rate_limited');
  },
});

/* Halaman portal buyer (/buyer). */
const buyerLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).type('text/plain').send('Terlalu banyak permintaan. Coba lagi sebentar.');
  },
});

/* Loader Publik → Private. Per IP; batas per UID ada di utils/stageSession. */
const stageLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).type('text/plain').send('ERROR:rate_limited');
  },
});

module.exports = { stageLimiter, verifyLimiter, loginLimiter, reportLimiter, configLimiter, buyerLimiter };
