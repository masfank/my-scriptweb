'use strict';

/**
 * controllers/verifyController.js — endpoint buyer.
 * Semua hasil bisnis = HTTP 200 text/plain: source Lua, atau ERROR:<alasan>.
 * Urutan cek mengikat: kredensial → format → lookup → status → bottom-4 UID →
 * script → file → lock UID.
 *
 * Kredensial:
 *   X-Buyer-Token: <token per buyer>   ← utama, mengunci ke satu UID
 *   X-App-Secret:  <secret global>     ← warisan, tidak mengunci UID
 */

const store = require('../db/store');
const safeEqual = require('../middleware/safeEqual');
const asyncHandler = require('../middleware/asyncHandler');
const discordWebhook = require('../utils/discordWebhook');
const cryptoPayload = require('../utils/cryptoPayload');
const { clientIp } = require('../utils/clientIp');
const webConfig = require('../utils/webConfig');
const { legacyPlaintextEnabled } = require('../utils/legacyFlag');
const { detectRequestClient, inferScriptClient } = require('../utils/scriptClient');
const { prependLicenseNotice } = require('../utils/licenseNotice');
const stageSession = require('../utils/stageSession');
const partners = require('../utils/partners');

const UID_RE = /^\d{1,19}$/;

/* UID yang boleh diterima kalau token belum terkunci: 4 digit atau lebih.
 * UID 1-3 digit khas ID internal (tester/staff) dan gampang ditebak. */
const MIN_FIRST_LOCK_DIGITS = 4;

