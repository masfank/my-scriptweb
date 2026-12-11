'use strict';

/**
 * bot/roleSync.js — cabut akses script otomatis saat role Discord buyer hilang.
 *
 * Tiga jalur:
 *   1. guildMemberUpdate  — role dicabut di Discord → role itu dilepas dari UID buyer.
 *   2. guildMemberRemove  — buyer keluar / di-kick → semua role ter-mapping dilepas.
 *   3. sweep()            — saat bot online + tiap SWEEP_MS: cek semua buyer sekaligus,
 *                           menangkap perubahan yang terjadi saat bot mati.
 * Cadangan manual: !sync @buyer / !sync (semua) dan tombol di panel Bot Discord.
 *
 * Butuh "Server Members Intent" (privileged) di Discord Developer Portal. Tanpa itu
 * bot tetap jalan seperti biasa, hanya sinkron otomatis yang mati (status di panel).
 *
 * Aman-aman:
 *   - Otomatis hanya menyentuh UID yang role-nya TERCATAT (whitelist[uid].roles).
 *     UID lama yang role-nya ditebak dari script / ditambah manual di panel tidak
 *     dicabut otomatis — gunakan !sync @buyer untuk itu.
 *   - Script default bot tidak pernah dicabut.
 *   - sweep() batal kalau akan mencabut lebih dari separuh buyer sekaligus (tanda
 *     Discord API sedang bermasalah), dan mencatat peringatan.
 */

const store = require('../db/store');
const buyerQuota = require('../utils/buyerQuota');

const SWEEP_MS = 6 * 60 * 60 * 1000;
const MAX_EVENTS = 40;
const MASS_REVOKE_MIN_OWNERS = 4;

/* status di memori untuk panel */
const state = {
  intent: null, // true = Server Members Intent aktif, false = ditolak Discord, null = belum diketahui
  sweeping: false,
};

function enabled(data) {
  const cfg = (data.settings && data.settings.bot_config) || {};
  return cfg.auto_sync !== false;
}

function keepScripts(data) {
  const cfg = (data.settings && data.settings.bot_config) || {};
  return Array.isArray(cfg.default_scripts) ? cfg.default_scripts : [];
}

function mappedRoleIds(data) {
  return buyerQuota.getRoleRules(data).map((r) => r.role_id);
}

function ownersWithUids(data) {
  const set = new Set();
  for (const e of Object.values(data.whitelist || {})) if (e && e.discord_id) set.add(e.discord_id);
  return set;
}

function roleLabels(data, ids) {
  const rules = buyerQuota.getRoleRules(data);
  return ids.map((id) => (rules.find((r) => r.role_id === id) || { label: id }).label);
}

async function recordEvent(ev) {
  try {
    await store.update((db) => {
      const cur = db.settings.role_sync && typeof db.settings.role_sync === 'object' ? db.settings.role_sync : {};
      const events = Array.isArray(cur.events) ? cur.events : [];
      db.settings.role_sync = { ...cur, events: [{ at: new Date().toISOString(), ...ev }, ...events].slice(0, MAX_EVENTS) };
    });
  } catch (err) {
    console.warn('[role-sync] gagal mencatat:', err.message);
  }
}

/**
 * Lepas role dari UID milik satu buyer.
 * @returns {Promise<{uids, uidList, scripts, emptied}>}
 */
async function revoke({ discordId, roleIds, reason, source, explicitOnly = true, label = '' }) {
  const data = await store.read();
  if (!roleIds.length) return { uids: 0, uidList: [], scripts: [], emptied: 0 };
  const out = await buyerQuota.revokeRolesForOwner({ discordId, roleIds, keepScripts: keepScripts(data), explicitOnly });
  if (out.uids > 0) {
    console.log(`[role-sync] ${source}: ${discordId} lepas ${roleIds.join(',')} dari ${out.uidList.join(',')} (${reason})`);
    await recordEvent({
      source,
      discord_id: discordId,
      name: label,
      reason,
      roles: roleLabels(data, roleIds),
      uids: out.uidList,
      scripts: out.scripts,
      emptied: out.emptied,
    });
  }
  return out;
}

/** Event: role member berubah. */
async function onMemberUpdate(oldMember, newMember) {
  const data = await store.read();
  if (!enabled(data)) return;
  if (!ownersWithUids(data).has(newMember.id)) return;
  const mapped = mappedRoleIds(data);
  const has = (m, id) => Boolean(m && m.roles && m.roles.cache && m.roles.cache.has(id));
  /* old member tidak di-cache (partial) → pakai "role yang tidak dipegang sekarang" */
  const drop = oldMember && !oldMember.partial
    ? mapped.filter((id) => has(oldMember, id) && !has(newMember, id))
    : mapped.filter((id) => !has(newMember, id));
  if (!drop.length) return;
  await revoke({
    discordId: newMember.id,
    roleIds: drop,
    reason: 'role dicabut di Discord',
    source: 'otomatis',
    label: newMember.user ? newMember.user.username : '',
  });
}

