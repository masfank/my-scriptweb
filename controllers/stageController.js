'use strict';

/**
 * controllers/stageController.js — GET /api/stage (Loader Publik → Loader Private).
 *
 * Request  : ?d=<payload>&t=<unix>&n=<nonce>&client=cgt|bothax&script=auto|<nama>
 *            payload dienkripsi dengan settings.stage_key (cipher sama dengan /api/verify).
 * Response : EB6:<Loader Private terenkripsi base64>  atau  ERROR:<alasan>
 *
 * Akses tetap ditentukan whitelist UID (yang diisi bot dari role Discord), jadi
 * tidak ada token per buyer.
 */

const store = require('../db/store');
const asyncHandler = require('../middleware/asyncHandler');
const cryptoPayload = require('../utils/cryptoPayload');
const stageSession = require('../utils/stageSession');
const discordWebhook = require('../utils/discordWebhook');
const { clientIp } = require('../utils/clientIp');
const { inferScriptClient, detectRequestClient } = require('../utils/scriptClient');
const { renderPrivateLoader, renderErrorLoader, STAGE_ERRORS } = require('../utils/stageLoader');
const webConfig = require('../utils/webConfig');
const partners = require('../utils/partners');

const UID_RE = /^\d{1,19}$/;

function cleanCharName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/`./g, '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 64);
}

exports.stage = asyncHandler(async (req, res) => {
  res.type('text/plain');
  res.set('Cache-Control', 'no-store');

  const data = await store.read();
  const ip = clientIp(req);
  const webhookUrl = data.settings.discord_webhook || process.env.DISCORD_WEBHOOK_URL || '';
  /* Loader Darurat membawa X-Emergency-Id dan memakai kuncinya sendiri. */
  const emergency = stageSession.findEmergency(data, req.get('x-emergency-id') || '');
  const emergencyHeader = Boolean(req.get('x-emergency-id'));
  const stageKey = emergency ? emergency.key : String(data.settings.stage_key || '');

  const fail = async (result, ctx = {}) => {
    console.log(`[stage] uid=${ctx.uid || '-'} result=${result} ip=${ip}`);
    try {
      await store.recordLog({
        at: new Date().toISOString(),
        uid: ctx.uid || '',
        char_name: ctx.charName || '',
        script: '_stage',
        result,
        via: 'stage',
        ip,
      });
    } catch (err) {
      console.warn('[stage] gagal simpan log:', err.message);
    }
    if (ctx.uid && !['bad_request', 'decryption_failed', 'malformed_payload'].includes(result)) {
      discordWebhook.sendVerifyLog(webhookUrl, {
        at: new Date().toISOString(),
        uid: ctx.uid,
        char_name: ctx.charName || '',
        script: '_stage',
        result,
        via: 'stage',
        discord_id: ctx.discordId || '',
        ip,
      });
    }
    /* Penolakan setelah payload valid dijawab dengan Loader Private berisi pesan
     * error, supaya buyer melihat alasan lengkap di game (dialog + console). */
    if (ctx.uid && ctx.reply && STAGE_ERRORS[result]) {
      const src = renderErrorLoader({
        client: ctx.client,
        baseUrl: webConfig.publicBaseUrl(req),
        uid: ctx.uid,
        charName: ctx.charName,
        code: result,
      });
      return res.send(`EB6:${cryptoPayload.encryptPayloadB64(src, stageKey, ctx.reply.t, ctx.reply.n)}`);
    }
    return res.send(`ERROR:${result}`);
  };

  if (emergencyHeader && (!emergency || emergency.expired)) return fail('emergency_expired');
  if (!emergency && data.settings.stage_disabled === true) return fail('stage_disabled');
  if (!/^[a-f0-9]{64}$/.test(stageKey)) return fail('stage_disabled');

  const hex = typeof req.query.d === 'string' ? req.query.d.trim() : '';
  const timeVal = typeof req.query.t === 'string' ? req.query.t.trim() : '';
  const nonceVal = typeof req.query.n === 'string' ? req.query.n.trim() : '';
  if (!hex || hex.length > 2048) return fail('bad_request');

  const unpacked = cryptoPayload.verifyAndUnpackPayload({ hex, timeVal, nonceVal, secretKey: stageKey, maxSkewSec: cryptoPayload.maxSkewFrom(data.settings) });
  if (!unpacked.ok) return fail(unpacked.error);
  if (unpacked.script !== '_stage') return fail('bad_request');

  const uid = String(unpacked.uid || '');
  const charName = cleanCharName(unpacked.charName);
  if (!UID_RE.test(uid)) return fail('bad_request', { uid, charName });

  const client = detectRequestClient(req) || 'cgt';
  const reply = { t: timeVal, n: nonceVal };
  /* akses = whitelist panel ini + mitra yang mendaftarkan UID ini (utils/partners.js) */
  const access = partners.resolveAccess(data, uid);
  const entry = access.entry;
  const discordId = (entry && entry.discord_id) || '';
  const ctx = { uid, charName, discordId, client, reply };
  if (emergency && emergency.uid !== uid) return fail('emergency_uid', ctx);
  /* banned di panel ini berlaku juga untuk script & loader mitra */
  if (entry && entry.status !== 'active') return fail('banned', ctx);

  const scripts = access.scripts
    .filter((s) => store.isSafeName(s))
    .filter((s) => inferScriptClient(s, data.scripts[s]) === client);

  /* UID tidak punya apa-apa di sini untuk client ini → jalankan loader mitra (kalau ada).
   * Loader Darurat tidak ikut: itu khusus buyer panel ini. */
  if (scripts.length === 0 && !emergency) {
    const fb = await partners.fallbackLoader(data, client);
    if (fb) {
      if (!stageSession.hitStage(uid)) return fail('stage_limited', ctx);
      try {
        await store.recordLog({
          at: new Date().toISOString(),
          uid,
          char_name: charName,
          script: '_stage',
          result: 'ok',
          via: 'partner',
          ip,
          detail: `loader mitra: ${fb.id} (${fb.script})${entry ? ' · UID tanpa script ' + client : ''}`,
        });
      } catch (err) {
        console.warn('[stage] gagal simpan log:', err.message);
      }
      console.log(`[stage] uid=${uid} → loader mitra ${fb.id} client=${client} ip=${ip}`);
      return res.send(`EB6:${cryptoPayload.encryptPayloadB64(fb.source, stageKey, timeVal, nonceVal)}`);
    }
  }
  if (!entry && access.partners.length === 0) return fail('not_found', ctx);
  if (scripts.length === 0) return fail('no_scripts', ctx);

  const wanted = typeof req.query.script === 'string' ? req.query.script.trim() : 'auto';
  let picked = null;
  if (wanted && wanted !== 'auto') {
    if (!scripts.includes(wanted)) return fail('script_mismatch', ctx);
    picked = wanted;
  }

  if (!emergency) {
    if (!stageSession.hitStage(uid)) return fail('stage_limited', ctx);
    /* IP tidak pernah memblokir otomatis (bisa salah kena warnet/CGNAT/WiFi bersama);
     * hanya dicatat, admin yang menilai di Loader Private → Pantauan IP. */
    stageSession.noteIpOwner(ip, discordId || `uid:${uid}`, uid);
  } else {
    await stageSession.touchEmergency(emergency.id);
  }

  const ticket = stageSession.issueTicket({ uid, script: picked || 'auto', client, ip });
  const privateSrc = renderPrivateLoader({
    client,
    baseUrl: (emergency && emergency.base) || webConfig.publicBaseUrl(req),
    timeout: emergency ? emergency.timeout : undefined,
    ticket,
    uid,
    charName,
    scripts,
    picked,
  });

  try {
    await store.recordLog({
      at: new Date().toISOString(),
      uid,
      char_name: charName,
      script: '_stage',
      result: 'ok',
      via: emergency ? 'emergency' : 'stage',
      ip,
      detail: [emergency ? `loader darurat ${emergency.id}` : '', access.partners.length ? `mitra: ${access.partners.map((p) => p.id).join(',')}` : '']
        .filter(Boolean)
        .join(' · '),
    });
  } catch (err) {
    console.warn('[stage] gagal simpan log:', err.message);
  }
  console.log(`[stage] uid=${uid} result=ok client=${client} scripts=${scripts.length} ip=${ip}`);
  return res.send(`EB6:${cryptoPayload.encryptPayloadB64(privateSrc, stageKey, timeVal, nonceVal)}`);
});
