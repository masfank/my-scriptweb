'use strict';

const store = require('../db/store');

const UID_RE = /^\d{1,19}$/;
const DISCORD_ID_RE = /^\d{15,22}$/;
const ROLE_ID_RE = /^\d{15,22}$/;
const MAX_UIDS = 100;

function normalizeRoleIds(raw) {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(raw.map((s) => String(s || '').trim()).filter((s) => ROLE_ID_RE.test(s)))
    );
  }
  const single = String(raw || '').trim();
  return ROLE_ID_RE.test(single) ? [single] : [];
}

function getRoleRules(db) {
  const list = db.settings && db.settings.bot_config && db.settings.bot_config.role_scripts;
  if (!Array.isArray(list)) return [];
  return list
    .filter((rule) => rule && ROLE_ID_RE.test(String(rule.role_id || '')))
    .map((rule) => ({
      role_id: String(rule.role_id),
      label: typeof rule.label === 'string' && rule.label.trim() ? rule.label.trim() : String(rule.role_id),
      scripts: Array.isArray(rule.scripts) ? rule.scripts.filter((s) => typeof s === 'string' && s) : [],
      max_uids:
        Number.isInteger(rule.max_uids) && rule.max_uids >= 1 && rule.max_uids <= MAX_UIDS
          ? rule.max_uids
          : 1,
    }));
}

function ownerUids(db, discordId) {
  return Object.entries(db.whitelist || {}).filter(([, entry]) => entry && entry.discord_id === discordId);
}

function uidMatchesRule(entry, rule) {
  const scripts = Array.isArray(entry && entry.scripts) ? entry.scripts : [];
  return rule.scripts.some((script) => scripts.includes(script));
}

/**
 * Role yang terikat ke satu UID. UID baru menyimpan `roles` eksplisit (role saat
 * didaftarkan), jadi buyer dengan 2 role bisa memakai UID berbeda per role.
 * Entri lama tanpa `roles` jatuh ke tebakan lama: role yang script-nya ada di UID.
 */
function entryRoleIds(entry, rules) {
  if (entry && Array.isArray(entry.roles)) {
    return entry.roles.filter((id) => ROLE_ID_RE.test(String(id))).map(String);
  }
  return rules.filter((rule) => uidMatchesRule(entry, rule)).map((rule) => rule.role_id);
}

/**
 * Lepas role dari satu UID dan cabut script yang hanya disediakan role itu.
 * Script dari role lain yang masih terikat ke UID ini, script default, dan
 * script tambahan manual (bukan milik role mana pun) tetap ada.
 */
function detachRolesFromEntry(entry, rules, dropIds, keepScripts) {
  const bound = entryRoleIds(entry, rules);
  const drop = bound.filter((id) => dropIds.includes(id));
  if (drop.length === 0) return { changed: false, removed: [] };

  const remaining = bound.filter((id) => !drop.includes(id));
  const keep = new Set(keepScripts);
  rules
    .filter((rule) => remaining.includes(rule.role_id))
    .forEach((rule) => rule.scripts.forEach((script) => keep.add(script)));
  const dropScripts = new Set(
    rules.filter((rule) => drop.includes(rule.role_id)).flatMap((rule) => rule.scripts)
  );

  const cur = Array.isArray(entry.scripts) ? entry.scripts : [];
  const removed = cur.filter((script) => dropScripts.has(script) && !keep.has(script));
  entry.scripts = cur.filter((script) => !removed.includes(script));
  entry.roles = remaining;
  return { changed: true, removed };
}

function roleMax(db, discordId, rule) {
  const buyer = (db.buyers && db.buyers[discordId]) || {};
  if (!rule) {
    return Number.isInteger(buyer.max_uids) && buyer.max_uids >= 1
      ? Math.min(buyer.max_uids, MAX_UIDS)
      : 1;
  }
  const override = buyer.roles && buyer.roles[rule.role_id];
  if (override && Number.isInteger(override.max_uids) && override.max_uids >= 1) {
    return Math.min(override.max_uids, MAX_UIDS);
  }
  return rule.max_uids;
}

function scopeUids(db, discordId, rule, rules) {
  return ownerUids(db, discordId)
    .filter(([, entry]) => {
      const bound = entryRoleIds(entry, rules);
      return rule ? bound.includes(rule.role_id) : bound.length === 0;
    })
    .map(([uid]) => uid);
}

