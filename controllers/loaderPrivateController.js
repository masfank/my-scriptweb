'use strict';

/**
 * controllers/loaderPrivateController.js — halaman admin "Loader Private".
 *
 *   GET  /admin/loader-private            ringkasan + diagnosa UID (?uid=)
 *   POST /admin/loader-private/fix         aksi perbaikan cepat
 *   POST /admin/loader-private/emergency   buat Loader Darurat
 *   POST /admin/loader-private/emergency/:id/revoke
 *   GET  /admin/loader-private/emergency/:id.lua  unduh Loader Darurat
 *   GET  /admin/loader-private/docs        dokumentasi error lengkap (admin)
 *   GET  /help                             dokumentasi error untuk buyer (publik)
 */

const store = require('../db/store');
const asyncHandler = require('../middleware/asyncHandler');
const buyerQuota = require('../utils/buyerQuota');
const stageSession = require('../utils/stageSession');
const errorCatalog = require('../utils/errorCatalog');
const partners = require('../utils/partners');
const webConfig = require('../utils/webConfig');
const { renderPublicLoader } = require('../utils/stageLoader');
const { inferScriptClient } = require('../utils/scriptClient');
const { formatWib, timeAgo } = require('../utils/time');

const UID_RE = /^\d{1,19}$/;
const BASE_RE = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9._~/-]*)?$/;

function back(res, uid, key, message) {
  const qs = new URLSearchParams();
  if (uid) qs.set('uid', uid);
  qs.set(key, message);
  return res.redirect('/admin/loader-private?' + qs.toString());
}

/** Bangun langkah-langkah alur untuk satu UID: apa yang lolos, apa yang gagal. */
function buildDiagnosis(data, uid, logs, snap) {
  const entry = data.whitelist[uid] || null;
  const rules = buyerQuota.getRoleRules(data);
  const uidLogs = logs.filter((l) => l.uid === uid);
  const lastOk = uidLogs.find((l) => l.result === 'ok');
  const lastFail = uidLogs.find((l) => l.result !== 'ok');
  const failIssue = lastFail ? errorCatalog.classifyLog(lastFail) : null;
  const stageEnabled = data.settings.stage_disabled !== true;
  const hits = snap.uidHits.find((h) => h.uid === uid);
  const ipsUsed = [...new Set(uidLogs.map((l) => l.ip).filter(Boolean))];
  const sharedIp = snap.ipWatch.find((b) => ipsUsed.includes(b.ip));

  const scripts = entry && Array.isArray(entry.scripts) ? entry.scripts : [];
  const byClient = { cgt: [], bothax: [] };
  for (const s of scripts) byClient[inferScriptClient(s, data.scripts[s])].push(s);
  const missingFiles = [];
  for (const s of scripts) if (!snap.files.includes(s)) missingFiles.push(s);

  const roleIds = entry ? buyerQuota.entryRoleIds(entry, rules) : [];
  const roles = roleIds.map((id) => (rules.find((r) => r.role_id === id) || { label: id }).label);

  const steps = [];
  const add = (name, ok, detail, code) => steps.push({ name, state: ok === true ? 'ok' : ok === false ? 'fail' : 'warn', detail, code });

  add('Loader bertahap aktif', stageEnabled, stageEnabled ? 'Endpoint /api/stage menerima request.' : 'Dimatikan di Keamanan Loader.', stageEnabled ? null : 'stage_disabled');
  const viaPartner = partners.partnerAccess(data, uid);
  if (viaPartner.length) {
    add('Terdaftar di mitra', true, viaPartner.map((p) => `${p.name}: ${p.scripts.join(', ')}${p.expires ? ` (s/d ${formatWib(p.expires)})` : ''}`).join(' · '), null);
  }
  add(
    'UID terdaftar di whitelist',
    entry ? true : viaPartner.length ? null : false,
    entry ? `Didaftarkan ${formatWib(entry.created_at)}` : viaPartner.length ? 'Tidak ada di whitelist panel ini — akses hanya dari mitra.' : 'UID belum ada di whitelist maupun mitra.',
    entry || viaPartner.length ? null : 'not_found'
  );
  if (entry) {
    add('Status UID', entry.status === 'active', entry.status === 'active' ? 'active' : 'banned', entry.status === 'active' ? null : 'banned');
    add('Punya script', scripts.length > 0, scripts.length ? `CGT: ${byClient.cgt.join(', ') || '—'} · Bothax: ${byClient.bothax.join(', ') || '—'}` : 'Tidak ada script (role dicabut?).', scripts.length ? null : 'no_scripts');
    add('File script ada di server', missingFiles.length === 0, missingFiles.length ? `Hilang: ${missingFiles.join(', ')}` : 'Semua file .lua tersedia.', missingFiles.length ? 'script_missing' : null);
    add('Role terikat', roles.length > 0 ? true : null, roles.length ? roles.join(', ') : 'Tidak ada role (UID manual / umum).', null);
  }
  add('Batas loader per UID', hits && hits.limited ? false : true, hits ? `${hits.count}/${hits.limit} dalam 10 menit` : 'Belum ada permintaan 10 menit terakhir.', hits && hits.limited ? 'stage_limited' : null);
  add('IP dipakai bersama', sharedIp ? null : true, sharedIp ? `IP ${sharedIp.ip} dipakai ${sharedIp.owners.length} pemilik berbeda (30 menit) — tidak diblokir, nilai sendiri: bisa WiFi/warnet bersama atau berbagi akun.` : 'IP UID ini tidak dipakai pemilik lain.', null);
  add(
    'Request terakhir sampai server',
    uidLogs.length ? true : null,
    uidLogs.length ? `${formatWib(uidLogs[0].at)} (${timeAgo(uidLogs[0].at)}) dari ${uidLogs[0].ip || '—'}` : 'Belum pernah ada request dari UID ini. Kalau buyer bilang timeout: request tidak sampai server.',
    uidLogs.length ? null : 'transport'
  );

  /* masalah utama: langkah gagal pertama, lalu error terbaru dari log */
  const firstFail = steps.find((s) => s.state === 'fail');
  let issue = firstFail && firstFail.code ? errorCatalog.lookup(firstFail.code) : null;
  if (!issue && failIssue && (!lastOk || lastFail.at > lastOk.at)) issue = failIssue;
  if (!issue && !uidLogs.length && (entry || viaPartner.length)) issue = errorCatalog.lookup('transport');

  return {
    uid,
    entry,
    roles,
    steps,
    issue,
    lastOk,
    lastOkDisplay: lastOk ? `${formatWib(lastOk.at)} (${timeAgo(lastOk.at)})` : '',
    lastFail,
    ipsUsed,
    recent: uidLogs.slice(0, 15).map((l) => ({
      ...l,
      when: formatWib(l.at, { seconds: true }),
      ago: timeAgo(l.at),
      issue: errorCatalog.classifyLog(l),
    })),
  };
}

