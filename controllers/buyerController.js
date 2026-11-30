'use strict';

/**
 * controllers/buyerController.js — Portal khusus buyer (/buyer).
 *
 * Buyer memasukkan UID untuk mengecek daftar script (role) yang dimiliki,
 * lalu mengatur settingan script lewat form yang ramah HP/Android.
 * Hasilnya disimpan ke db.configs[uid][script] dan otomatis disuntikkan
 * saat /api/verify dipanggil oleh loader.
 */

const asyncHandler = require('../middleware/asyncHandler');
const store = require('../db/store');
const webConfig = require('../utils/webConfig');
const schemaHelper = require('../utils/scriptConfigSchema');

const UID_RE = /^\d{1,19}$/;

function buyerRedirect(uid, script, params) {
  const qs = new URLSearchParams();
  if (uid) qs.set('uid', uid);
  if (script) qs.set('script', script);
  for (const [k, v] of Object.entries(params || {})) {
    if (v) qs.set(k, v);
  }
  return `/buyer?${qs.toString()}`;
}

exports.show = asyncHandler(async (req, res) => {
  const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
  const requestedScript = typeof req.query.script === 'string' ? req.query.script.trim() : '';
  const msg = typeof req.query.msg === 'string' ? req.query.msg : null;
  const err = typeof req.query.err === 'string' ? req.query.err : null;

  if (!uid) {
    return res.render('buyer', {
      title: 'Setting Script Buyer',
      step: 'lookup',
      uid: '',
      allowedScripts: [],
      selectedScript: '',
      schema: null,
      values: null,
      hasSaved: false,
      msg,
      err,
    });
  }

  if (!UID_RE.test(uid)) {
    return res.render('buyer', {
      title: 'Setting Script Buyer',
      step: 'lookup',
      uid,
      allowedScripts: [],
      selectedScript: '',
      schema: null,
      values: null,
      hasSaved: false,
      msg: null,
      err: 'UID harus berupa angka (1–19 digit).',
    });
  }

  const data = await store.read();
  const entry = data.whitelist[uid];
  if (!entry) {
    return res.render('buyer', {
      title: 'Setting Script Buyer',
      step: 'lookup',
      uid,
      allowedScripts: [],
      selectedScript: '',
      schema: null,
      values: null,
      hasSaved: false,
      msg: null,
      err: 'UID tidak ditemukan di whitelist.',
    });
  }

  if (entry.status !== 'active') {
    return res.render('buyer', {
      title: 'Setting Script Buyer',
      step: 'lookup',
      uid,
      allowedScripts: [],
      selectedScript: '',
      schema: null,
      values: null,
      hasSaved: false,
      msg: null,
      err: 'Akses UID ini sedang diblokir (banned).',
    });
  }

  const allowedScripts = Array.isArray(entry.scripts)
    ? entry.scripts.filter((s) => store.isSafeName(s))
    : [];

  const selectedScript =
    requestedScript && allowedScripts.includes(requestedScript)
      ? requestedScript
      : allowedScripts[0] || '';

  const scriptSource = selectedScript ? await store.readScript(selectedScript) : '';
  const schema = selectedScript ? schemaHelper.getSchema(selectedScript, scriptSource) : null;
  const savedRaw = selectedScript ? await store.getConfig(uid, selectedScript) : '';
  const values = schema ? schemaHelper.parseConfigValues(selectedScript, savedRaw, scriptSource) : null;

  return res.render('buyer', {
    title: 'Setting Script Buyer',
    step: 'editor',
    uid,
    allowedScripts,
    selectedScript,
    schema,
    values,
    hasSaved: Boolean(savedRaw),
    msg,
    err,
  });
});

exports.save = asyncHandler(async (req, res) => {
  const uid = typeof req.body.uid === 'string' ? req.body.uid.trim() : '';
  const script = typeof req.body.script === 'string' ? req.body.script.trim() : '';

  if (!UID_RE.test(uid)) {
    return res.redirect(buyerRedirect('', '', { err: 'UID tidak valid.' }));
  }
  if (!store.isSafeName(script)) {
    return res.redirect(buyerRedirect(uid, '', { err: 'Nama script tidak valid.' }));
  }

  const data = await store.read();
  const entry = data.whitelist[uid];
  if (!entry || entry.status !== 'active') {
    return res.redirect(buyerRedirect(uid, '', { err: 'UID tidak aktif atau tidak terdaftar.' }));
  }
  if (!Array.isArray(entry.scripts) || !entry.scripts.includes(script)) {
    return res.redirect(buyerRedirect(uid, '', { err: 'UID ini tidak memiliki akses ke script tersebut.' }));
  }

  const existingRaw = await store.getConfig(uid, script);
  const scriptSource = await store.readScript(script);
  let serialized;
  try {
    serialized = schemaHelper.serializeConfigForm(script, req.body, existingRaw, scriptSource);
  } catch (validationErr) {
    return res.redirect(buyerRedirect(uid, script, { err: validationErr.message }));
  }

  const normalized = webConfig.normalizeConfigText(serialized);
  if (!normalized.ok) {
    return res.redirect(buyerRedirect(uid, script, { err: `Config tidak valid (${normalized.error}).` }));
  }

  await store.update((db) => {
    const live = db.whitelist[uid];
    if (!live || live.status !== 'active' || !Array.isArray(live.scripts) || !live.scripts.includes(script)) {
      throw new store.StoreError('config_not_allowed');
    }
    if (!db.configs[uid]) db.configs[uid] = {};
    db.configs[uid][script] = {
      value: normalized.value,
      updated_at: new Date().toISOString(),
      char_name: (live.char_name || '').slice(0, 64),
    };
  });

  return res.redirect(
    buyerRedirect(uid, script, { msg: `Settingan ${script} berhasil disimpan! Tinggal jalankan loader di game.` })
  );
});
