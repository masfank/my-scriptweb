'use strict';

/**
 * bot/adminCommands.js — command Discord khusus admin untuk menangani buyer.
 *
 * Semua command menerima ctx dari discordBot.js:
 *   { message, args, prefix, roleScripts, defaultScripts, replyEmbed, COLORS, resolveRole, resolveMember }
 */

const store = require('../db/store');
const buyerQuota = require('../utils/buyerQuota');
const { formatWib, timeAgo } = require('../utils/time');
const partners = require('../utils/partners');
const errorCatalog = require('../utils/errorCatalog');
const roleSync = require('./roleSync');

const UID_RE = /^\d{1,19}$/;

const RESULT_TEXT = {
  ok: '✅ OK',
  not_found: '❌ UID belum terdaftar',
  banned: '⛔ banned',
  script_mismatch: '❌ script tidak dimiliki',
  payload_expired: '⏰ jam device tidak sinkron',
  stage_expired: '⌛ sesi loader habis',
  stage_limited: '🐢 terlalu sering',
  stage_ip_blocked: '🚫 IP diblokir sementara',
  invalid_secret: '🔑 secret/token salah',
  rate_limited: '🐢 rate limit',
  client_init: '📡 gagal di device (stage)',
  client_list: '📡 gagal di device (list)',
  client_verify: '📡 gagal di device (verify)',
  client_run: '📡 gagal di device (run)',
};

function resultText(r) {
  return RESULT_TEXT[r] || r;
}

function code(s) {
  return `\`${String(s).replace(/`/g, "'")}\``;
}

async function targetFromArg(ctx, token) {
  const member = await ctx.resolveMember(ctx.message.guild, token);
  if (member) return { id: member.id, member, label: member.user.username };
  const raw = String(token || '').replace(/[<@!>]/g, '');
  if (/^\d{15,22}$/.test(raw)) return { id: raw, member: null, label: raw };
  return null;
}

function roleRuleFor(ctx, token) {
  const role = ctx.resolveRole(ctx.message.guild, token, ctx.roleScripts);
  if (!role) return { error: `Role \`${token}\` tidak ditemukan.` };
  const rule = ctx.roleScripts.find((r) => r.role_id === role.id);
  if (!rule) return { error: `Role ${role.name} belum di-mapping ke script di panel Bot.` };
  return { role, rule };
}

/* ------------------------------------------------------------------------- */