function quotaScope(db, discordId, rule, rules) {
  const uids = scopeUids(db, discordId, rule, rules);
  return {
    role_id: rule ? rule.role_id : null,
    label: rule ? rule.label : 'Umum',
    used: uids.length,
    max: roleMax(db, discordId, rule),
    uids,
  };
}

function quotaScopes(db, discordId, rules = getRoleRules(db), includeGeneral = true) {
  const rows = rules.map((rule) => quotaScope(db, discordId, rule, rules));
  const general = quotaScope(db, discordId, null, rules);
  if (!includeGeneral) return rows;
  return rules.length === 0 || general.used > 0 ? [...rows, general] : rows;
}
/**
 * Dulu: role baru otomatis menempel ke SEMUA UID buyer (bug: beli 2 role, 1 UID
 * langsung dapat dua-duanya). Sekarang role hanya terikat lewat `!add <uid> <role>`
 * atau admin `!bind`. Fungsi ini hanya menyinkronkan script untuk UID yang
 * memang sudah terikat ke role tersebut (mis. setelah mapping script role diubah).
 */
async function grantRoleScriptsToUids({ discordId, roleId }) {
  const cleanDiscordId = typeof discordId === 'string' ? discordId.trim() : '';
  const cleanRoleId = normalizeRoleIds(roleId)[0] || '';
  if (!DISCORD_ID_RE.test(cleanDiscordId) || !cleanRoleId) return 0;

  let granted = 0;
  await store.update((db) => {
    const rules = getRoleRules(db);
    const rule = rules.find((r) => r.role_id === cleanRoleId);
    if (!rule || rule.scripts.length === 0) return;
    for (const entry of Object.values(db.whitelist || {})) {
      if (!entry || entry.discord_id !== cleanDiscordId || !Array.isArray(entry.roles)) continue;
      if (!entry.roles.includes(cleanRoleId)) continue;
      const cur = Array.isArray(entry.scripts) ? entry.scripts : [];
      const missing = rule.scripts.filter((script) => !cur.includes(script));
      if (missing.length === 0) continue;
      entry.scripts = [...cur, ...missing];
      granted += 1;
    }
  });
  return granted;
}

function cleanKeepScripts(keepScripts) {
  return Array.isArray(keepScripts) ? keepScripts.filter((s) => typeof s === 'string') : [];
}

function detachFromOwner(db, discordId, dropIds, keepScripts, { explicitOnly = false } = {}) {
  const rules = getRoleRules(db);
  const keep = cleanKeepScripts(keepScripts);
  const removedAll = new Set();
  const uidList = [];
  let changed = 0;
  let emptied = 0;
  for (const [uid, entry] of Object.entries(db.whitelist || {})) {
    if (!entry || entry.discord_id !== discordId) continue;
    /* explicitOnly: hanya UID yang role-nya tercatat (bukan ditebak dari script) */
    if (explicitOnly && !Array.isArray(entry.roles)) continue;
    const out = detachRolesFromEntry(entry, rules, dropIds, keep);
    if (!out.changed) continue;
    changed += 1;
    uidList.push(uid);
    out.removed.forEach((s) => removedAll.add(s));
    if (entry.scripts.length === 0) emptied += 1;
  }
  return { uids: changed, uidList, scripts: Array.from(removedAll), emptied };
}

/**
 * Cabut beberapa role sekaligus dari semua UID milik buyer.
 * Dipakai sinkron otomatis (bot/roleSync.js). explicitOnly = jangan sentuh UID lama
 * yang role-nya hanya ditebak dari script.
 */
async function revokeRolesForOwner({ discordId, roleIds = [], keepScripts = [], explicitOnly = false }) {
  const cleanDiscordId = typeof discordId === 'string' ? discordId.trim() : '';
  const ids = normalizeRoleIds(roleIds);
  if (!DISCORD_ID_RE.test(cleanDiscordId) || ids.length === 0) return { uids: 0, uidList: [], scripts: [], emptied: 0 };
  let result = { uids: 0, uidList: [], scripts: [], emptied: 0 };
  await store.update((db) => {
    result = detachFromOwner(db, cleanDiscordId, ids, keepScripts, { explicitOnly });
  });
  return result;
}

