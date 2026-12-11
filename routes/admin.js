'use strict';

const express = require('express');
const requireAdmin = require('../middleware/requireAdmin');
const requireOwner = require('../middleware/requireOwner');
const verifyCsrf = require('../middleware/verifyCsrf');
const store = require('../db/store');

const whitelist = require('../controllers/whitelistController');
const scripts = require('../controllers/scriptController');
const settings = require('../controllers/settingsController');
const tokens = require('../controllers/tokenController');
const logs = require('../controllers/logController');
const users = require('../controllers/userController');
const backup = require('../controllers/backupController');
const bot = require('../controllers/botController');
const loaderGen = require('../controllers/loaderGenController');
const configs = require('../controllers/configController');
const loaderPrivate = require('../controllers/loaderPrivateController');
const changelogPage = require('../controllers/changelogController');
const partnerPage = require('../controllers/partnerController');
const guidePage = require('../controllers/guideController');

const router = express.Router();

const UID_RE = /^\d{1,19}$/;

function rejectParam(req, res, message) {
  if (req.accepts(['html', 'json']) === 'json') {
    return res.status(400).json({ ok: false, error: 'bad_request' });
  }
  const back = req.path.startsWith('/scripts') ? '/admin/scripts' : '/admin';
  return res.redirect(`${back}?err=` + encodeURIComponent(message));
}

function validateUid(req, res, next) {
  if (!UID_RE.test(req.params.uid)) return rejectParam(req, res, 'UID tidak valid');
  next();
}

function validateName(req, res, next) {
  if (!store.isSafeName(req.params.name)) return rejectParam(req, res, 'Nama script tidak valid');
  next();
}

router.use(requireAdmin);
router.use(verifyCsrf);