/** Event: member keluar / di-kick / di-ban dari server. */
async function onMemberRemove(member) {
  const data = await store.read();
  if (!enabled(data)) return;
  if (!ownersWithUids(data).has(member.id)) return;
  /* bot bisa ada di beberapa server: cek apakah buyer masih di server lain */
  const client = member.client;
  if (client) {
    for (const g of client.guilds.cache.values()) {
      if (g.id === member.guild.id) continue;
      const still = await g.members.fetch(member.id).catch(() => null);
      if (still) return onMemberUpdate(null, still);
    }
  }
  await revoke({
    discordId: member.id,
    roleIds: mappedRoleIds(data),
    reason: 'keluar dari server Discord',
    source: 'otomatis',
    label: member.user ? member.user.username : '',
  });
}

/**
 * Cek semua buyer sekaligus.
 * @param {import('discord.js').Client} client
 * @param {{ source?: string, explicitOnly?: boolean, force?: boolean }} opts
 */
async function sweep(client, { source = 'pemeriksaan berkala', explicitOnly = true, force = false } = {}) {
  if (!client || !client.user) return { ok: false, message: 'Bot belum online.' };
  if (state.sweeping) return { ok: false, message: 'Sinkron sedang berjalan.' };
  const data = await store.read();
  if (!force && !enabled(data)) return { ok: false, message: 'Sinkron otomatis dimatikan di pengaturan bot.' };
  state.sweeping = true;
  try {
    const mapped = mappedRoleIds(data);
    const owners = [...ownersWithUids(data)];
    if (!mapped.length || !owners.length) return finishSweep({ ok: true, checked: 0, changed: [] });

    /* role yang dipegang tiap buyer, gabungan semua server tempat bot berada */
    const held = new Map();
    for (const g of client.guilds.cache.values()) {
      let members;
      try {
        members = await g.members.fetch();
        state.intent = true;
      } catch (err) {
        state.intent = false;
        return finishSweep({ ok: false, message: `Tidak bisa membaca daftar member (${err.message}). Aktifkan Server Members Intent.` });
      }
      for (const id of owners) {
        const m = members.get(id);
        if (!m) continue;
        const set = held.get(id) || new Set();
        for (const r of mapped) if (m.roles.cache.has(r)) set.add(r);
        held.set(id, set);
      }
    }

    /* rencana dulu, eksekusi belakangan → bisa dibatalkan kalau mencurigakan */
    const plan = [];
    for (const id of owners) {
      const h = held.get(id);
      const drop = mapped.filter((r) => !h || !h.has(r));
      const bound = Object.values(data.whitelist).some((e) => {
        if (!e || e.discord_id !== id) return false;
        if (explicitOnly && !Array.isArray(e.roles)) return false;
        return buyerQuota.entryRoleIds(e, buyerQuota.getRoleRules(data)).some((r) => drop.includes(r));
      });
      if (bound) plan.push({ id, drop, left: !h });
    }
    if (!force && owners.length >= MASS_REVOKE_MIN_OWNERS && plan.length > owners.length / 2) {
      await recordEvent({ source, reason: `DIBATALKAN: akan mencabut ${plan.length} dari ${owners.length} buyer sekaligus. Cek Discord / jalankan !sync manual.`, roles: [], uids: [], scripts: [] });
      return finishSweep({ ok: false, message: `Dibatalkan: ${plan.length}/${owners.length} buyer akan dicabut sekaligus (mencurigakan).`, checked: owners.length, changed: [] });
    }

    const changed = [];
    for (const p of plan) {
      const out = await revoke({
        discordId: p.id,
        roleIds: p.drop,
        reason: p.left ? 'tidak ada di server Discord' : 'role sudah tidak dimiliki',
        source,
        explicitOnly,
      });
      if (out.uids) changed.push({ discordId: p.id, ...out });
    }
    return finishSweep({ ok: true, checked: owners.length, changed });
  } finally {
    state.sweeping = false;
  }
}

async function finishSweep(result) {
  try {
    await store.update((db) => {
      const cur = db.settings.role_sync && typeof db.settings.role_sync === 'object' ? db.settings.role_sync : {};
      db.settings.role_sync = {
        ...cur,
        last_sweep: { at: new Date().toISOString(), ok: result.ok, checked: result.checked || 0, changed: (result.changed || []).length, message: result.message || '' },
      };
    });
  } catch {
    /* abaikan */
  }
  return result;
}

let timer = null;

/** Pasang listener + jadwal sweep ke client. */
function attach(client, { membersIntent }) {
  state.intent = membersIntent ? null : false;
  if (!membersIntent) return;
  client.on('guildMemberUpdate', (o, n) => onMemberUpdate(o, n).catch((err) => console.warn('[role-sync] update:', err.message)));
  client.on('guildMemberRemove', (m) => onMemberRemove(m).catch((err) => console.warn('[role-sync] remove:', err.message)));
  client.once('ready', () => {
    setTimeout(() => sweep(client, { source: 'saat bot online' }).catch(() => {}), 15000).unref();
    if (timer) clearInterval(timer);
    timer = setInterval(() => sweep(client).catch(() => {}), SWEEP_MS);
    timer.unref();
  });
}

function detach() {
  if (timer) clearInterval(timer);
  timer = null;
}

function status(data) {
  const rs = (data.settings && data.settings.role_sync) || {};
  return {
    enabled: enabled(data),
    intent: state.intent,
    sweeping: state.sweeping,
    lastSweep: rs.last_sweep || null,
    events: Array.isArray(rs.events) ? rs.events : [],
  };
}

module.exports = { attach, detach, sweep, onMemberUpdate, onMemberRemove, status, revoke, _state: state };