async function revokeRoleScriptsFromUids({ discordId, roleId, keepScripts = [] }) {
  const cleanDiscordId = typeof discordId === 'string' ? discordId.trim() : '';
  const cleanRoleId = normalizeRoleIds(roleId)[0] || '';
  if (!DISCORD_ID_RE.test(cleanDiscordId) || !cleanRoleId) {
    return { uids: 0, scripts: [], emptied: 0 };
  }
  let result = { uids: 0, scripts: [], emptied: 0 };
  await store.update((db) => {
    result = detachFromOwner(db, cleanDiscordId, [cleanRoleId], keepScripts);
  });
  return result;
}

async function revokeUnheldRoleScripts({ discordId, heldRoleIds = [], keepScripts = [] }) {
  const cleanDiscordId = typeof discordId === 'string' ? discordId.trim() : '';
  if (!DISCORD_ID_RE.test(cleanDiscordId)) return { uids: 0, scripts: [], emptied: 0 };
  let result = { uids: 0, scripts: [], emptied: 0 };
  await store.update((db) => {
    const held = normalizeRoleIds(heldRoleIds);
    const unheld = getRoleRules(db).filter((r) => !held.includes(r.role_id)).map((r) => r.role_id);
    if (unheld.length === 0) return;
    result = detachFromOwner(db, cleanDiscordId, unheld, keepScripts);
  });
  return result;
}

async function resolveScripts(requested) {
  const data = await store.read();
  const files = await store.listScripts();
  const available = Array.from(
    new Set([...Object.keys(data.scripts), ...files.map((f) => f.name)])
  ).sort((a, b) => a.localeCompare(b));

  if (Array.isArray(requested) && requested.length > 0) {
    const valid = requested
      .map((s) => String(s || '').trim())
      .filter((s) => store.isSafeName(s) && available.includes(s));
    return Array.from(new Set(valid));
  }
  return available;
}