router.use(async (req, res, next) => {
  if (req.method === 'GET') {
    try {
      const data = await store.read();
      res.locals.loaderTokens = Object.entries(data.tokens || {})
        .filter(([, t]) => t.active === true && typeof t.raw === 'string' && t.raw.length > 0)
        .map(([id, t]) => ({
          id,
          label: t.label || '',
          raw: t.raw,
          bundle: t.bundle || '',
          uids: Array.isArray(t.uids) && t.uids.length > 0 ? t.uids.map(String) : t.uid ? [String(t.uid)] : [],
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
      res.locals.loaderAppSecret =
        req.admin && req.admin.role !== 'leader'
          ? data.settings.app_secret || process.env.APP_SECRET || ''
          : '';
    } catch {
      res.locals.loaderTokens = [];
      res.locals.loaderAppSecret = '';
    }
  }
  next();
});

router.use(changelogPage.unseenBadge);
router.use(guidePage.locals);

router.get('/panduan', guidePage.show);

router.get('/changelog', changelogPage.show);
router.get('/', whitelist.dashboard);
router.get('/whitelist/export', whitelist.exportData);
router.post('/whitelist/import', whitelist.importData);
router.post('/whitelist', whitelist.create);
router.get('/whitelist/:uid', validateUid, whitelist.editForm);
router.post('/whitelist/:uid', validateUid, whitelist.update);
router.post('/whitelist/:uid/toggle', validateUid, whitelist.toggle);
router.post('/whitelist/:uid/delete', validateUid, whitelist.remove);

/* /scripts/new, /scripts/export, /scripts/import HARUS sebelum /scripts/:name (khusus Admin) */
router.get('/scripts', requireOwner, scripts.list);
router.get('/scripts/export', requireOwner, scripts.exportData);
router.post('/scripts/import', requireOwner, scripts.importData);
router.get('/scripts/new', requireOwner, scripts.newForm);
router.post('/scripts', requireOwner, scripts.saveNew);
router.get('/scripts/:name', requireOwner, validateName, scripts.editForm);
router.post('/scripts/:name', requireOwner, validateName, scripts.update);
router.post('/scripts/:name/delete', requireOwner, validateName, scripts.remove);

/* token buyer: dibuat di sini, dikirim ke loader sebagai X-Buyer-Token */
router.get('/tokens', tokens.list);
router.get('/tokens/export', tokens.exportData);
router.post('/tokens/import', tokens.importData);
router.get('/tokens/new/fresh', tokens.consumeFresh);
router.post('/tokens', tokens.create);
router.post('/tokens/:id/toggle', tokens.toggle);
router.post('/tokens/:id/unlock', tokens.unlock);
router.post('/tokens/:id/uids', tokens.updateUids);
router.post('/tokens/:id/rotate', tokens.rotate);
router.post('/tokens/:id/delete', tokens.remove);

router.get('/secret', requireOwner, settings.show);
router.post('/secret/rotate', requireOwner, settings.rotate);
router.get('/generator/loader', loaderGen.show);

/* Loader Private: diagnosa, perbaikan cepat, Loader Darurat, panduan error */
router.get('/loader-private', loaderPrivate.show);
router.get('/loader-private/docs', loaderPrivate.docs);
router.post('/loader-private/fix', loaderPrivate.fix);
router.post('/loader-private/emergency', loaderPrivate.createEmergency);
router.post('/loader-private/emergency/:id/revoke', loaderPrivate.revokeEmergency);
router.get('/loader-private/emergency/:id.lua', loaderPrivate.downloadEmergency);
router.post('/secret/legacy', requireOwner, settings.setLegacy);
router.post('/secret/stage', requireOwner, settings.setStage);
router.post('/secret/stage/rotate', requireOwner, settings.rotateStage);
router.post('/secret/clock', requireOwner, settings.setClock);

/* Mitra: penjual lain dengan daftar UID di GitHub/Pastebin (khusus Admin) */
function validatePartnerId(req, res, next) {
  if (!/^[a-z0-9][a-z0-9-]{1,23}$/.test(req.params.id)) return rejectParam(req, res, 'ID mitra tidak valid');
  next();
}
router.get('/partners', requireOwner, partnerPage.list);
router.post('/partners', requireOwner, partnerPage.save);
router.post('/partners/:id', requireOwner, validatePartnerId, partnerPage.save);
router.post('/partners/:id/sync', requireOwner, validatePartnerId, partnerPage.syncNow);
router.post('/partners/:id/toggle', requireOwner, validatePartnerId, partnerPage.toggle);
router.post('/partners/:id/delete', requireOwner, validatePartnerId, partnerPage.remove);

/* kelola akun admin & leader (khusus Admin) */
router.get('/users', requireOwner, users.list);
router.post('/users', requireOwner, users.create);
router.post('/users/:username/password', requireOwner, users.resetPassword);
router.post('/users/:username/delete', requireOwner, users.remove);

/* pengaturan Bot Discord (khusus Admin) */
router.get('/bot', requireOwner, bot.showPage);
router.post('/bot/config', requireOwner, bot.saveConfig);
router.post('/bot/role-script', requireOwner, bot.addRoleScript);
router.post('/bot/role-script/:roleId/delete', requireOwner, bot.removeRoleScript);
router.post('/bot/max', requireOwner, bot.setMaxWeb);
router.post('/bot/sync', requireOwner, bot.syncRoles);

/* universal backup export & import semua data (khusus Admin) */
router.get('/backup/export', requireOwner, backup.exportAll);
router.post('/backup/import', requireOwner, backup.importAll);

/* API bot Discord (Bearer api_token) */
router.post('/api/bot/add', bot.addUid);
router.get('/api/bot/buyer/:discordId', bot.getBuyer);
router.post('/api/bot/set-max', bot.setMax);
router.post('/api/bot/remove', bot.removeUid);

/* webhook discord untuk history eksekusi buyer (khusus Admin) */
router.post('/webhook', requireOwner, settings.saveWebhook);
router.post('/webhook/test', requireOwner, settings.testWebhook);

/* config buyer per UID per script (save & load dari skrip) */
router.get('/configs', configs.list);
router.get('/configs/docs', configs.docs);
router.post('/configs/:uid/:name', validateUid, validateName, configs.saveAdmin);
router.post('/configs/:uid/:name/delete', validateUid, validateName, configs.removeAdmin);

/* riwayat log eksekusi script buyer */
router.get('/logs', logs.list);
router.post('/logs/clear', requireOwner, logs.clear);

module.exports = router;