exports.show = asyncHandler(async (req, res) => {
  const data = await store.read();
  const files = (await store.listScripts()).map((f) => f.name);
  const logs = await store.readLogs(500);
  const snap = { ...stageSession.snapshot(), files };

  const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
  const diagnosis = UID_RE.test(uid) ? buildDiagnosis(data, uid, logs, snap) : null;

  /* kelompokkan kegagalan 24 jam terakhir per jenis error */
  const dayAgo = Date.now() - 86400000;
  const groups = {};
  for (const l of logs) {
    if (new Date(l.at).getTime() < dayAgo) break;
    const issue = errorCatalog.classifyLog(l);
    if (!issue) continue;
    const g = (groups[issue.code] = groups[issue.code] || { issue, count: 0, uids: new Set(), last: l.at });
    g.count += 1;
    if (l.uid) g.uids.add(l.uid);
  }
  const issueGroups = Object.values(groups)
    .map((g) => ({ ...g, uids: [...g.uids].slice(0, 8), uidCount: g.uids.size, lastAgo: timeAgo(g.last) }))
    .sort((a, b) => b.count - a.count);

  const recentOk = logs.filter((l) => l.result === 'ok' && new Date(l.at).getTime() >= dayAgo).length;
  const recentFail = Object.values(groups).reduce((s, g) => s + g.count, 0);

  const emergencies = stageSession.listEmergency(data).slice(0, 20).map((e) => ({
    ...e,
    expiresDisplay: formatWib(e.expires),
    createdDisplay: formatWib(e.created),
    lastUsedAgo: e.last_used ? timeAgo(e.last_used) : 'belum dipakai',
  }));

  res.render('loader_private', {
    title: 'Loader Private',
    admin: req.admin,
    uid,
    diagnosis,
    issueGroups,
    stats: {
      ok: recentOk,
      fail: recentFail,
      tickets: snap.activeTickets.length,
      limited: snap.uidHits.filter((h) => h.limited).length,
      ipWatch: snap.ipWatch.length,
    },
    snap,
    emergencies,
    stageEnabled: data.settings.stage_disabled !== true,
    defaultBase: webConfig.publicBaseUrl(req),
    rules: buyerQuota.getRoleRules(data),
    stageLabel: errorCatalog.STAGE_LABEL,
    whoLabel: errorCatalog.WHO_LABEL,
    msg: typeof req.query.ok === 'string' ? req.query.ok : null,
    err: typeof req.query.err === 'string' ? req.query.err : null,
  });
});

/* ------------------------------------------------------------------------- */
/* Aksi perbaikan cepat                                                      */
/* ------------------------------------------------------------------------- */