async function addBuyerUid({
  uid,
  discordId,
  discordName = '',
  requestedScripts,
  requestedRoleIds,
  heldRoleIds,
  includeGeneral = false,
  requestedMax,
  force = false,
}) {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  const cleanDiscordId = typeof discordId === 'string' ? discordId.trim() : '';
  const cleanName = typeof discordName === 'string' ? discordName.trim().slice(0, 200) : '';

  if (!UID_RE.test(cleanUid)) {
    return { status: 400, body: { ok: false, error: 'invalid_uid', message: 'UID harus angka 1–19 digit.' } };
  }
  if (!DISCORD_ID_RE.test(cleanDiscordId)) {
    return { status: 400, body: { ok: false, error: 'invalid_discord_id', message: 'Discord ID tidak valid.' } };
  }

  const scripts = await resolveScripts(requestedScripts);
  if (scripts.length === 0) {
    return { status: 400, body: { ok: false, error: 'no_scripts', message: 'Belum ada script tersedia di panel.' } };
  }

  const cleanRoleIds = normalizeRoleIds(requestedRoleIds);
  const cleanHeldRoleIds = normalizeRoleIds(heldRoleIds);
  let outcome = null;
  await store.update((db) => {
    const existing = db.whitelist[cleanUid];
    if (existing && existing.discord_id && existing.discord_id !== cleanDiscordId && !force) {
      outcome = {
        status: 409,
        body: { ok: false, error: 'uid_taken', message: `UID ${cleanUid} sudah terdaftar oleh buyer lain.` },
      };
      return;
    }

    const rules = getRoleRules(db);
    const selected = cleanRoleIds
      .map((id) => rules.find((rule) => rule.role_id === id))
      .filter(Boolean);
    if (cleanRoleIds.length > 0 && selected.length !== cleanRoleIds.length) {
      outcome = {
        status: 400,
        body: {
          ok: false,
          error: 'invalid_role',
          message: 'Role buyer tidak ditemukan di mapping script.',
        },
      };
      return;
    }

    const scopes = selected.length > 0 || includeGeneral ? [...selected] : [null];
    if (includeGeneral) scopes.push(null);

    let requestedGeneralMax = 0;
    if (selected.length === 0) {
      const reqMax = Number(requestedMax);
      if (Number.isInteger(reqMax) && reqMax >= 1 && reqMax <= MAX_UIDS) requestedGeneralMax = reqMax;
    }

    const checks = scopes.map((rule) => {
      const currentUids = scopeUids(db, cleanDiscordId, rule, rules);
      const max = rule
        ? roleMax(db, cleanDiscordId, rule)
        : Math.max(roleMax(db, cleanDiscordId, null), requestedGeneralMax);
      const alreadyCounted = existing ? currentUids.includes(cleanUid) : false;
      return {
        rule,
        max,
        uids: currentUids,
        used: currentUids.length + (alreadyCounted ? 0 : 1),
      };
    });

    const failed = force ? [] : checks.filter((check) => check.used > check.max);
    if (failed.length > 0) {
      const detail = failed
        .map((check) => `${check.rule ? check.rule.label : 'Umum'} ${check.used - 1}/${check.max}`)
        .join(', ');
      outcome = {
        status: 403,
        body: {
          ok: false,
          error: 'quota_exceeded',
          message: `Kuota UID penuh (${detail}). Hubungi admin untuk tambah slot.`,
          used: failed[0].used - 1,
          max: failed[0].max,
          uids: failed[0].uids,
          quotas: checks.map((check) => ({
            role_id: check.rule ? check.rule.role_id : null,
            label: check.rule ? check.rule.label : 'Umum',
            used: check.used - 1,
            max: check.max,
          })),
        },
      };
      return;
    }

    const now = new Date().toISOString();
    const buyer = db.buyers[cleanDiscordId] || { max_uids: 1, roles: {} };
    if (!buyer.roles || typeof buyer.roles !== 'object' || Array.isArray(buyer.roles)) buyer.roles = {};
    if (requestedGeneralMax > buyer.max_uids) buyer.max_uids = requestedGeneralMax;
    if (cleanName) buyer.note = cleanName;
    buyer.updated_at = now;
    db.buyers[cleanDiscordId] = buyer;

    const boundIds = selected.map((rule) => rule.role_id);
    if (existing) {
      const ownerChanged = Boolean(existing.discord_id) && existing.discord_id !== cleanDiscordId;
      const prevRoles = ownerChanged ? [] : entryRoleIds(existing, rules);
      existing.status = 'active';
      existing.discord_id = cleanDiscordId;
      /* Role hanya menempel ke UID yang didaftarkan untuk role itu. */
      existing.roles = Array.from(new Set([...prevRoles, ...boundIds]));
      existing.scripts = Array.from(new Set([...(ownerChanged ? [] : existing.scripts || []), ...scripts]));
      if (cleanName && !existing.note) existing.note = cleanName;
    } else {
      db.whitelist[cleanUid] = {
        status: 'active',
        scripts,
        roles: boundIds,
        discord_id: cleanDiscordId,
        note: cleanName || `Discord ${cleanDiscordId}`,
        created_at: now,
        last_check: null,
        check_count: 0,
      };
    }

    const updatedRules = getRoleRules(db);
    const displayRules = cleanHeldRoleIds.length > 0
      ? updatedRules.filter((rule) => cleanHeldRoleIds.includes(rule.role_id))
      : selected.length > 0 ? selected : [];
    const quotas = quotaScopes(db, cleanDiscordId, displayRules);
    const primary = quotaScope(db, cleanDiscordId, scopes[0] || null, updatedRules);
    outcome = {
      status: 200,
      body: {
        ok: true,
        uid: cleanUid,
        discord_id: cleanDiscordId,
        used: primary.used,
        max: primary.max,
        uids: primary.uids,
        quotas,
        role_ids: cleanRoleIds,
        scripts: db.whitelist[cleanUid].scripts,
      },
    };
  });

  return outcome;
}

/** nama script → id mitra (loader mitra / script daftar UID mitra). */
function partnerScriptMap(data) {
  const out = {};
  for (const [name, meta] of Object.entries(data.scripts || {})) if (meta && meta.partner) out[name] = meta.partner;
  const ps = (data.settings && data.settings.partners) || {};
  for (const [id, p] of Object.entries(ps)) {
    if (p.loader_script) out[p.loader_script] = id;
    for (const s of p.scripts || []) if (s && s.name) out[s.name] = id;
  }
  return out;
}

