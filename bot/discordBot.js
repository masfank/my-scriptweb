'use strict';

const { Client, GatewayIntentBits, PermissionsBitField, EmbedBuilder } = require('discord.js');
const store = require('../db/store');
const buyerQuota = require('../utils/buyerQuota');
const { formatWib, timeAgo } = require('../utils/time');
const adminCommands = require('./adminCommands');
const errorHelp = require('./errorHelp');
const roleSync = require('./roleSync');

let activeClient = null;

function parseList(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s || '').trim()).filter(Boolean);
  }
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const COLORS = {
  ok: 0x22c55e,
  info: 0x3b82f6,
  warn: 0xf59e0b,
  err: 0xef4444,
};

function makeEmbed(color, title, description) {
  const e = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setFooter({ text: formatWib(new Date()) });
  if (description) e.setDescription(String(description).slice(0, 4000));
  return e;
}

function replyEmbed(message, color, title, description, fields) {
  const embed = makeEmbed(color, title, description);
  if (Array.isArray(fields) && fields.length > 0) {
    embed.addFields(fields);
  }
  return message.reply({ embeds: [embed], allowedMentions: { repliedUser: false } });
}

function resolveRole(guild, token, roleScripts) {
  const raw = String(token || '').trim();
  if (!raw) return null;
  const idMatch = raw.match(/^<@&(\d{15,22})>$/) || raw.match(/^(\d{15,22})$/);
  if (idMatch) {
    return guild.roles.cache.get(idMatch[1]) || null;
  }
  const lower = raw.toLowerCase();
  const byName = guild.roles.cache.find((r) => r.id !== guild.id && r.name.toLowerCase() === lower);
  if (byName) return byName;

  const mapped = (roleScripts || []).find((r) => (r.label || '').toLowerCase() === lower);
  if (mapped) return guild.roles.cache.get(mapped.role_id) || null;

  return guild.roles.cache.find((r) => r.id !== guild.id && r.name.toLowerCase().includes(lower)) || null;
}

async function resolveMember(guild, token) {
  const raw = String(token || '').trim();
  const idMatch = raw.match(/^<@!?(\d{15,22})>$/) || raw.match(/^(\d{15,22})$/);
  if (!idMatch) return null;
  return guild.members.fetch(idMatch[1]).catch(() => null);
}

function hasAnyRole(member, roleIds) {
  return roleIds.some((id) => member.roles.cache.has(id));
}

function isDiscordAdmin(member, adminRoleIds) {
  if (!member) return false;
  if (member.permissions.has(PermissionsBitField.Flags.Administrator)) return true;
  return hasAnyRole(member, adminRoleIds);
}

async function getLiveBotConfig() {
  const data = await store.read();
  const cfg = (data.settings && data.settings.bot_config) || {};
  const prefix = (typeof cfg.prefix === 'string' && cfg.prefix.trim()) || (process.env.BOT_PREFIX || '!').trim() || '!';
  const buyerRoleIds =
    Array.isArray(cfg.buyer_role_ids) ? cfg.buyer_role_ids : parseList(process.env.BUYER_ROLE_IDS);
  const adminRoleIds =
    Array.isArray(cfg.admin_role_ids) ? cfg.admin_role_ids : parseList(process.env.ADMIN_ROLE_IDS);
  const defaultScripts =
    Array.isArray(cfg.default_scripts) ? cfg.default_scripts : parseList(process.env.DEFAULT_SCRIPTS);
  const roleScripts = Array.isArray(cfg.role_scripts) ? cfg.role_scripts : [];

  return { prefix, buyerRoleIds, adminRoleIds, defaultScripts, roleScripts };
}

function getBotStatus() {
  const tokenSet = Boolean((process.env.DISCORD_BOT_TOKEN || '').trim());
  const ready = Boolean(activeClient && activeClient.user);
  return {
    tokenSet,
    ready,
    tag: ready ? activeClient.user.tag : '',
  };
}

function getGuildRoles() {
  if (!activeClient || !activeClient.user) return [];
  const roles = [];
  for (const guild of activeClient.guilds.cache.values()) {
    const sorted = Array.from(guild.roles.cache.values())
      .filter((r) => r.id !== guild.id && !r.managed)
      .sort((a, b) => b.position - a.position);
    for (const r of sorted) {
      roles.push({
        id: r.id,
        name: r.name,
        guildName: guild.name,
      });
    }
  }
  return roles;
}

