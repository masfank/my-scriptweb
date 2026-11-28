'use strict';

/**
 * controllers/configController.js — Save & Load Config per UID per script.
 *
 * Buyer (skrip Lua):
 *   POST /api/config   body: uid, script, config
 *                      header: X-Config-Key = HMAC(app_secret, "uid|script")
 *
 * Admin (panel):
 *   /admin/configs          daftar config tersimpan
 *   /admin/configs/docs     dokumentasi integrasi skrip
 *   POST /admin/configs/:uid/:name        simpan manual
 *   POST /admin/configs/:uid/:name/delete hapus
 */

const store = require('../db/store');
const asyncHandler = require('../middleware/asyncHandler');
const safeEqual = require('../middleware/safeEqual');
const webConfig = require('../utils/webConfig');

const UID_RE = /^\d{1,19}$/;

function displayTime(iso) {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ') + ' UTC';
}

function readForm(req) {
  const uid = typeof req.body.uid === 'string' ? req.body.uid.trim() : '';
  const script = typeof req.body.script === 'string' ? req.body.script.trim() : '';
  const normalized = webConfig.normalizeConfigText(req.body.config);
  return { uid, script, normalized };
}

/* ------------------------------------------------------------------------- */
/* API buyer                                                                   */
/* ------------------------------------------------------------------------- */

exports.save = asyncHandler(async (req, res) => {
  res.type('text/plain');
  res.set('Cache-Control', 'no-store');

  const { uid, script, normalized } = readForm(req);
  if (!UID_RE.test(uid) || !store.isSafeName(script)) {
    return res.send('ERROR:bad_request');
  }
  if (!normalized.ok) {
    return res.send(`ERROR:${normalized.error}`);
  }

  const data = await store.read();
  const secret = data.settings.app_secret || process.env.APP_SECRET || '';
  const expected = webConfig.deriveConfigKey(secret, uid, script);
  const provided = req.get('x-config-key') || '';
  if (!secret || !webConfig.isConfigKey(provided) || !safeEqual(provided, expected)) {
    return res.send('ERROR:invalid_key');
  }

  const entry = data.whitelist[uid];
  if (!entry || entry.status !== 'active') return res.send('ERROR:not_found');
  if (!entry.scripts.includes(script)) return res.send('ERROR:script_mismatch');

  try {
    await store.update((db) => {
      const live = db.whitelist[uid];
      if (!live || live.status !== 'active' || !live.scripts.includes(script)) {
        throw new store.StoreError('config_not_allowed');
      }
      if (!db.configs[uid]) db.configs[uid] = {};
      db.configs[uid][script] = {
        value: normalized.value,
        updated_at: new Date().toISOString(),
        char_name: (live.char_name || '').slice(0, 64),
      };
    });
  } catch (err) {
    if (err instanceof store.StoreError && err.message === 'config_not_allowed') {
      return res.send('ERROR:not_found');
    }
    throw err;
  }

  console.log(`[config] saved uid=${uid} script=${script} chars=${normalized.value.length}`);
  return res.send('OK:saved');
});

exports.get = asyncHandler(async (req, res) => {
  res.type('text/plain');
  res.set('Cache-Control', 'no-store');

  const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
  const script = typeof req.query.script === 'string' ? req.query.script.trim() : '';
  if (!UID_RE.test(uid) || !store.isSafeName(script)) {
    return res.send('ERROR:bad_request');
  }

  const data = await store.read();
  const secret = data.settings.app_secret || process.env.APP_SECRET || '';
  const expected = webConfig.deriveConfigKey(secret, uid, script);
  const provided = req.get('x-config-key') || '';
  if (!secret || !webConfig.isConfigKey(provided) || !safeEqual(provided, expected)) {
    return res.send('ERROR:invalid_key');
  }

  const entry = data.whitelist[uid];
  if (!entry || entry.status !== 'active') return res.send('ERROR:not_found');
  if (!entry.scripts.includes(script)) return res.send('ERROR:script_mismatch');

  const perScript = data.configs[uid];
  const cfg = perScript && perScript[script];
  if (!cfg || typeof cfg.value !== 'string') return res.send('ERROR:not_found');
  return res.send(cfg.value);
});

/* ------------------------------------------------------------------------- */
/* Panel admin                                                                 */
/* ------------------------------------------------------------------------- */

exports.list = asyncHandler(async (req, res) => {
  const data = await store.read();
  const rows = [];

  for (const [uid, perScript] of Object.entries(data.configs)) {
    const entry = data.whitelist[uid] || {};
    for (const [script, cfg] of Object.entries(perScript)) {
      rows.push({
        uid,
        script,
        char_name: cfg.char_name || entry.char_name || '',
        note: entry.note || '',
        length: cfg.value.length,
        updated_at: cfg.updated_at || '',
        updated_at_display: displayTime(cfg.updated_at),
        value: cfg.value,
      });
    }
  }
  rows.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));

  res.render('configs', {
    title: 'Config Buyer',
    admin: req.admin,
    rows,
    msg: typeof req.query.ok === 'string' ? req.query.ok : null,
    err: typeof req.query.err === 'string' ? req.query.err : null,
  });
});

exports.docs = asyncHandler(async (req, res) => {
  res.render('config_docs', {
    title: 'Dokumentasi Config',
    admin: req.admin,
    active: 'configs',
  });
});

exports.saveAdmin = asyncHandler(async (req, res) => {
  const uid = String(req.params.uid || '');
  const script = String(req.params.name || '');
  const normalized = webConfig.normalizeConfigText(req.body.config);

  const back = (key, message) => res.redirect(`/admin/configs?${key}=` + encodeURIComponent(message));

  if (!normalized.ok) return back('err', `Config tidak valid (${normalized.error})`);

  const data = await store.read();
  const entry = data.whitelist[uid];
  if (!entry) return back('err', `UID ${uid} belum ada di whitelist`);
  if (!entry.scripts.includes(script)) return back('err', `Script ${script} tidak terdaftar untuk UID ${uid}`);

  await store.update((db) => {
    if (!db.configs[uid]) db.configs[uid] = {};
    db.configs[uid][script] = {
      value: normalized.value,
      updated_at: new Date().toISOString(),
      char_name: (entry.char_name || '').slice(0, 64),
    };
  });
  return back('ok', `Config ${script} untuk UID ${uid} disimpan (${normalized.value.length} karakter).`);
});

exports.removeAdmin = asyncHandler(async (req, res) => {
  const uid = String(req.params.uid || '');
  const script = String(req.params.name || '');

  await store.update((db) => {
    if (!db.configs[uid]) return;
    delete db.configs[uid][script];
    if (Object.keys(db.configs[uid]).length === 0) delete db.configs[uid];
  });
  return res.redirect(
    '/admin/configs?ok=' + encodeURIComponent(`Config ${script} untuk UID ${uid} dihapus.`)
  );
});
