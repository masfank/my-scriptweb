'use strict';

const store = require('../db/store');
const asyncHandler = require('../middleware/asyncHandler');
const buyerQuota = require('../utils/buyerQuota');
const { inferScriptClient } = require('../utils/scriptClient');
const { getBotStatus, getGuildRoles, syncAllRoles } = require('../bot/discordBot');
const roleSync = require('../bot/roleSync');
const { formatWib, timeAgo } = require('../utils/time');

const ROLE_ID_RE = /^\d{15,22}$/;

function parseRoleIds(raw) {
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter((s) => ROLE_ID_RE.test(s))
    )
  );
}

exports.showPage = asyncHandler(async (req, res) => {
  const data = await store.read();
  const files = await store.listScripts();
  const scripts = Array.from(new Set([...Object.keys(data.scripts), ...files.map((f) => f.name)])).sort((a, b) =>
    a.localeCompare(b)
  );

  const cfg = (data.settings && data.settings.bot_config) || {};
  const botConfig = {
    prefix: (typeof cfg.prefix === 'string' && cfg.prefix.trim()) || (process.env.BOT_PREFIX || '!').trim() || '!',
    buyer_role_ids: Array.isArray(cfg.buyer_role_ids) ? cfg.buyer_role_ids : [],
    admin_role_ids: Array.isArray(cfg.admin_role_ids) ? cfg.admin_role_ids : [],
    default_scripts: Array.isArray(cfg.default_scripts) ? cfg.default_scripts : [],
    role_scripts: Array.isArray(cfg.role_scripts) ? cfg.role_scripts : [],
    auto_sync: cfg.auto_sync !== false,
  };

  /* info tambahan untuk tampilan: client tiap script, script milik mitra, UID per role */
  const scriptInfo = {};
  const fileSet = new Set(files.map((f) => f.name));
  for (const name of scripts) {
    const meta = data.scripts[name] || {};
    scriptInfo[name] = { client: inferScriptClient(name, meta), partner: meta.partner || '', missing: !fileSet.has(name) };
  }
  const rules = buyerQuota.getRoleRules(data);
  const roleUidCount = {};
  for (const entry of Object.values(data.whitelist || {})) {
    for (const id of buyerQuota.entryRoleIds(entry, rules)) roleUidCount[id] = (roleUidCount[id] || 0) + 1;
  }
  const roleNames = Object.fromEntries(getGuildRoles().map((r) => [r.id, r.name]));

  const uidCounts = {};
  for (const entry of Object.values(data.whitelist || {})) {
    if (entry.discord_id) uidCounts[entry.discord_id] = (uidCounts[entry.discord_id] || 0) + 1;
  }

  const buyers = Object.entries(data.buyers || {})
    .map(([discord_id, info]) => ({
      discord_id,
      note: info.note || '',
      max_uids: info.max_uids || 1,
      used_uids: uidCounts[discord_id] || 0,
      quotas: buyerQuota.getBuyerQuotaOverview(data, discord_id),
    }))
    .sort((a, b) => a.discord_id.localeCompare(b.discord_id));

  res.render('bot', {
    title: 'Bot Discord',
    admin: req.admin,
    botStatus: getBotStatus(),
    discordRoles: getGuildRoles(),
    botConfig,
    scripts,
    scriptInfo,
    roleUidCount,
    roleNames,
    buyers,
    sync: (() => {
      const s = roleSync.status(data);
      return {
        ...s,
        lastSweepDisplay: s.lastSweep ? `${formatWib(s.lastSweep.at)} (${timeAgo(s.lastSweep.at)})` : '',
        events: s.events.slice(0, 10).map((e) => ({ ...e, when: formatWib(e.at), ago: timeAgo(e.at) })),
      };
    })(),
    msg: typeof req.query.ok === 'string' ? req.query.ok : null,
    err: typeof req.query.err === 'string' ? req.query.err : null,
  });
});

exports.saveConfig = asyncHandler(async (req, res) => {
  const prefixRaw = typeof req.body.prefix === 'string' ? req.body.prefix.trim() : '';
  const prefix = prefixRaw.slice(0, 5) || '!';
  const buyerRoleIds = parseRoleIds(req.body.buyer_role_ids);
  const adminRoleIds = parseRoleIds(req.body.admin_role_ids);

  const rawScripts = Array.isArray(req.body.default_scripts)
    ? req.body.default_scripts
    : typeof req.body.default_scripts === 'string' && req.body.default_scripts.trim()
      ? [req.body.default_scripts]
      : [];
  const defaultScripts = Array.from(
    new Set(rawScripts.map((s) => String(s || '').trim()).filter((s) => store.isSafeName(s)))
  );

  await store.update((db) => {
    const prev = (db.settings && db.settings.bot_config) || {};
    db.settings.bot_config = {
      prefix,
      buyer_role_ids: buyerRoleIds,
      admin_role_ids: adminRoleIds,
      default_scripts: defaultScripts,
      role_scripts: Array.isArray(prev.role_scripts) ? prev.role_scripts : [],
      auto_sync: req.body.auto_sync === '1',
    };
  });

  return res.redirect('/admin/bot?ok=' + encodeURIComponent('Pengaturan Bot Discord disimpan dan langsung aktif.') + '#settings');
});