const COMMANDS = {
  /** !uid <uid> — detail lengkap satu UID */
  async uid(ctx) {
    const { message, args, prefix, replyEmbed, COLORS } = ctx;
    const uid = (args[0] || '').trim();
    if (!UID_RE.test(uid)) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}uid 123456\``);
    const data = await store.read();
    const e = data.whitelist[uid];
    if (!e) {
      const viaPartner = partners.partnerAccess(data, uid);
      if (viaPartner.length) {
        return replyEmbed(message, COLORS.info, `UID ${uid} (mitra)`, 'UID ini tidak ada di whitelist panel ini, tapi terdaftar di mitra:', viaPartner.map((p) => ({
          name: p.name,
          value: `Script: ${code(p.scripts.join(', '))}${p.expires ? `\nBerlaku s/d ${formatWib(p.expires)}` : ''}`,
        })));
      }
      return replyEmbed(message, COLORS.warn, 'Tidak Ditemukan', `UID ${code(uid)} tidak ada di whitelist maupun daftar mitra.`);
    }
    const rules = buyerQuota.getRoleRules(data);
    const roles = buyerQuota.entryRoleIds(e, rules).map((id) => {
      const r = rules.find((x) => x.role_id === id);
      return r ? r.label : id;
    });
    const logs = (await store.readLogs(300)).filter((l) => l.uid === uid).slice(0, 5);
    const recent = logs.length
      ? logs.map((l) => `${formatWib(l.at, { suffix: false })} · ${l.script || '-'} · ${resultText(l.result)}${l.ip ? ` · ${l.ip}` : ''}`).join('\n')
      : 'Belum ada aktivitas.';
    return replyEmbed(message, e.status === 'active' ? COLORS.info : COLORS.err, `UID ${uid}`, null, [
      { name: 'Status', value: e.status === 'active' ? '🟢 active' : '🔴 banned', inline: true },
      { name: 'Pemilik', value: e.discord_id ? `<@${e.discord_id}>` : '—', inline: true },
      { name: 'Nama Char', value: e.char_name ? code(e.char_name) : '—', inline: true },
      { name: 'Role', value: roles.join(', ') || 'Umum', inline: true },
      { name: 'Script', value: code((e.scripts || []).join(', ') || '-'), inline: false },
      { name: 'Dipakai', value: `${e.check_count || 0}x · terakhir ${e.last_check ? `${formatWib(e.last_check)} (${timeAgo(e.last_check)})` : '—'}`, inline: false },
      { name: 'Catatan', value: e.note ? e.note.slice(0, 200) : '—', inline: false },
      { name: '5 Aktivitas Terakhir (WIB)', value: '```\n' + recent.slice(0, 1000) + '\n```', inline: false },
    ]);
  },

  /** !buyer <@buyer> — ringkasan buyer: role Discord, kuota, semua UID */
  async buyer(ctx) {
    const { message, args, prefix, replyEmbed, COLORS, roleScripts } = ctx;
    const t = await targetFromArg(ctx, args[0]);
    if (!t) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}buyer @buyer\``);
    const held = t.member ? roleScripts.filter((r) => t.member.roles.cache.has(r.role_id)).map((r) => r.role_id) : [];
    const { body } = await buyerQuota.getBuyerInfo(t.id, held);
    const data = await store.read();
    const quota = (body.quotas || []).map((q) => `• ${q.label}: **${q.used}/${q.max}**`).join('\n') || '—';
    const uids = (body.uids || [])
      .map((u) => `${u.status === 'active' ? '🟢' : '🔴'} ${code(u.uid)} ${u.char_name ? `(${u.char_name}) ` : ''}— ${(u.roles || []).map((r) => r.label).join(', ') || 'Umum'} · ${u.last_check ? timeAgo(u.last_check) : 'belum dipakai'}`)
      .join('\n') || 'Belum ada UID.';
    const roleNames = t.member
      ? roleScripts.filter((r) => held.includes(r.role_id)).map((r) => r.label).join(', ') || 'Tidak punya role buyer'
      : 'Bukan member server';
    const note = data.buyers[t.id] && data.buyers[t.id].note;
    return replyEmbed(message, COLORS.info, `Buyer — ${t.label}`, null, [
      { name: 'Discord', value: `<@${t.id}> (${code(t.id)})`, inline: false },
      { name: 'Role Buyer', value: roleNames, inline: false },
      { name: 'Kuota per Role', value: quota, inline: false },
      { name: `UID (${(body.uids || []).length})`, value: uids.slice(0, 1024), inline: false },
      ...(note ? [{ name: 'Catatan', value: note.slice(0, 200), inline: false }] : []),
    ]);
  },

  /** !forceadd <uid> <@buyer> <role> — daftarkan UID atas nama buyer (bypass kuota & kepemilikan) */
  async forceadd(ctx) {
    const { message, args, prefix, replyEmbed, COLORS } = ctx;
    const uid = (args[0] || '').trim();
    const t = await targetFromArg(ctx, args[1]);
    const roleToken = args.slice(2).join(' ').trim();
    if (!UID_RE.test(uid) || !t || !roleToken) {
      return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}forceadd <uid> @buyer <role>\``);
    }
    const { rule, error } = roleRuleFor(ctx, roleToken);
    if (error) return replyEmbed(message, COLORS.warn, 'Role', error);
    const { body } = await buyerQuota.addBuyerUid({
      uid,
      discordId: t.id,
      discordName: t.label,
      requestedScripts: rule.scripts,
      requestedRoleIds: [rule.role_id],
      force: true,
    });
    if (!body.ok) return replyEmbed(message, COLORS.err, 'Gagal', body.message || body.error);
    return replyEmbed(message, COLORS.ok, 'UID Didaftarkan (Admin)', null, [
      { name: 'UID', value: code(uid), inline: true },
      { name: 'Buyer', value: `<@${t.id}>`, inline: true },
      { name: 'Role', value: rule.label, inline: true },
      { name: 'Script', value: code((body.scripts || []).join(', ')), inline: false },
    ]);
  },

  /** !moveuid <uid_lama> <uid_baru> — buyer ganti akun, role & config ikut pindah */
  async moveuid(ctx) {
    const { message, args, prefix, replyEmbed, COLORS } = ctx;
    const from = (args[0] || '').trim();
    const to = (args[1] || '').trim();
    if (!UID_RE.test(from) || !UID_RE.test(to) || from === to) {
      return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}moveuid <uid_lama> <uid_baru>\``);
    }
    let err = null;
    await store.update((db) => {
      const e = db.whitelist[from];
      if (!e) { err = `UID ${from} tidak ditemukan.`; return; }
      if (db.whitelist[to]) { err = `UID ${to} sudah terdaftar. Hapus dulu atau pakai UID lain.`; return; }
      db.whitelist[to] = { ...e, char_name: '', last_check: null, check_count: 0, note: `${e.note || ''} (pindahan ${from})`.trim() };
      delete db.whitelist[from];
      if (db.configs[from]) {
        db.configs[to] = db.configs[from];
        delete db.configs[from];
      }
    });
    if (err) return replyEmbed(message, COLORS.err, 'Gagal', err);
    return replyEmbed(message, COLORS.ok, 'UID Dipindah', `${code(from)} → ${code(to)}. Role, script, dan config buyer ikut pindah.`);
  },

  /** !ban <uid> [alasan] / !unban <uid> */
  async ban(ctx) {
    return setStatus(ctx, 'banned');
  },
  async unban(ctx) {
    return setStatus(ctx, 'active');
  },

  /** !banbuyer <@buyer> [alasan] — ban semua UID milik buyer */
  async banbuyer(ctx) {
    return setBuyerStatus(ctx, 'banned');
  },
  async unbanbuyer(ctx) {
    return setBuyerStatus(ctx, 'active');
  },

  /** !bind <uid> <role> [--force] / !unbind <uid> <role> */
  async bind(ctx) {
    const { message, args, prefix, replyEmbed, COLORS } = ctx;
    const force = args.includes('--force');
    const rest = args.filter((a) => a !== '--force');
    const uid = (rest[0] || '').trim();
    const roleToken = rest.slice(1).join(' ').trim();
    if (!UID_RE.test(uid) || !roleToken) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}bind <uid> <role> [--force]\``);
    const { rule, error } = roleRuleFor(ctx, roleToken);
    if (error) return replyEmbed(message, COLORS.warn, 'Role', error);
    const out = await buyerQuota.bindRoleToUid({ uid, roleId: rule.role_id, force });
    if (!out.ok) return replyEmbed(message, COLORS.err, 'Gagal', out.message);
    return replyEmbed(message, COLORS.ok, out.already ? 'Sudah Terikat' : 'Role Diikat ke UID', `UID ${code(uid)} ← **${rule.label}**\nScript: ${code((out.scripts || []).join(', '))}`);
  },
  async unbind(ctx) {
    const { message, args, prefix, replyEmbed, COLORS, defaultScripts } = ctx;
    const uid = (args[0] || '').trim();
    const roleToken = args.slice(1).join(' ').trim();
    if (!UID_RE.test(uid) || !roleToken) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}unbind <uid> <role>\``);
    const { rule, error } = roleRuleFor(ctx, roleToken);
    if (error) return replyEmbed(message, COLORS.warn, 'Role', error);
    const out = await buyerQuota.unbindRoleFromUid({ uid, roleId: rule.role_id, keepScripts: defaultScripts });
    if (!out.ok) return replyEmbed(message, COLORS.err, 'Gagal', out.message);
    return replyEmbed(message, COLORS.ok, 'Role Dilepas dari UID', `UID ${code(uid)} — **${rule.label}** dilepas.\nScript dicabut: ${code(out.removed.join(', ') || '-')}`);
  },

  /** !transfer <uid> <@buyer_baru> — pindah kepemilikan UID */
  async transfer(ctx) {
    const { message, args, prefix, replyEmbed, COLORS } = ctx;
    const uid = (args[0] || '').trim();
    const t = await targetFromArg(ctx, args[1]);
    if (!UID_RE.test(uid) || !t) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}transfer <uid> @buyer_baru\``);
    let err = null;
    let prev = '';
    await store.update((db) => {
      const e = db.whitelist[uid];
      if (!e) { err = `UID ${uid} tidak ditemukan.`; return; }
      prev = e.discord_id || '';
      e.discord_id = t.id;
    });
    if (err) return replyEmbed(message, COLORS.err, 'Gagal', err);
    return replyEmbed(message, COLORS.ok, 'Kepemilikan Dipindah', `UID ${code(uid)}: ${prev ? `<@${prev}>` : '—'} → <@${t.id}>\nRole & script UID tetap.`);
  },

  /** !note <uid> <teks> */
  async note(ctx) {
    const { message, args, prefix, replyEmbed, COLORS } = ctx;
    const uid = (args[0] || '').trim();
    const text = args.slice(1).join(' ').trim().slice(0, 200);
    if (!UID_RE.test(uid)) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}note <uid> <catatan>\``);
    let found = false;
    await store.update((db) => {
      if (!db.whitelist[uid]) return;
      db.whitelist[uid].note = text;
      found = true;
    });
    if (!found) return replyEmbed(message, COLORS.err, 'Gagal', `UID ${uid} tidak ditemukan.`);
    return replyEmbed(message, COLORS.ok, 'Catatan Disimpan', `UID ${code(uid)}: ${text || '(dikosongkan)'}`);
  },

  /** !logs <uid|@buyer> [n] — log aktivitas terakhir (WIB) */
  async logs(ctx) {
    const { message, args, prefix, replyEmbed, COLORS } = ctx;
    const n = Math.min(15, Math.max(1, Number(args[1]) || 10));
    let uids = null;
    let label = '';
    if (UID_RE.test(args[0] || '') && !/^\d{15,22}$/.test(args[0])) {
      uids = [args[0]];
      label = `UID ${args[0]}`;
    } else {
      const t = await targetFromArg(ctx, args[0]);
      if (!t) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}logs <uid|@buyer> [jumlah]\``);
      const data = await store.read();
      uids = Object.entries(data.whitelist).filter(([, e]) => e.discord_id === t.id).map(([u]) => u);
      label = t.label;
    }
    const logs = (await store.readLogs(500)).filter((l) => uids.includes(l.uid)).slice(0, n);
    const lines = logs.map((l) => `${formatWib(l.at, { seconds: true, suffix: false })} ${l.uid} ${l.script || '-'} ${resultText(l.result)}${l.detail ? ` (${l.detail.slice(0, 40)})` : ''}`);
    return replyEmbed(message, COLORS.info, `Log — ${label}`, lines.length ? '```\n' + lines.join('\n').slice(0, 3900) + '\n```' : 'Belum ada aktivitas.');
  },

  /** !diag <uid> — diagnosa kenapa buyer gagal (timeout, ditolak, dll) */
  async diag(ctx) {
    const { message, args, prefix, replyEmbed, COLORS } = ctx;
    const uid = (args[0] || '').trim();
    if (!UID_RE.test(uid)) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}diag <uid>\``);
    const data = await store.read();
    const e = data.whitelist[uid];
    const logs = (await store.readLogs(500)).filter((l) => l.uid === uid);
    const findings = [];
    const viaPartner = partners.partnerAccess(data, uid);
    if (viaPartner.length) {
      findings.push(`🤝 Terdaftar di mitra: ${viaPartner.map((p) => `${p.name} (${p.scripts.join(', ')}${p.expires ? `, s/d ${formatWib(p.expires)}` : ''})`).join('; ')}`);
    }
    const toPartner = logs.filter((l) => l.via === 'partner');
    if (toPartner.length) findings.push(`➡️ ${toPartner.length}x diarahkan ke loader mitra (terakhir ${timeAgo(toPartner[0].at)}): ${toPartner[0].detail || ''}. Error setelahnya di luar panel ini — hubungi mitra.`);
    if (!e && !viaPartner.length && !toPartner.length) findings.push('❌ UID tidak ada di whitelist maupun daftar mitra → buyer harus `!add` dulu.');
    else if (!e) findings.push('ℹ️ UID hanya terdaftar di mitra (tidak ada di whitelist panel ini).');
    else {
      if (e.status !== 'active') findings.push('⛔ UID berstatus banned.');
      if (!e.scripts || e.scripts.length === 0) findings.push('❌ UID tidak punya script (role dicabut?).');
    }
    const last = logs[0];
    const okCount = logs.filter((l) => l.result === 'ok').length;
    const clientFails = logs.filter((l) => String(l.result).startsWith('client_'));
    const timeouts = clientFails.filter((l) => /^0\b|timeout|time out|koneksi|transport/i.test(l.detail || ''));
    if (logs.length === 0) {
      findings.push('📭 Belum ada request sama sekali dari UID ini ke server.');
      findings.push('→ Kalau buyer bilang "request timeout": request tidak pernah sampai server. Penyebab umum: DNS/ISP memblokir domain, VPN/proxy, atau base URL di loader salah/beda.');
    }
    if (timeouts.length > 0) {
      findings.push(`📡 ${timeouts.length} laporan gagal konek dari device buyer (terakhir ${timeAgo(timeouts[0].at)}).`);
      findings.push('→ Server bisa dihubungi buyer lain, jadi masalahnya di jaringan buyer: minta ganti WiFi ↔ data seluler, matikan VPN/DNS khusus (1.1.1.1/AdGuard), atau coba DNS 8.8.8.8.');
    }
    const expired = logs.filter((l) => l.result === 'payload_expired').length;
    if (expired) findings.push(`⏰ ${expired}x payload_expired → jam HP/PC buyer tidak sinkron. Minta nyalakan "tanggal & waktu otomatis".`);
    const limited = logs.filter((l) => /limited|rate_limited/.test(l.result)).length;
    if (limited) findings.push(`🐢 ${limited}x kena batas request → tunggu 10 menit.`);
    const ips = [...new Set(logs.map((l) => l.ip).filter(Boolean))];
    if (ips.length > 3) findings.push(`🌐 ${ips.length} IP berbeda terpakai untuk UID ini.`);
    if (findings.length === 0) findings.push('✅ Tidak ada masalah terdeteksi di sisi server.');
    /* error terakhir → tunjuk panduan !error */
    const lastFail = logs.find((l) => l.result !== 'ok');
    const issue = lastFail && errorCatalog.classifyLog(lastFail);
    if (issue && issue.code && errorCatalog.CATALOG[issue.code]) {
      findings.push(`\n🔎 Error terakhir: **${issue.title}** → \`${prefix}error ${issue.code}\` untuk solusi.`);
    }

    return replyEmbed(message, COLORS.info, `Diagnosa UID ${uid}`, findings.join('\n').slice(0, 3800), [
      { name: 'Sukses', value: String(okCount), inline: true },
      { name: 'Gagal di device', value: String(clientFails.length), inline: true },
      { name: 'Terakhir', value: last ? `${formatWib(last.at)}\n${resultText(last.result)}` : '—', inline: true },
      { name: 'IP terakhir', value: last && last.ip ? code(last.ip) : '—', inline: true },
    ]);
  },

  /** !stats — ringkasan server */
  async stats(ctx) {
    const { message, replyEmbed, COLORS } = ctx;
    const data = await store.read();
    const entries = Object.values(data.whitelist);
    const active = entries.filter((e) => e.status === 'active').length;
    const owners = new Set(entries.map((e) => e.discord_id).filter(Boolean)).size;
    const logs = await store.readLogs(500);
    const dayAgo = Date.now() - 86400000;
    const today = logs.filter((l) => new Date(l.at).getTime() >= dayAgo);
    const ok = today.filter((l) => l.result === 'ok');
    const users = new Set(ok.map((l) => l.uid)).size;
    const fails = today.length - ok.length;
    const top = {};
    for (const l of ok) top[l.script] = (top[l.script] || 0) + 1;
    const topList = Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([s, n]) => `• ${s}: ${n}x`).join('\n') || '—';
    return replyEmbed(message, COLORS.info, 'Statistik Server', null, [
      { name: 'UID', value: `${entries.length} total · ${active} aktif`, inline: true },
      { name: 'Buyer', value: String(owners), inline: true },
      { name: '24 jam terakhir', value: `${ok.length} run · ${users} UID aktif · ${fails} gagal`, inline: false },
      { name: 'Script terpopuler (24 jam)', value: topList, inline: false },
    ]);
  },

  /** !recent [n] — aktivitas terbaru semua buyer */
  async recent(ctx) {
    const { message, args, replyEmbed, COLORS } = ctx;
    const n = Math.min(20, Math.max(1, Number(args[0]) || 10));
    const logs = (await store.readLogs(n)).slice(0, n);
    const lines = logs.map((l) => `${formatWib(l.at, { suffix: false }).split(' ').slice(3).join(' ')} ${(l.uid || '-').padEnd(9)} ${(l.script || '-').slice(0, 14).padEnd(14)} ${resultText(l.result)}`);
    return replyEmbed(message, COLORS.info, `Aktivitas Terbaru (WIB)`, lines.length ? '```\n' + lines.join('\n').slice(0, 3900) + '\n```' : 'Belum ada aktivitas.');
  },

  /** !failed [n] — kegagalan terbaru, untuk support cepat */
  async failed(ctx) {
    const { message, args, replyEmbed, COLORS } = ctx;
    const n = Math.min(20, Math.max(1, Number(args[0]) || 10));
    const logs = (await store.readLogs(500)).filter((l) => l.result !== 'ok').slice(0, n);
    const lines = logs.map((l) => `${formatWib(l.at, { suffix: false })} ${l.uid || '-'} ${resultText(l.result)}${l.detail ? ` (${l.detail.slice(0, 30)})` : ''}`);
    return replyEmbed(message, COLORS.warn, 'Kegagalan Terbaru (WIB)', lines.length ? '```\n' + lines.join('\n').slice(0, 3900) + '\n```' : 'Tidak ada kegagalan. 🎉');
  },

  /** !roles — mapping role → script & kuota default */
  async roles(ctx) {
    const { message, replyEmbed, COLORS, roleScripts } = ctx;
    const lines = roleScripts.map((r) => `• <@&${r.role_id}> **${r.label || r.role_id}** → ${code((r.scripts || []).join(', '))} · ${r.max_uids || 1} UID`);
    return replyEmbed(message, COLORS.info, 'Mapping Role', lines.join('\n') || 'Belum ada mapping. Atur di panel → Bot.');
  },

  /** !scripts — daftar script di server */
  async scripts(ctx) {
    const { message, replyEmbed, COLORS } = ctx;
    const data = await store.read();
    const files = await store.listScripts();
    const lines = files.map((f) => {
      const meta = data.scripts[f.name] || {};
      const users = Object.values(data.whitelist).filter((e) => (e.scripts || []).includes(f.name)).length;
      return `• **${f.name}** ${meta.version ? `v${meta.version} ` : ''}· ${Math.round(f.size / 1024)} KB · ${users} UID`;
    });
    return replyEmbed(message, COLORS.info, 'Script di Server', lines.join('\n').slice(0, 3900) || '—');
  },

  /** !find <teks> — cari UID dari nama char / catatan */
  async find(ctx) {
    const { message, args, prefix, replyEmbed, COLORS } = ctx;
    const q = args.join(' ').trim().toLowerCase();
    if (q.length < 2) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}find <nama char / catatan>\``);
    const data = await store.read();
    const hits = Object.entries(data.whitelist)
      .filter(([uid, e]) => uid.includes(q) || (e.char_name || '').toLowerCase().includes(q) || (e.note || '').toLowerCase().includes(q))
      .slice(0, 15)
      .map(([uid, e]) => `${e.status === 'active' ? '🟢' : '🔴'} ${code(uid)} ${e.char_name || ''} ${e.discord_id ? `<@${e.discord_id}>` : ''} ${e.note ? `· ${e.note.slice(0, 40)}` : ''}`);
    return replyEmbed(message, COLORS.info, `Hasil: "${q}"`, hits.join('\n') || 'Tidak ada yang cocok.');
  },

  /** !sync <@buyer> — cabut akses dari role yang sudah tidak dipegang */
  /**
   * !sync @buyer — cadangan sinkron otomatis untuk satu buyer.
   * !sync        — semua buyer sekarang (sama dengan tombol di panel).
   * Manual juga membersihkan UID lama yang role-nya hanya ditebak dari script.
   */
  async sync(ctx) {
    const { message, args, prefix, replyEmbed, COLORS, roleScripts } = ctx;
    if (!args[0]) {
      if (typeof ctx.syncAll !== 'function') return replyEmbed(message, COLORS.warn, 'Tidak Tersedia', 'Sinkron semua buyer hanya bisa saat bot online.');
      const r = await ctx.syncAll({ explicitOnly: false });
      if (!r.ok) return replyEmbed(message, COLORS.err, 'Sinkron Gagal', r.message || 'Gagal.');
      const lines = r.changed.map((c) => `<@${c.discordId}>: ${code(c.scripts.join(', ') || '-')} dari ${c.uids} UID`).join('\n');
      return replyEmbed(message, COLORS.ok, 'Sinkron Semua Buyer', r.changed.length
        ? `${r.checked} buyer dicek, ${r.changed.length} dicabut aksesnya:\n${lines}`.slice(0, 3800)
        : `${r.checked} buyer dicek — semua UID sudah sesuai role Discord.`);
    }
    const t = await targetFromArg(ctx, args[0]);
    if (!t) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}sync @buyer\` atau \`${prefix}sync\` (semua buyer)`);
    const rules = roleScripts.map((r) => r.role_id);
    /* buyer sudah keluar server → semua role ter-mapping dianggap hilang */
    const held = t.member ? rules.filter((id) => t.member.roles.cache.has(id)) : [];
    const out = await roleSync.revoke({
      discordId: t.id,
      roleIds: rules.filter((id) => !held.includes(id)),
      reason: t.member ? 'role sudah tidak dimiliki' : 'tidak ada di server Discord',
      source: `!sync oleh ${message.author ? message.author.username : 'admin'}`,
      explicitOnly: false,
      label: t.label,
    });
    return replyEmbed(message, COLORS.ok, 'Sinkron Role', out.uids
      ? `Akses dicabut dari ${out.uids} UID (${code(out.uidList.join(', '))}): ${code(out.scripts.join(', ') || '-')}${out.emptied ? `\n⚠️ ${out.emptied} UID tidak punya script lagi.` : ''}`
      : 'Semua UID sudah sesuai dengan role yang dipegang.');
  },
};