async function getBuyerInfo(discordId, heldRoleIds, { includeBound = false } = {}) {
  const cleanDiscordId = typeof discordId === 'string' ? discordId.trim() : '';
  if (!DISCORD_ID_RE.test(cleanDiscordId)) {
    return { status: 400, body: { ok: false, error: 'invalid_discord_id' } };
  }

  const data = await store.read();
  const allRules = getRoleRules(data);
  const uids = Object.entries(data.whitelist)
    .filter(([, item]) => item.discord_id === cleanDiscordId)
    .map(([uid, item]) => ({
      uid,
      status: item.status,
      scripts: item.scripts,
      char_name: item.char_name || '',
      last_check: item.last_check || null,
      check_count: item.check_count || 0,
      roles: entryRoleIds(item, allRules).map((id) => {
        const rule = allRules.find((r) => r.role_id === id);
        return { role_id: id, label: rule ? rule.label : id };
      }),
    }));

  const held = normalizeRoleIds(heldRoleIds);
  /* includeBound: role yang sudah terikat ke UID buyer tetap ditampilkan walau role
   * Discord-nya tidak (lagi) dipegang — supaya buyer/admin melihat UID-nya ada di mana. */
  const bound = includeBound ? uids.flatMap((u) => u.roles.map((r) => r.role_id)) : [];
  const show = [...new Set([...held, ...bound])];
  const rules = show.length > 0 ? allRules.filter((rule) => show.includes(rule.role_id)) : allRules;
  const partnerOf = partnerScriptMap(data);
  const quotas = quotaScopes(data, cleanDiscordId, rules, held.length === 0).map((q) => {
    const rule = q.role_id && allRules.find((r) => r.role_id === q.role_id);
    const pid = rule && rule.scripts.map((s) => partnerOf[s]).find(Boolean);
    return pid ? { ...q, partner: pid } : q;
  });
  for (const u of uids) u.partnerScripts = (u.scripts || []).filter((s) => partnerOf[s]);
  const totalMax = quotas.reduce((sum, scope) => sum + scope.max, 0) || 1;

  return {
    status: 200,
    body: { ok: true, discord_id: cleanDiscordId, used: uids.length, max: totalMax, uids, quotas },
  };
}

async function setBuyerMax({ discordId, roleId, maxUids, note = '' }) {
  const cleanDiscordId = typeof discordId === 'string' ? discordId.trim() : '';
  const maxNum = Number(maxUids);
  const cleanNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';
  const cleanRoleIds = normalizeRoleIds(roleId);

  if (!DISCORD_ID_RE.test(cleanDiscordId)) {
    return { status: 400, body: { ok: false, error: 'invalid_discord_id', message: 'Discord ID tidak valid.' } };
  }
  if (roleId && cleanRoleIds.length === 0) {
    return { status: 400, body: { ok: false, error: 'invalid_role', message: 'Role ID tidak valid.' } };
  }
  if (!Number.isInteger(maxNum) || maxNum < 1 || maxNum > MAX_UIDS) {
    return { status: 400, body: { ok: false, error: 'invalid_max', message: `max_uids harus angka bulat 1–${MAX_UIDS}.` } };
  }

  const cleanRoleId = cleanRoleIds[0] || '';
  let outcome = null;
  await store.update((db) => {
    const rule = cleanRoleId ? getRoleRules(db).find((r) => r.role_id === cleanRoleId) : null;
    if (cleanRoleId && !rule) {
      outcome = {
        status: 400,
        body: { ok: false, error: 'invalid_role', message: 'Role belum di-mapping di panel Bot.' },
      };
      return;
    }

    const label = rule ? rule.label : 'Umum';
    const now = new Date().toISOString();
    const prev = db.buyers[cleanDiscordId] || {};
    const roles = prev.roles && typeof prev.roles === 'object' && !Array.isArray(prev.roles) ? { ...prev.roles } : {};
    if (cleanRoleId) {
      roles[cleanRoleId] = {
        max_uids: maxNum,
        note: cleanNote || (roles[cleanRoleId] && roles[cleanRoleId].note) || label,
        updated_at: now,
      };
    }

    db.buyers[cleanDiscordId] = {
      ...prev,
      max_uids: cleanRoleId ? Number(prev.max_uids) || 1 : maxNum,
      note: cleanNote || prev.note || (cleanRoleId ? label : ''),
      roles,
      updated_at: now,
    };
    outcome = {
      status: 200,
      body: {
        ok: true,
        discord_id: cleanDiscordId,
        scope: cleanRoleId ? 'role' : 'general',
        role_id: cleanRoleId || null,
        label,
        max_uids: maxNum,
      },
    };
  });

  return outcome;
}

