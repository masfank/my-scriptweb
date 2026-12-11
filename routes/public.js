'use strict';

const express = require('express');
const { verifyLimiter, reportLimiter, configLimiter, stageLimiter } = require('../middleware/rateLimit');
const { verify, listScripts } = require('../controllers/verifyController');
const { save: saveConfig, get: getConfig } = require('../controllers/configController');
const { report } = require('../controllers/reportController');
const { stage, stageScripts, stageScript } = require('../controllers/stageController');
const gzipText = require('../middleware/gzipText');

const router = express.Router();

router.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Buyer-Token, X-App-Secret, X-Config-Key, X-Stage-Ticket, X-Stage-Key, X-Emergency-Id, X-Client, User-Agent');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});

router.get('/help', require('../controllers/loaderPrivateController').publicHelp);

router.get('/healthz', (req, res) => {
  res.type('text/plain').send('ok');
});

router.get('/api/stage', stageLimiter, gzipText, stage);
router.get('/api/stage/scripts', stageLimiter, stageScripts);
router.get('/api/stage/script', stageLimiter, gzipText, stageScript);
router.get('/api/scripts', verifyLimiter, listScripts);
router.get('/api/verify', verifyLimiter, gzipText, verify);
router.get('/api/report', reportLimiter, report);
router.post('/api/config', configLimiter, saveConfig);
router.get('/api/config', configLimiter, getConfig);
module.exports = router;