async function setStatus(ctx, status) {
  const { message, args, prefix, replyEmbed, COLORS } = ctx;
  const uid = (args[0] || '').trim();
  const reason = args.slice(1).join(' ').trim().slice(0, 150);
  const cmdName = status === 'banned' ? 'ban' : 'unban';
  if (!UID_RE.test(uid)) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}${cmdName} <uid>${status === 'banned' ? ' [alasan]' : ''}\``);
  let owner = '';
  let found = false;
  await store.update((db) => {
    const e = db.whitelist[uid];
    if (!e) return;
    found = true;
    owner = e.discord_id || '';
    e.status = status;
    if (status === 'banned' && reason) e.note = `[BAN ${formatWib(new Date(), { suffix: false })}] ${reason}`.slice(0, 200);
  });
  if (!found) return replyEmbed(message, COLORS.err, 'Gagal', `UID ${uid} tidak ditemukan.`);
  return replyEmbed(message, status === 'banned' ? COLORS.err : COLORS.ok, status === 'banned' ? 'UID Dibanned' : 'UID Dibuka', `UID ${code(uid)}${owner ? ` milik <@${owner}>` : ''}${reason ? `\nAlasan: ${reason}` : ''}`);
}

async function setBuyerStatus(ctx, status) {
  const { message, args, prefix, replyEmbed, COLORS } = ctx;
  const t = await targetFromArg(ctx, args[0]);
  const cmdName = status === 'banned' ? 'banbuyer' : 'unbanbuyer';
  if (!t) return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}${cmdName} @buyer\``);
  const changed = [];
  await store.update((db) => {
    for (const [uid, e] of Object.entries(db.whitelist)) {
      if (e.discord_id !== t.id || e.status === status) continue;
      e.status = status;
      changed.push(uid);
    }
  });
  return replyEmbed(message, status === 'banned' ? COLORS.err : COLORS.ok, status === 'banned' ? 'Buyer Dibanned' : 'Buyer Dibuka',
    changed.length ? `<@${t.id}>: ${changed.length} UID → ${status}\n${code(changed.join(', '))}` : 'Tidak ada UID yang berubah.');
}

