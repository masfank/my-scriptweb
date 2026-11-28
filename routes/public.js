'use strict';

const express = require('express');
const { verifyLimiter, reportLimiter, configLimiter } = require('../middleware/rateLimit');
const { verify, listScripts } = require('../controllers/verifyController');
const { save: saveConfig, get: getConfig } = require('../controllers/configController');
const { report } = require('../controllers/reportController');

const router = express.Router();

router.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Buyer-Token, X-App-Secret, X-Config-Key, User-Agent');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});

router.get('/healthz', (req, res) => {
  res.type('text/plain').send('ok');
});

router.get('/api/scripts', verifyLimiter, listScripts);
router.get('/api/verify', verifyLimiter, verify);
router.get('/api/report', reportLimiter, report);
router.post('/api/config', configLimiter, saveConfig);
router.get('/api/config', configLimiter, getConfig);
module.exports = router;
