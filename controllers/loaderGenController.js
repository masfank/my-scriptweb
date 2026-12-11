'use strict';

/**
 * controllers/loaderGenController.js — unduh loader yang sudah terisi konfigurasi
 * buyer. Logika loader tetap satu: `loader.lua` di repo (lihat utils/loaderTemplate).
 */

const asyncHandler = require('../middleware/asyncHandler');
const store = require('../db/store');
const { renderLoader } = require('../utils/loaderTemplate');
const { renderPublicLoader } = require('../utils/stageLoader');
const stageSession = require('../utils/stageSession');

exports.show = asyncHandler(async (req, res) => {
  const data = await store.read();

  const client0 = typeof req.query.client === 'string' ? req.query.client : 'cgt';

  /* Loader Publik (bertahap): aman dibagikan, tidak berisi app_secret. */
  if (req.query.auth === 'stage') {
    try {
      const mode = req.query.mode === 'mini' ? 'mini' : 'full';
      const out = renderPublicLoader({
        client: client0,
        mode,
        baseUrl: typeof req.query.base === 'string' ? req.query.base : '',
        stageKey: await stageSession.ensureStageKey(),
        script: typeof req.query.script === 'string' ? req.query.script : 'auto',
      });
      res.type('text/plain');
      res.set('Cache-Control', 'no-store');
      res.set('Content-Disposition', `inline; filename="${client0 === 'bothax' ? 'loader-publik-bothax.lua' : 'loader-publik.lua'}"`);
      return res.send(out);
    } catch (err) {
      return res.status(400).type('text/plain').send('ERROR:' + err.message);
    }
  }

  const authMode = req.query.auth === 'secret' ? 'secret' : 'token';
  const secret = authMode === 'secret' ? data.settings.app_secret || process.env.APP_SECRET || '' : '';

  if (authMode === 'secret' && req.admin && req.admin.role === 'leader') {
    return res.status(403).type('text/plain').send('ERROR:secret_mode_owner_only');
  }

  const mode = typeof req.query.mode === 'string' ? req.query.mode : 'full';
  const client = typeof req.query.client === 'string' ? req.query.client : 'cgt';

  let out;
  try {
    out = renderLoader({
      client,
      mode,
      baseUrl: typeof req.query.base === 'string' ? req.query.base : '',
      token: typeof req.query.token === 'string' ? req.query.token : '',
      secret,
      script: typeof req.query.script === 'string' ? req.query.script : 'auto',
    });
  } catch (err) {
    return res.status(400).type('text/plain').send('ERROR:' + err.message);
  }

  res.type('text/plain');
  res.set('Cache-Control', 'no-store');
  const fname = client === 'bothax' ? 'loader-bothax.lua' : 'loader.lua';
  res.set('Content-Disposition', `inline; filename="${fname}"`);
  res.send(out);
});