function helpFields(prefix) {
  const p = prefix;
  return [
    {
      name: 'Admin · Cek',
      value: [
        `\`${p}uid <uid>\` — Detail UID + 5 aktivitas terakhir`,
        `\`${p}buyer @buyer\` — Role, kuota & semua UID buyer`,
        `\`${p}diag <uid>\` — Diagnosa buyer gagal/timeout`,
        `\`${p}error [kode/kata]\` — Jenis error + langkah admin`,
        `\`${p}logs <uid|@buyer> [n]\` — Log aktivitas (WIB)`,
        `\`${p}find <nama/catatan>\` — Cari UID`,
        `\`${p}recent [n]\` / \`${p}failed [n]\` — Aktivitas / kegagalan terbaru`,
        `\`${p}stats\` · \`${p}roles\` · \`${p}scripts\` — Ringkasan server`,
      ].join('\n'),
    },
    {
      name: 'Admin · Kelola UID',
      value: [
        `\`${p}forceadd <uid> @buyer <role>\` — Daftarkan UID untuk buyer (bypass kuota)`,
        `\`${p}bind <uid> <role> [--force]\` / \`${p}unbind <uid> <role>\` — Ikat/lepas role di UID`,
        `\`${p}moveuid <lama> <baru>\` — Ganti akun, role & config ikut`,
        `\`${p}transfer <uid> @buyer\` — Pindah pemilik UID`,
        `\`${p}ban <uid> [alasan]\` / \`${p}unban <uid>\``,
        `\`${p}banbuyer @buyer\` / \`${p}unbanbuyer @buyer\` — Semua UID buyer`,
        `\`${p}note <uid> <teks>\` · \`${p}del <uid>\` — Catatan / hapus UID`,
      ].join('\n'),
    },
    {
      name: 'Admin · Role & Kuota',
      value: [
        `\`${p}addrole <role> @buyer\` / \`${p}delrole <role> @buyer\``,
        `\`${p}setmax @buyer <role> <jumlah>\` — Kuota UID per role`,
        `\`${p}sync [@buyer]\` — Cadangan sinkron otomatis: cabut akses role yang sudah tidak dipegang (tanpa @ = semua buyer)`,
        `\`${p}myuid @buyer\` — Lihat UID buyer`,
      ].join('\n'),
    },
  ];
}

module.exports = {
  has: (cmd) => Object.prototype.hasOwnProperty.call(COMMANDS, cmd),
  run: (cmd, ctx) => COMMANDS[cmd](ctx),
  helpFields,
  COMMANDS,
};