/* Discord menolak login dengan kode ini kalau intent privileged belum diaktifkan. */
const DISALLOWED_INTENTS = 4014;

function startDiscordBot({ membersIntent = true } = {}) {
  const token = (process.env.DISCORD_BOT_TOKEN || '').trim();
  if (!token) {
    console.log('[bot] DISCORD_BOT_TOKEN tidak diset — bot Discord dilewati.');
    return null;
  }

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      /* Server Members Intent: sinkron role otomatis (bot/roleSync.js) */
      ...(membersIntent ? [GatewayIntentBits.GuildMembers] : []),
    ],
  });
  roleSync.attach(client, { membersIntent });

  client.once('ready', () => {
    console.log(`[bot] Discord bot aktif sebagai ${client.user.tag}`);
  });

  client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild) return;

    try {
      const { prefix, buyerRoleIds, adminRoleIds, defaultScripts, roleScripts } = await getLiveBotConfig();
      if (!message.content.startsWith(prefix)) return;

      const args = message.content.slice(prefix.length).trim().split(/\s+/);
      const cmd = (args.shift() || '').toLowerCase();
      if (!cmd) return;

      const member =
        message.member || (await message.guild.members.fetch(message.author.id).catch(() => null));
      if (!member) {
        return replyEmbed(message, COLORS.err, 'Gagal Memuat Member', 'Data role akunmu di server ini tidak terbaca.');
      }

      const isAdmin = isDiscordAdmin(member, adminRoleIds);
      const matchedRules = roleScripts.filter((r) => member.roles.cache.has(r.role_id));
      const hasGeneralBuyer = buyerRoleIds.length > 0 && hasAnyRole(member, buyerRoleIds);
      const openForAll = roleScripts.length === 0 && buyerRoleIds.length === 0;
      const hasBuyerAccess = matchedRules.length > 0 || hasGeneralBuyer || openForAll;

      if (cmd === 'help' || cmd === 'cmds') {
        const fields = [
          {
            name: 'Buyer',
            value: [
              `\`${prefix}add <uid> [role]\` — Daftarkan UID untuk satu role`,
              `\`${prefix}myuid\` — Daftar UID, role tiap UID, dan sisa kuota`,
              `\`${prefix}unreg <uid>\` — Lepas UID milikmu (slot kuota kembali)`,
              `\`${prefix}error\` — Daftar jenis error loader`,
              `\`${prefix}error <kode/kata>\` — Penyebab & solusi, mis. \`${prefix}error timeout\``,
            ].join('\n'),
          },
        ];
        if (isAdmin) fields.push(...adminCommands.helpFields(prefix));
        return replyEmbed(message, COLORS.info, 'Daftar Command', null, fields);
      }

      /* !error [kode|kata] — panduan error untuk buyer & admin (sumber: utils/errorCatalog.js) */
      if (cmd === 'error' || cmd === 'errors' || cmd === 'err') {
        const view = errorHelp.render(args.join(' '), { prefix, isAdmin, baseUrl: errorHelp.baseUrl() });
        return replyEmbed(message, COLORS[view.color] || COLORS.info, view.title, view.description, view.fields);
      }

      if (cmd === 'unreg') {
        const uid = (args[0] || '').trim();
        if (!buyerQuota.UID_RE.test(uid)) {
          return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}unreg 123456\``);
        }
        const { body } = await buyerQuota.removeBuyerUid({ uid, discordId: message.author.id, force: false });
        if (!body.ok) return replyEmbed(message, COLORS.err, 'Gagal', body.message || body.error);
        return replyEmbed(message, COLORS.ok, 'UID Dilepas', `UID \`${uid}\` dihapus. Slot kuota role-nya bisa dipakai UID lain.`);
      }

      if (isAdmin && adminCommands.has(cmd)) {
        return adminCommands.run(cmd, { message, args, prefix, roleScripts, defaultScripts, replyEmbed, COLORS, resolveRole, resolveMember, syncAll: syncAllRoles });
      }

      if (cmd === 'add') {
        const uid = (args[0] || '').trim();
        if (!buyerQuota.UID_RE.test(uid)) {
          return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}add 123456\` atau \`${prefix}add 123456 PNB\``);
        }

        const roleToken = args.slice(1).join(' ').trim();
        let selectedRules = [];
        let requestedScripts;
        let includeGeneral = false;

        if (roleToken) {
          const role = resolveRole(message.guild, roleToken, roleScripts);
          if (!role) {
            return replyEmbed(
              message,
              COLORS.warn,
              'Role Tidak Ditemukan',
              `Role \`${roleToken}\` tidak ditemukan di server ini.`
            );
          }
          const rule = roleScripts.find((r) => r.role_id === role.id);
          if (!rule) {
            return replyEmbed(
              message,
              COLORS.warn,
              'Role Belum Di-mapping',
              `Role ${role.name} belum punya script di panel Bot.`
            );
          }
          if (!member.roles.cache.has(role.id)) {
            return replyEmbed(message, COLORS.err, 'Akses Ditolak', `Role ${role.name} bukan role buyer kamu.`);
          }
          selectedRules = [rule];
          requestedScripts = Array.isArray(rule.scripts) ? [...rule.scripts] : [];
        } else if (matchedRules.length > 1) {
          const info = await buyerQuota.getBuyerInfo(message.author.id, matchedRules.map((r) => r.role_id));
          const lines = matchedRules.map((r) => {
            const q = (info.body.quotas || []).find((x) => x.role_id === r.role_id);
            const used = q ? `${q.used}/${q.max}` : '-';
            return `• \`${prefix}add ${uid} ${r.label || r.role_id}\` — kuota ${used}`;
          });
          return replyEmbed(
            message,
            COLORS.warn,
            'Pilih Role untuk UID Ini',
            `Kamu punya ${matchedRules.length} role buyer. Setiap role memakai UID sendiri, jadi sebutkan role-nya:\n${lines.join('\n')}\n\nMau 1 UID untuk semua role? Jalankan command di atas untuk tiap role dengan UID yang sama.`
          );
        } else if (matchedRules.length === 1) {
          selectedRules = matchedRules;
          requestedScripts = Array.from(
            new Set(matchedRules.flatMap((r) => (Array.isArray(r.scripts) ? r.scripts : [])))
          );
        } else if (roleScripts.length > 0) {
          if (!hasGeneralBuyer) {
            return replyEmbed(
              message,
              COLORS.err,
              'Akses Ditolak',
              'Akunmu belum memiliki role buyer yang terhubung ke script apa pun.'
            );
          }
        } else if (!hasGeneralBuyer && !openForAll && !isAdmin) {
          return replyEmbed(
            message,
            COLORS.err,
            'Akses Ditolak',
            'Akunmu belum memiliki role buyer. Hubungi admin setelah pembayaran.'
          );
        }

        if (hasGeneralBuyer && defaultScripts.length > 0) {
          requestedScripts = Array.from(new Set([...(requestedScripts || []), ...defaultScripts]));
          includeGeneral = true;
        }
        if (!requestedScripts || requestedScripts.length === 0) {
          requestedScripts = defaultScripts.length > 0 ? defaultScripts : undefined;
        }

        const heldRoleIds = roleScripts
          .filter((r) => member.roles.cache.has(r.role_id))
          .map((r) => r.role_id);
        let cleaned = { uids: 0, scripts: [] };
        if (roleScripts.length > 0) {
          cleaned = await buyerQuota.revokeUnheldRoleScripts({
            discordId: message.author.id,
            heldRoleIds,
            keepScripts: defaultScripts,
          });
        }

        const { body } = await buyerQuota.addBuyerUid({
          uid,
          discordId: message.author.id,
          discordName: message.author.username,
          requestedScripts,
          requestedRoleIds: selectedRules.map((r) => r.role_id),
          heldRoleIds,
          includeGeneral,
        });

        if (!body.ok) {
          return replyEmbed(message, COLORS.err, 'Gagal Mendaftarkan UID', body.message || body.error);
        }

        const quotaValue = Array.isArray(body.quotas) && body.quotas.length > 0
          ? body.quotas.map((q) => `${q.label}: **${q.used}/${q.max}**`).join('\n')
          : `**${body.used}/${body.max}**`;
        const shownRules = selectedRules.length > 0 ? selectedRules : matchedRules;
        const matchedLabels = shownRules.map((r) => r.label || r.role_id).filter(Boolean);
        const fields = [
          { name: 'UID', value: `\`${body.uid}\``, inline: true },
          { name: 'Kuota', value: quotaValue, inline: false },
          { name: 'Script Aktif', value: `\`${(body.scripts || []).join(', ') || '-'}\``, inline: false },
        ];
        if (cleaned.scripts.length > 0) {
          fields.push({
            name: 'Akses Role Dicabut',
            value: `\`${cleaned.scripts.join(', ')}\` dari ${cleaned.uids} UID`,
            inline: false,
          });
        }
        if (matchedLabels.length > 0) {
          fields.push({ name: 'Role', value: matchedLabels.join(', '), inline: false });
        }
        return replyEmbed(message, COLORS.ok, 'UID Terdaftar', null, fields);
      }

      if (cmd === 'myuid') {
        if (!isAdmin && !hasBuyerAccess) {
          return replyEmbed(message, COLORS.err, 'Akses Ditolak', 'Command ini khusus member yang memiliki role buyer.');
        }

        let targetId = message.author.id;
        let targetLabel = message.author.username;
        let targetMember = member;
        if (args[0]) {
          if (!isAdmin) {
            return replyEmbed(message, COLORS.err, 'Akses Ditolak', 'Hanya Admin yang bisa mengecek UID milik orang lain.');
          }
          targetMember = await resolveMember(message.guild, args[0]);
          if (!targetMember) {
            return replyEmbed(message, COLORS.warn, 'Member Tidak Ditemukan', `Gunakan: \`${prefix}myuid @buyer\``);
          }
          targetId = targetMember.id;
          targetLabel = targetMember.user.username;
        }

        /* ambil role terbaru dari Discord (cache bisa ketinggalan setelah role baru diberikan) */
        const freshMember = await message.guild.members.fetch({ user: targetId, force: true }).catch(() => targetMember);
        const heldRoleIds = roleScripts
          .filter((r) => freshMember.roles.cache.has(r.role_id))
          .map((r) => r.role_id);
        const { body } = await buyerQuota.getBuyerInfo(targetId, heldRoleIds, { includeBound: true });
        if (!body.ok) {
          return replyEmbed(message, COLORS.err, 'Gagal', 'Data UID gagal diambil dari server.');
        }
        const quotaLines = (body.quotas || [])
          .map((q) => {
            const ids = Array.isArray(q.uids) && q.uids.length > 0 ? ` — \`${q.uids.join(', ')}\`` : '';
            const tag = q.partner ? ` _(mitra ${q.partner})_` : '';
            const lost = q.role_id && !heldRoleIds.includes(q.role_id) ? ' ⚠️ role Discord sudah tidak dimiliki' : '';
            return `• ${q.label}${tag}: **${q.used}/${q.max}**${ids}${lost}`;
          })
          .join('\n');
        const quotaValue = quotaLines || `**${body.used}/${body.max}**`;
        if (!body.uids || body.uids.length === 0) {
          return replyEmbed(
            message,
            COLORS.info,
            `UID — ${targetLabel}`,
            `Belum ada UID terdaftar.\n${quotaValue}\nGunakan \`${prefix}add <uid>\`.`
          );
        }
        const list = body.uids
          .map((u) => {
            const roles = (u.roles || []).map((r) => r.label).join(', ') || 'Umum';
            const status = u.status === 'active' ? '🟢' : '🔴';
            const seen = u.last_check ? ` · terakhir ${timeAgo(u.last_check)}` : ' · belum pernah dipakai';
            const scr = (u.scripts || []).length ? `\n   ↳ ${u.scripts.map((s) => (u.partnerScripts || []).includes(s) ? `${s} (mitra)` : s).join(', ')}` : '';
            return `${status} \`${u.uid}\`${u.char_name ? ` (${u.char_name})` : ''} — **${roles}**${seen}${scr}`;
          })
          .join('\n')
          .slice(0, 1024);
        return replyEmbed(message, COLORS.info, `UID — ${targetLabel}`, null, [
          { name: 'UID', value: list, inline: false },
          { name: 'Kuota per Role', value: quotaValue, inline: false },
        ]);
      }

      if (cmd === 'deluid' || cmd === 'del' || cmd === 'remove' || cmd === 'removeuid') {
        if (!isAdmin) {
          return replyEmbed(message, COLORS.err, 'Akses Ditolak', 'Command ini khusus Admin.');
        }
        const uid = (args[0] || '').trim();
        if (!buyerQuota.UID_RE.test(uid)) {
          return replyEmbed(message, COLORS.warn, 'Format Salah', `Gunakan: \`${prefix}${cmd} 123456\``);
        }
        const { body } = await buyerQuota.removeBuyerUid({
          uid,
          discordId: message.author.id,
          force: true,
        });
        if (!body.ok) {
          return replyEmbed(message, COLORS.err, 'Gagal Menghapus UID', body.message || body.error);
        }
        return replyEmbed(message, COLORS.ok, 'UID Dihapus', `UID \`${body.removed}\` telah dihapus dari whitelist.`);
      }

      if (cmd === 'addrole' || cmd === 'delrole') {
        if (!isAdmin) {
          return replyEmbed(message, COLORS.err, 'Akses Ditolak', 'Command ini khusus Admin.');
        }
        if (args.length < 2) {
          return replyEmbed(
            message,
            COLORS.warn,
            'Format Salah',
            `Gunakan: \`${prefix}${cmd} <@role|nama_role> <@buyer>\``
          );
        }

        const targetToken = args[args.length - 1];
        const roleToken = args.slice(0, -1).join(' ');
        const targetMember = await resolveMember(message.guild, targetToken);
        if (!targetMember) {
          return replyEmbed(
            message,
            COLORS.warn,
            'Buyer Tidak Ditemukan',
            `Pastikan mention atau User ID buyer valid.\nContoh: \`${prefix}${cmd} @SB @buyer\``
          );
        }

        const role = resolveRole(message.guild, roleToken, roleScripts);
        if (!role) {
          return replyEmbed(
            message,
            COLORS.warn,
            'Role Tidak Ditemukan',
            `Role \`${roleToken}\` tidak ditemukan di server ini.`
          );
        }

        const me = message.guild.members.me;
        if (!me || !me.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
          return replyEmbed(message, COLORS.err, 'Izin Bot Kurang', 'Bot membutuhkan permission **Manage Roles** di server.');
        }
        if (role.position >= me.roles.highest.position) {
          return replyEmbed(
            message,
            COLORS.err,
            'Posisi Role Terlalu Tinggi',
            `Pindahkan role bot di atas **${role.name}** pada Server Settings → Roles.`
          );
        }

        if (cmd === 'addrole') {
          await targetMember.roles.add(role, `Diberikan oleh ${message.author.tag} via ${prefix}addrole`);
          const rule = roleScripts.find((r) => r.role_id === role.id);
          const fields = [
            { name: 'Buyer', value: `<@${targetMember.id}>`, inline: true },
            { name: 'Role', value: `<@&${role.id}>`, inline: true },
          ];
          if (rule) {
            const label = rule.label || role.name;
            fields.push({
              name: 'Langkah Buyer',
              value: `Daftarkan UID untuk role ini: \`${prefix}add <uid> ${label}\`\nUID role lain tidak otomatis ikut.`,
              inline: false,
            });
          }
          return replyEmbed(message, COLORS.ok, 'Role Ditambahkan', null, fields);
        }

        await targetMember.roles.remove(role, `Dicabut oleh ${message.author.tag} via ${prefix}delrole`);
        const revoked = await buyerQuota.revokeRoleScriptsFromUids({
          discordId: targetMember.id,
          roleId: role.id,
          keepScripts: defaultScripts,
        });
        const fields = [
          { name: 'Buyer', value: `<@${targetMember.id}>`, inline: true },
          { name: 'Role', value: `<@&${role.id}>`, inline: true },
        ];
        if (revoked.scripts.length > 0) {
          fields.push({
            name: 'Script Dicabut',
            value: `\`${revoked.scripts.join(', ')}\` dari ${revoked.uids} UID`,
            inline: false,
          });
        }
        if (revoked.emptied > 0) {
          fields.push({
            name: 'Perhatian',
            value: `${revoked.emptied} UID tidak punya script lagi. Beri role lain atau daftar ulang.`,
            inline: false,
          });
        }
        return replyEmbed(message, COLORS.ok, 'Role Dicabut', null, fields);
      }

      if (cmd === 'setmax') {
        if (!isAdmin) {
          return replyEmbed(message, COLORS.err, 'Akses Ditolak', 'Command ini khusus Admin.');
        }
        const buyerToken = args[0] || '';
        const rawMax = args[args.length - 1];
        const roleToken = args.slice(1, -1).join(' ').trim();
        const targetMember = await resolveMember(message.guild, buyerToken);
        const rawId = targetMember ? targetMember.id : buyerToken.replace(/[<@!>]/g, '');

        let roleId = '';
        let roleLabel = 'Umum';
        if (roleToken) {
          const role = resolveRole(message.guild, roleToken, roleScripts);
          if (!role) {
            return replyEmbed(
              message,
              COLORS.warn,
              'Role Tidak Ditemukan',
              `Role \`${roleToken}\` tidak ditemukan di server ini.`
            );
          }
          const rule = roleScripts.find((r) => r.role_id === role.id);
          if (!rule) {
            return replyEmbed(
              message,
              COLORS.warn,
              'Role Belum Di-mapping',
              `Role ${role.name} belum punya script di panel Bot.`
            );
          }
          roleId = role.id;
          roleLabel = rule.label || role.name;
        } else if (roleScripts.length > 0) {
          const choices = roleScripts
            .map((r) => `${prefix}setmax @buyer ${r.label || r.role_id} 2`)
            .join('\n');
          return replyEmbed(
            message,
            COLORS.warn,
            'Format Salah',
            `Role wajib dicantumkan:\n${choices}`
          );
        }

        const { body } = await buyerQuota.setBuyerMax({
          discordId: rawId,
          roleId,
          maxUids: Number(rawMax),
          note: targetMember ? targetMember.user.username : '',
        });
        if (!body.ok) {
          return replyEmbed(
            message,
            COLORS.warn,
            'Format Salah',
            `Gunakan: \`${prefix}setmax @buyer ${roleLabel} 2\` (${body.message || body.error})`
          );
        }
        return replyEmbed(message, COLORS.ok, 'Kuota Diperbarui', null, [
          { name: 'Buyer', value: `<@${rawId}>`, inline: true },
          { name: 'Role', value: roleId ? `<@&${roleId}>` : 'Umum', inline: true },
          { name: 'Maksimal UID', value: `**${body.max_uids}**`, inline: true },
        ]);
      }
    } catch (err) {
      console.error('[bot] error memproses command:', err);
      return replyEmbed(message, COLORS.err, 'Terjadi Kesalahan', 'Gagal memproses command. Cek log server.');
    }
  });

  client.login(token).catch(async (err) => {
    const code = err && (err.code || (err.message && /disallowed intents/i.test(err.message) ? DISALLOWED_INTENTS : 0));
    if (membersIntent && (code === DISALLOWED_INTENTS || /disallowed intents/i.test(String(err && err.message)))) {
      console.warn('[bot] Server Members Intent belum aktif di Discord Developer Portal — bot jalan tanpa sinkron role otomatis. Pakai !sync sebagai gantinya.');
      try {
        await client.destroy();
      } catch {
        /* abaikan */
      }
      if (activeClient === client) activeClient = null;
      startDiscordBot({ membersIntent: false });
      return;
    }
    console.error('[bot] Gagal login Discord bot:', err && err.message ? err.message : err);
  });

  activeClient = client;
  return client;
}

/** Sinkron role semua buyer sekarang (tombol panel / !sync tanpa argumen). */
async function syncAllRoles(opts) {
  return roleSync.sweep(activeClient, { source: 'manual', force: true, ...opts });
}

async function stopDiscordBot() {
  roleSync.detach();
  if (!activeClient) return;
  const c = activeClient;
  activeClient = null;
  try {
    await c.destroy();
  } catch {
    /* ignore */
  }
}

module.exports = { startDiscordBot, stopDiscordBot, getBotStatus, getGuildRoles, syncAllRoles };