async function removeBuyerUid({ uid, discordId = '', force = false }) {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  const cleanDiscordId = typeof discordId === 'string' ? discordId.trim() : '';

  if (!UID_RE.test(cleanUid)) {
    return { status: 400, body: { ok: false, error: 'invalid_uid', message: 'UID tidak valid.' } };
  }

  let outcome = null;
  await store.update((db) => {
    const entry = db.whitelist[cleanUid];
    if (!entry) {
      outcome = { status: 404, body: { ok: false, error: 'not_found', message: `UID ${cleanUid} tidak ditemukan.` } };
      return;
    }
    if (!force && entry.discord_id !== cleanDiscordId) {
      outcome = { status: 403, body: { ok: false, error: 'forbidden', message: 'UID ini bukan milikmu.' } };
      return;
    }
    delete db.whitelist[cleanUid];
    outcome = { status: 200, body: { ok: true, removed: cleanUid } };
  });

  return outcome;
}

/** Admin: ikat role ke UID yang sudah ada (cek kuota kecuali force). */
async function bindRoleToUid({ uid, roleId, force = false }) {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  const cleanRoleId = normalizeRoleIds(roleId)[0] || '';
  if (!UID_RE.test(cleanUid)) return { ok: false, message: 'UID tidak valid.' };
  if (!cleanRoleId) return { ok: false, message: 'Role tidak valid.' };

  let out = null;
  await store.update((db) => {
    const entry = db.whitelist[cleanUid];
    if (!entry) { out = { ok: false, message: `UID ${cleanUid} tidak ditemukan.` }; return; }
    const rules = getRoleRules(db);
    const rule = rules.find((r) => r.role_id === cleanRoleId);
    if (!rule) { out = { ok: false, message: 'Role belum di-mapping ke script di panel Bot.' }; return; }
    const bound = entryRoleIds(entry, rules);
    if (bound.includes(cleanRoleId)) {
      entry.roles = bound;
      out = { ok: true, already: true, label: rule.label, scripts: entry.scripts };
      return;
    }
    if (entry.discord_id && !force) {
      const used = scopeUids(db, entry.discord_id, rule, rules).length;
      const max = roleMax(db, entry.discord_id, rule);
      if (used >= max) {
        out = { ok: false, message: `Kuota role ${rule.label} buyer ini penuh (${used}/${max}). Naikkan dengan setmax atau tambah --force.` };
        return;
      }
    }
    entry.roles = [...bound, cleanRoleId];
    entry.scripts = Array.from(new Set([...(entry.scripts || []), ...rule.scripts]));
    out = { ok: true, label: rule.label, scripts: entry.scripts };
  });
  return out;
}

async function unbindRoleFromUid({ uid, roleId, keepScripts = [] }) {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  const cleanRoleId = normalizeRoleIds(roleId)[0] || '';
  if (!UID_RE.test(cleanUid)) return { ok: false, message: 'UID tidak valid.' };
  if (!cleanRoleId) return { ok: false, message: 'Role tidak valid.' };

  let out = null;
  await store.update((db) => {
    const entry = db.whitelist[cleanUid];
    if (!entry) { out = { ok: false, message: `UID ${cleanUid} tidak ditemukan.` }; return; }
    const res = detachRolesFromEntry(entry, getRoleRules(db), [cleanRoleId], cleanKeepScripts(keepScripts));
    if (!res.changed) { out = { ok: false, message: 'Role itu tidak terikat ke UID ini.' }; return; }
    out = { ok: true, removed: res.removed, scripts: entry.scripts };
  });
  return out;
}

module.exports = {
  entryRoleIds,
  bindRoleToUid,
  unbindRoleFromUid,
  UID_RE,
  DISCORD_ID_RE,
  ROLE_ID_RE,
  addBuyerUid,
  getBuyerInfo,
  setBuyerMax,
  removeBuyerUid,
  getRoleRules,
  grantRoleScriptsToUids,
  revokeRoleScriptsFromUids,
  revokeUnheldRoleScripts,
  revokeRolesForOwner,
  /* defaultMax: kuota bawaan role (tanpa override buyer) — panel menyembunyikan baris yang belum dipakai & masih default */
  getBuyerQuotaOverview: (data, discordId) => {
    const rules = getRoleRules(data);
    return quotaScopes(data, discordId, rules).map((q) => {
      const rule = q.role_id ? rules.find((r) => r.role_id === q.role_id) : null;
      return { ...q, defaultMax: rule ? rule.max_uids : 1 };
    });
  },
};