exports.addRoleScript = asyncHandler(async (req, res) => {
  const roleId = typeof req.body.role_id === 'string' ? req.body.role_id.trim() : '';
  const label = typeof req.body.label === 'string' ? req.body.label.trim().slice(0, 64) : '';
  const maxRaw = req.body.max_uids === undefined || req.body.max_uids === '' ? 1 : Number(req.body.max_uids);
  const maxUids = Number.isInteger(maxRaw) && maxRaw >= 1 && maxRaw <= 100 ? maxRaw : null;
  const rawScripts = Array.isArray(req.body.scripts)
    ? req.body.scripts
    : typeof req.body.scripts === 'string' && req.body.scripts.trim()
      ? [req.body.scripts]
      : [];
  const scripts = Array.from(
    new Set(rawScripts.map((s) => String(s || '').trim()).filter((s) => store.isSafeName(s)))
  );

  if (!ROLE_ID_RE.test(roleId)) {
    return res.redirect('/admin/bot?err=' + encodeURIComponent('Role ID Discord harus angka 15–22 digit.'));
  }
  if (maxUids === null) {
    return res.redirect('/admin/bot?err=' + encodeURIComponent('Maksimal UID per buyer harus angka 1–100.'));
  }
  if (scripts.length === 0) {
    return res.redirect('/admin/bot?err=' + encodeURIComponent('Pilih minimal 1 script untuk role tersebut.'));
  }

  await store.update((db) => {
    const prev = (db.settings && db.settings.bot_config) || {};
    const list = Array.isArray(prev.role_scripts) ? [...prev.role_scripts] : [];
    const idx = list.findIndex((item) => item && item.role_id === roleId);
    const entry = { role_id: roleId, label, scripts, max_uids: maxUids };
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);

    db.settings.bot_config = {
      prefix: prev.prefix || '!',
      buyer_role_ids: Array.isArray(prev.buyer_role_ids) ? prev.buyer_role_ids : [],
      admin_role_ids: Array.isArray(prev.admin_role_ids) ? prev.admin_role_ids : [],
      default_scripts: Array.isArray(prev.default_scripts) ? prev.default_scripts : [],
      role_scripts: list,
      ...(prev.auto_sync === false ? { auto_sync: false } : {}),
    };
  });

  return res.redirect('/admin/bot?ok=' + encodeURIComponent(`Mapping role ${label || roleId} → ${scripts.join(', ')} disimpan (maks ${maxUids} UID/buyer).`));
});

/** Tombol "Sinkron sekarang": cek role Discord semua buyer, cabut yang sudah tidak dimiliki. */
exports.syncRoles = asyncHandler(async (req, res) => {
  const r = await syncAllRoles({ explicitOnly: req.body.include_legacy !== '1' });
  if (!r.ok) return res.redirect('/admin/bot?err=' + encodeURIComponent(r.message || 'Sinkron gagal.') + '#sync');
  const msg = r.changed.length
    ? `${r.checked} buyer dicek, akses ${r.changed.length} buyer dicabut (lihat riwayat).`
    : `${r.checked} buyer dicek — semua sesuai role Discord.`;
  return res.redirect('/admin/bot?ok=' + encodeURIComponent(msg) + '#sync');
});

exports.removeRoleScript = asyncHandler(async (req, res) => {
  const roleId = typeof req.params.roleId === 'string' ? req.params.roleId.trim() : '';
  if (!ROLE_ID_RE.test(roleId)) {
    return res.redirect('/admin/bot?err=' + encodeURIComponent('Role ID tidak valid.'));
  }

  await store.update((db) => {
    const prev = (db.settings && db.settings.bot_config) || {};
    const list = Array.isArray(prev.role_scripts) ? prev.role_scripts.filter((item) => item && item.role_id !== roleId) : [];
    db.settings.bot_config = {
      ...prev,
      role_scripts: list,
    };
  });

  return res.redirect('/admin/bot?ok=' + encodeURIComponent(`Mapping role ${roleId} dihapus.`));
});

exports.setMaxWeb = asyncHandler(async (req, res) => {
  const outcome = await buyerQuota.setBuyerMax({
    discordId: req.body.discord_id,
    roleId: req.body.role_id,
    maxUids: req.body.max_uids,
    note: req.body.note,
  });
  if (!outcome.body.ok) {
    return res.redirect('/admin/bot?err=' + encodeURIComponent(outcome.body.message || outcome.body.error) + '#slot');
  }
  const scope = outcome.body.role_id ? `role ${outcome.body.label}` : 'kuota umum';
  return res.redirect('/admin/bot?ok=' + encodeURIComponent(`Kuota ${scope} untuk ${outcome.body.discord_id} diatur ke ${outcome.body.max_uids}.`) + '#slot');
});

exports.addUid = asyncHandler(async (req, res) => {
  const outcome = await buyerQuota.addBuyerUid({
    uid: req.body.uid,
    discordId: req.body.discord_id,
    discordName: req.body.discord_name,
    requestedScripts: req.body.scripts,
    requestedRoleIds: req.body.role_ids || req.body.role_id,
    requestedMax: req.body.max_uids,
  });
  return res.status(outcome.status).json(outcome.body);
});

exports.getBuyer = asyncHandler(async (req, res) => {
  const outcome = await buyerQuota.getBuyerInfo(req.params.discordId);
  return res.status(outcome.status).json(outcome.body);
});

exports.setMax = asyncHandler(async (req, res) => {
  const outcome = await buyerQuota.setBuyerMax({
    discordId: req.body.discord_id,
    roleId: req.body.role_id,
    maxUids: req.body.max_uids,
    note: req.body.note,
  });
  return res.status(outcome.status).json(outcome.body);
});

exports.removeUid = asyncHandler(async (req, res) => {
  const outcome = await buyerQuota.removeBuyerUid({
    uid: req.body.uid,
    discordId: req.body.discord_id,
    force: req.body.force === true || req.body.force === '1',
  });
  return res.status(outcome.status).json(outcome.body);
});