exports.fix = asyncHandler(async (req, res) => {
  const action = String(req.body.action || '');
  const uid = String(req.body.uid || '').trim();
  if (!UID_RE.test(uid)) return back(res, '', 'err', 'UID tidak valid.');

  if (action === 'unban') {
    let found = false;
    await store.update((db) => {
      if (!db.whitelist[uid]) return;
      db.whitelist[uid].status = 'active';
      found = true;
    });
    return back(res, uid, found ? 'ok' : 'err', found ? `UID ${uid} di-unban.` : 'UID tidak ditemukan.');
  }

  if (action === 'reset_limits') {
    const data = await store.read();
    const ips = [...new Set((await store.readLogs(500)).filter((l) => l.uid === uid).map((l) => l.ip).filter(Boolean))];
    let cleared = stageSession.resetLimits({ uid });
    for (const ip of ips) cleared += stageSession.resetLimits({ ip });
    void data;
    return back(res, uid, 'ok', cleared ? `Batas loader untuk UID ${uid} dan IP-nya direset.` : 'Tidak ada batas aktif untuk UID ini.');
  }

  if (action === 'bind') {
    const roleId = String(req.body.role_id || '');
    const out = await buyerQuota.bindRoleToUid({ uid, roleId, force: req.body.force === '1' });
    return back(res, uid, out.ok ? 'ok' : 'err', out.ok ? `Role ${out.label} diikat ke UID ${uid}.` : out.message);
  }

  if (action === 'register') {
    const discordId = String(req.body.discord_id || '').trim();
    const roleId = String(req.body.role_id || '');
    const data = await store.read();
    const rule = buyerQuota.getRoleRules(data).find((r) => r.role_id === roleId);
    if (!rule) return back(res, uid, 'err', 'Pilih role yang sudah di-mapping.');
    const { body } = await buyerQuota.addBuyerUid({
      uid,
      discordId,
      discordName: String(req.body.note || '').slice(0, 64),
      requestedScripts: rule.scripts,
      requestedRoleIds: [rule.role_id],
      force: true,
    });
    return back(res, uid, body.ok ? 'ok' : 'err', body.ok ? `UID ${uid} didaftarkan untuk role ${rule.label}.` : body.message || body.error);
  }

  return back(res, uid, 'err', 'Aksi tidak dikenal.');
});

/* ------------------------------------------------------------------------- */
/* Loader Darurat                                                            */
/* ------------------------------------------------------------------------- */

exports.createEmergency = asyncHandler(async (req, res) => {
  const uid = String(req.body.uid || '').trim();
  if (!UID_RE.test(uid)) return back(res, '', 'err', 'UID tidak valid.');
  const data = await store.read();
  if (!data.whitelist[uid]) return back(res, uid, 'err', `UID ${uid} belum terdaftar. Daftarkan dulu.`);

  const base = String(req.body.base || '').trim().replace(/\/+$/, '');
  if (base && !BASE_RE.test(base)) return back(res, uid, 'err', 'Base URL alternatif tidak valid (harus http(s)://domain).');

  const e = await stageSession.createEmergency({
    uid,
    hours: req.body.hours,
    timeout: req.body.timeout,
    baseUrl: base,
    note: req.body.note,
    by: req.admin ? req.admin.username : '',
  });
  return res.redirect(`/admin/loader-private?uid=${uid}&ok=${encodeURIComponent('Loader Darurat dibuat. Unduh di tabel Loader Darurat dan kirim ke buyer.')}&fresh=${e.id}`);
});

exports.revokeEmergency = asyncHandler(async (req, res) => {
  const ok = await stageSession.revokeEmergency(String(req.params.id || ''));
  return back(res, String(req.body.uid || ''), ok ? 'ok' : 'err', ok ? 'Loader Darurat dicabut.' : 'Loader Darurat tidak ditemukan.');
});

exports.downloadEmergency = asyncHandler(async (req, res) => {
  const data = await store.read();
  const e = stageSession.findEmergency(data, String(req.params.id || ''));
  if (!e) return res.status(404).type('text/plain').send('-- Loader Darurat tidak ditemukan');
  const client = req.query.client === 'bothax' ? 'bothax' : 'cgt';
  const out = renderPublicLoader({
    client,
    baseUrl: e.base || webConfig.publicBaseUrl(req),
    stageKey: e.key,
    timeout: e.timeout,
    emergencyId: e.id,
    emergencyUid: e.uid,
    expires: formatWib(e.expires),
  });
  res.type('text/plain');
  res.set('Cache-Control', 'no-store');
  res.set('Content-Disposition', `attachment; filename="loader-darurat-${e.uid}${client === 'bothax' ? '-bothax' : ''}.lua"`);
  return res.send(out);
});

/* ------------------------------------------------------------------------- */
/* Dokumentasi                                                               */
/* ------------------------------------------------------------------------- */

function docsLocals(req) {
  return {
    catalog: errorCatalog.CATALOG,
    stageLabel: errorCatalog.STAGE_LABEL,
    whoLabel: errorCatalog.WHO_LABEL,
    baseUrl: webConfig.publicBaseUrl(req),
  };
}

exports.docs = asyncHandler(async (req, res) => {
  res.render('loader_docs', { title: 'Panduan Error Loader', admin: req.admin, isAdmin: true, ...docsLocals(req), msg: null, err: null });
});

exports.publicHelp = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.render('loader_help', { title: 'Bantuan Loader', ...docsLocals(req) });
});
