'use strict';

const crypto = require('crypto');
const store = require('../db/store');
const asyncHandler = require('../middleware/asyncHandler');
const discordWebhook = require('../utils/discordWebhook');
const { legacyPlaintextEnabled } = require('../utils/legacyFlag');
const stageSession = require('../utils/stageSession');

function currentSecret(data) {
  if (data.settings.app_secret) {
    return { secret: data.settings.app_secret, fromEnv: false };
  }
  return { secret: process.env.APP_SECRET || '', fromEnv: true };
}

exports.show = asyncHandler(async (req, res) => {
  const data = await store.read();
  const current = currentSecret(data);
  const adminRecord = req.admin && data.admins[req.admin.username] ? data.admins[req.admin.username] : null;
  res.render('secret', {
    title: 'Secret',
    admin: req.admin,
    secret: current.secret,
    apiToken: adminRecord ? adminRecord.api_token : '',
    fromEnv: current.fromEnv,
    legacyEnabled: legacyPlaintextEnabled(data),
    stageEnabled: data.settings.stage_disabled !== true,
    stageOnly: data.settings.stage_only === true,
    clockSkew: Number.isInteger(data.settings.clock_skew_sec) ? data.settings.clock_skew_sec : 0,
    legacyFromEnv: data.settings.legacy_plaintext === undefined && process.env.LEGACY_PLAINTEXT === '1',
    msg: typeof req.query.ok === 'string' ? req.query.ok : null,
    err: typeof req.query.err === 'string' ? req.query.err : null,
  });
});

exports.rotate = asyncHandler(async (req, res) => {
  const secret = crypto.randomBytes(32).toString('hex');
  await store.update((data) => {
    data.settings.app_secret = secret;
  });
  res.redirect('/admin/secret?ok=' + encodeURIComponent('Secret baru dibuat. Update loader semua buyer.'));
});

exports.setStage = asyncHandler(async (req, res) => {
  const enabled = req.body.stage_enabled === '1';
  const only = req.body.stage_only === '1';
  if (enabled) await stageSession.ensureStageKey();
  await store.update((data) => {
    data.settings.stage_disabled = !enabled;
    data.settings.stage_only = enabled && only;
  });
  res.redirect('/admin/secret?ok=' + encodeURIComponent(
    !enabled ? 'Loader bertahap dimatikan.' : only ? 'Loader bertahap aktif dan wajib. Loader secret lama ditolak.' : 'Loader bertahap aktif. Loader lama tetap diterima.'
  ));
});

/** Toleransi jam device: 0 = tidak dicek (cocok untuk VMOS / VPhoneGaga). */
exports.setClock = asyncHandler(async (req, res) => {
  const allowed = [0, 120, 300, 900, 3600];
  const sec = Number(req.body.clock_skew_sec);
  const value = allowed.includes(sec) ? sec : 0;
  await store.update((data) => {
    data.settings.clock_skew_sec = value;
  });
  res.redirect('/admin/secret?ok=' + encodeURIComponent(
    value ? `Cek jam device aktif: request ditolak kalau jam device meleset lebih dari ${value / 60} menit.` : 'Cek jam device dimatikan. Buyer dengan jam meleset (VMOS / VPhoneGaga) tetap bisa jalan.'
  ) + '#clock');
});

exports.rotateStage = asyncHandler(async (req, res) => {
  await stageSession.rotateStageKey();
  res.redirect('/admin/secret?ok=' + encodeURIComponent('Kunci Loader Publik dirotasi. Bagikan Loader Publik yang baru ke buyer.'));
});

exports.setLegacy = asyncHandler(async (req, res) => {
  const enabled = typeof req.body.legacy === 'string' && req.body.legacy === '1';
  await store.update((data) => {
    data.settings.legacy_plaintext = enabled;
  });
  const msg = enabled
    ? 'Jendela plaintext AKTIF — loader versi lama diterima lagi. Matikan setelah semua buyer pindah.'
    : 'Jendela plaintext dimatikan — hanya payload terenkripsi yang diterima.';
  res.redirect('/admin/secret?ok=' + encodeURIComponent(msg));
});

function webhookRedirectTarget(req) {
  const next = typeof req.body.next === 'string' ? req.body.next.trim() : '';
  if (next === '/admin/logs' || next === '/admin') return next;
  return '/admin';
}

exports.saveWebhook = asyncHandler(async (req, res) => {
  const raw = typeof req.body.webhook_url === 'string' ? req.body.webhook_url.trim() : '';
  const target = webhookRedirectTarget(req);

  if (raw && !discordWebhook.isValidWebhookUrl(raw)) {
    return res.redirect(
      `${target}?err=` + encodeURIComponent('URL Webhook Discord tidak valid (harus https://discord.com/api/webhooks/...)')
    );
  }

  await store.update((data) => {
    data.settings.discord_webhook = raw;
  });

  const msg = raw
    ? 'Webhook Discord berhasil disimpan dan diaktifkan.'
    : 'Webhook Discord dinonaktifkan.';
  return res.redirect(`${target}?ok=` + encodeURIComponent(msg));
});

exports.testWebhook = asyncHandler(async (req, res) => {
  const data = await store.read();
  const raw = typeof req.body.webhook_url === 'string' ? req.body.webhook_url.trim() : '';
  const url = raw || data.settings.discord_webhook || '';

  if (!url) {
    return res.status(400).json({ ok: false, error: 'Masukkan URL Webhook Discord terlebih dahulu.' });
  }

  try {
    await discordWebhook.sendTestWebhook(url);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});