function cleanCharName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/`./g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 64);
}

function logResult(uid, script, result, via) {
  console.log(`[verify] via=${via || '-'} uid=${uid || '-'} script=${script || '-'} result=${result}`);
}

function tokenAllowedUids(token) {
  if (!token) return [];
  if (Array.isArray(token.uids) && token.uids.length > 0) {
    return token.uids.map(String);
  }
  if (token.uid !== null && token.uid !== undefined && String(token.uid) !== '') {
    return [String(token.uid)];
  }
  return [];
}

async function emitFailure(req, { uid, charName, script, result, via, token, webhookUrl, discordId }) {
  logResult(uid, script, result, via);
  const ip = clientIp(req);
  const at = new Date().toISOString();
  try {
    await store.recordLog({
      at,
      uid,
      char_name: charName || '',
      script,
      result,
      via,
      token_id: token ? token.id : '',
      token_label: token ? token.label : '',
      ip,
    });
  } catch (err) {
    console.warn('[verify] gagal simpan log:', err.message);
  }
  if (result !== 'invalid_secret' && result !== 'bad_request') {
    discordWebhook.sendVerifyLog(webhookUrl, {
      at,
      uid,
      char_name: charName || '',
      script,
      result,
      via,
      token_label: token ? token.label : '',
      discord_id: discordId || '',
      ip,
    });
  }
}

function uidAllowed(entry, uid) {
  if (Array.isArray(entry.allowed_uids) && entry.allowed_uids.length > 0) {
    return entry.allowed_uids.includes(uid);
  }
  return UID_RE.test(uid) && uid.length >= MIN_FIRST_LOCK_DIGITS;
}

async function authenticateAndCheckUid(req, data, { scriptForLog }) {
  const webhookUrl = data.settings.discord_webhook || process.env.DISCORD_WEBHOOK_URL || '';
  const secret = data.settings.app_secret || process.env.APP_SECRET || '';

  /* Loader bertahap: Loader Private membawa tiket sekali pakai dari /api/stage.
   * Kunci payload = kunci tiket, UID wajib sama dengan UID saat tiket dibuat. */
  const ticketId = req.get('x-stage-ticket') || '';
  const ticket = ticketId ? stageSession.getTicket(ticketId) : null;
  if (ticketId && !ticket) {
    return { ok: false, result: 'stage_expired', via: 'stage', token: null, webhookUrl, charName: '', uid: '', script: scriptForLog, discordId: '' };
  }

  const rawToken = ticket ? '' : req.get('x-buyer-token');
  const token = rawToken ? store.findToken(data, rawToken) : null;
  const via = ticket ? 'stage' : token ? 'token' : 'secret';
  /* Token hanya disimpan sebagai SHA-256, jadi kunci payload = token mentah dari header. */
  const secretKey = ticket ? ticket.key : token ? rawToken : secret;

  /* Mode "wajib bertahap": loader lama berbasis secret global ditolak, token tetap boleh. */
  if (!ticket && !token && stageSession.stageOnly(data)) {
    return { ok: false, result: 'stage_required', via, token: null, webhookUrl, charName: '', uid: '', script: scriptForLog, discordId: '' };
  }

  // Cek apakah request menggunakan encrypted dynamic payload (?d=...&t=...&n=...)
  const hex = typeof req.query.d === 'string' ? req.query.d.trim() : (typeof req.query.p === 'string' ? req.query.p.trim() : '');
  let uid = '';
  let script = scriptForLog;
  let charName = '';
  let timeVal = '';
  let nonceVal = '';
  let isEncrypted = false;
  let legacyPlaintext = false;

  if (hex) {
    timeVal = typeof req.query.t === 'string' ? req.query.t.trim() : '';
    nonceVal = typeof req.query.n === 'string' ? req.query.n.trim() : '';

    if (!secretKey) {
      return {
        ok: false,
        result: 'invalid_secret',
        via,
        token,
        webhookUrl,
        charName: '',
        uid: '',
        script: scriptForLog,
        discordId: '',
      };
    }

    const unpacked = cryptoPayload.verifyAndUnpackPayload({ hex, timeVal, nonceVal, secretKey, maxSkewSec: cryptoPayload.maxSkewFrom(data.settings) });
    if (!unpacked.ok) {
      return {
        ok: false,
        result: unpacked.error,
        via,
        token,
        webhookUrl,
        charName: '',
        uid: '',
        script: scriptForLog,
        discordId: '',
      };
    }

    uid = unpacked.uid;
    if (scriptForLog !== '_list') {
      script = unpacked.script;
    }
    charName = cleanCharName(unpacked.charName || req.query.name);
    isEncrypted = true;
  } else {
    /* Jalur plaintext hanya hidup kalau saklar migrasi menyala. Nilainya diatur
     * dari panel (/admin/secret); env LEGACY_PLAINTEXT hanya fallback kalau
     * pengaturan belum pernah disimpan, supaya deploy lama tetap bisa memaksa. */
    if (req.query.uid) {
      const provided = req.get('x-app-secret');
      const legacyAllowed =
        legacyPlaintextEnabled(data) &&
        !rawToken &&
        Boolean(secret) &&
        safeEqual(provided, secret);

      if (!legacyAllowed) {
        return {
          ok: false,
          result: 'encrypted_payload_required',
          via,
          token,
          webhookUrl,
          charName: cleanCharName(req.query.name),
          uid: typeof req.query.uid === 'string' ? req.query.uid.trim() : '',
          script: scriptForLog,
          discordId: '',
        };
      }

      uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
      charName = cleanCharName(req.query.name);
      isEncrypted = false;
      legacyPlaintext = true;
    } else {
      return {
        ok: false,
        result: 'bad_request',
        via,
        token,
        webhookUrl,
        charName: '',
        uid: '',
        script: scriptForLog,
        discordId: '',
      };
    }
  }

  if (!token && !ticket) {
    const provided = req.get('x-app-secret');
    const secretOk = Boolean(secret) && (isEncrypted ? (!provided || safeEqual(provided, secret)) : safeEqual(provided, secret));
    if (!secretOk) {
      return {
        ok: false,
        result: 'invalid_secret',
        via: rawToken ? 'token' : 'secret',
        token: null,
        webhookUrl,
        charName,
        uid,
        script,
        discordId: '',
      };
    }
  }

  if (ticket && uid !== ticket.uid) {
    return { ok: false, result: 'stage_uid_mismatch', via, token, webhookUrl, charName, uid, script, discordId: '' };
  }

  if (!UID_RE.test(uid)) {
    return {
      ok: false,
      result: 'bad_request',
      via,
      token,
      webhookUrl,
      charName,
      uid,
      script,
      discordId: '',
    };
  }

  /* Mitra hanya lewat loader bertahap (tiket). Loader lama tetap memakai whitelist saja. */
  const access = ticket ? partners.resolveAccess(data, uid) : null;
  const entry = data.whitelist[uid];
  const discordId = (entry && entry.discord_id) || '';
  if (!entry && !(access && access.partners.length)) {
    return { ok: false, result: 'not_found', via, token, webhookUrl, charName, uid, script, discordId };
  }
  if (!entry) {
    return { ok: true, entry: null, scripts: access.scripts, partners: access.partners, token, ticket, via, webhookUrl, charName, uid, script, discordId, isEncrypted, legacyPlaintext, secretKey, timeVal, nonceVal };
  }
  if (entry.status !== 'active') {
    return { ok: false, result: 'banned', via, token, webhookUrl, charName, uid, script, discordId };
  }

  /* token sudah terkunci ke UID lain: tolak sebelum menyentuh script/file */
  const allowedUids = tokenAllowedUids(token);
  if (token && allowedUids.length > 0 && !allowedUids.includes(uid)) {
    return { ok: false, result: 'uid_locked', via, token, webhookUrl, charName, uid, script, discordId };
  }
  if (token && allowedUids.length === 0 && !uidAllowed(entry, uid)) {
    return { ok: false, result: 'uid_not_allowed', via, token, webhookUrl, charName, uid, script, discordId };
  }

  const scripts = access ? access.scripts : Array.isArray(entry.scripts) ? entry.scripts : [];
  const partnerList = access ? access.partners : [];
  return { ok: true, entry, scripts, partners: partnerList, token, ticket, via, webhookUrl, charName, uid, script, discordId, isEncrypted, legacyPlaintext, secretKey, timeVal, nonceVal };
}

exports.listScripts = asyncHandler(async (req, res) => {
  res.type('text/plain');
  res.set('Cache-Control', 'no-store');

  const data = await store.read();
  const auth = await authenticateAndCheckUid(req, data, { scriptForLog: '_list' });

  if (!auth.ok) {
    await emitFailure(req, auth);
    return res.send(`ERROR:${auth.result}`);
  }

  if (auth.ticket && !stageSession.consumeTicket(auth.ticket.id, 'list')) {
    await emitFailure(req, { ...auth, script: '_list', result: 'stage_expired' });
    return res.send('ERROR:stage_expired');
  }

  const rawList = auth.scripts.filter((s) => store.isSafeName(s));
  const reqClient = detectRequestClient(req);
  const list = reqClient
    ? rawList.filter((s) => inferScriptClient(s, data.scripts[s]) === reqClient)
    : rawList;
  if (list.length === 0) {
    await emitFailure(req, {
      uid: auth.uid,
      charName: auth.charName,
      script: '_list',
      result: 'no_scripts',
      via: auth.via,
      token: auth.token,
      webhookUrl: auth.webhookUrl,
      discordId: auth.discordId,
    });
    return res.send('ERROR:no_scripts');
  }

  if (auth.isEncrypted) {
    const encList = cryptoPayload.encryptPayload(`OK:${list.join(',')}`, auth.secretKey, auth.timeVal, auth.nonceVal);
    return res.send(`ENC:${encList}`);
  }

  return res.send(`OK:${list.join(',')}`);
});

exports.verify = asyncHandler(async (req, res) => {
  res.type('text/plain');
  res.set('Cache-Control', 'no-store');

  const data = await store.read();
  const auth = await authenticateAndCheckUid(req, data, {
    scriptForLog: typeof req.query.script === 'string' ? req.query.script.trim() : '_verify',
  });
  if (!auth.ok) {
    await emitFailure(req, auth);
    return res.send(`ERROR:${auth.result}`);
  }

  const { entry, token, via, webhookUrl, charName, discordId, uid, script, isEncrypted, legacyPlaintext, secretKey, timeVal, nonceVal } = auth;

  if (!store.isSafeName(script)) {
    await emitFailure(req, { uid, charName, script, result: 'bad_request', via, token, webhookUrl, discordId });
    return res.send('ERROR:bad_request');
  }

  if (!auth.scripts.includes(script)) {
    await emitFailure(req, { uid, charName, script, result: 'script_mismatch', via, token, webhookUrl, discordId });
    return res.send('ERROR:script_mismatch');
  }

  /* tiket hanya boleh mengambil satu source; dipakai ulang = ditolak */
  if (auth.ticket && !stageSession.consumeTicket(auth.ticket.id, 'verify', script)) {
    await emitFailure(req, { uid, charName, script, result: 'stage_expired', via, token, webhookUrl, discordId });
    return res.send('ERROR:stage_expired');
  }

  let source = await store.readScript(script);
  if (source === null) {
    await emitFailure(req, { uid, charName, script, result: 'script_missing', via, token, webhookUrl, discordId });
    return res.send('ERROR:script_missing');
  }

  /* Load Config: config tersimpan disuntik ke slot `*_SAVED_CONFIG` sebelum
   * source dienkripsi. Blok CGT_CFG_* dipakai tombol Save di UI skrip. */
  const configSecret = data.settings.app_secret || process.env.APP_SECRET || '';
  source = webConfig.injectWebConfig(source, {
    value: await store.getConfig(uid, script),
    key: webConfig.deriveConfigKey(configSecret, uid, script),
    baseUrl: webConfig.publicBaseUrl(req),
    uid,
    script,
  });

  const scriptClient = inferScriptClient(script, data.scripts[script]);
  source = prependLicenseNotice(source, { script, client: scriptClient, uid });

  /* statistik + lock UID + log aktivitas ditulis bersamaan; pada verdict direvalidasi ulang */
  /* script ini datang dari mitra (bukan dari whitelist panel ini)? */
  const ownScripts = entry && Array.isArray(entry.scripts) ? entry.scripts : [];
  const viaPartner = ownScripts.includes(script) ? null : partners.partnerOfScript(auth.partners || [], script);
  let verdict = 'ok';
  let liveDiscordId = discordId;
  const ip = clientIp(req);
  const now = new Date().toISOString();
  await store.update((db) => {
    const current = db.whitelist[uid];
    if (current && current.discord_id) liveDiscordId = current.discord_id;
    if (viaPartner) {
      /* revalidasi: UID masih ada di daftar mitra & tidak dibanned di panel ini */
      if (current && current.status !== 'active') verdict = 'banned';
      else if (!partners.partnerAccess(db, uid).some((p) => p.scripts.includes(script))) verdict = 'not_found';
    } else if (!current) {
      verdict = 'not_found';
    } else if (current.status !== 'active') {
      verdict = 'banned';
    } else if (token) {
      const live = db.tokens[token.id];
      const liveAllowed = tokenAllowedUids(live);
      if (!live || live.active !== true) {
        verdict = 'token_revoked';
      } else if (liveAllowed.length > 0 && !liveAllowed.includes(uid)) {
        verdict = 'uid_locked';
      } else {
        if (liveAllowed.length === 0) {
          live.uid = uid;
          live.uids = [uid];
          live.locked_at = now;
        }
        live.last_used = now;
        live.use_count = (live.use_count || 0) + 1;
      }
    }

    if (verdict === 'ok' && current) {
      current.last_check = now;
      current.check_count = (current.check_count || 0) + 1;
      if (charName) {
        current.char_name = charName;
        const perScript = db.configs[uid];
        if (perScript) {
          for (const cfg of Object.values(perScript)) {
            if (cfg && typeof cfg === 'object') cfg.char_name = charName;
          }
        }
      }
    }
  });

  try {
    await store.recordLog({
      at: now,
      uid,
      char_name: charName,
      script,
      result: verdict,
      via,
      token_id: token ? token.id : '',
      token_label: token ? token.label : '',
      ip,
      detail: legacyPlaintext ? 'legacy_plaintext' : viaPartner ? `mitra: ${viaPartner.id}` : '',
    });
  } catch (err) {
    console.warn('[verify] gagal simpan log:', err.message);
  }

  discordWebhook.sendVerifyLog(webhookUrl, {
    at: now,
    uid,
    char_name: charName,
    script,
    result: verdict,
    via,
    token_label: token ? token.label : '',
    discord_id: liveDiscordId,
    ip,
  });

  if (verdict !== 'ok') {
    logResult(uid, script, verdict, via);
    return res.send(`ERROR:${verdict}`);
  }

  logResult(uid, script, 'ok', via);
  if (isEncrypted && auth.ticket) {
    return res.send(`EB6:${cryptoPayload.encryptPayloadB64(source, secretKey, timeVal, nonceVal)}`);
  }
  if (isEncrypted) {
    const encSource = cryptoPayload.encryptPayload(source, secretKey, timeVal, nonceVal);
    return res.send(`ENC:${encSource}`);
  }
  return res.send(source);
});
