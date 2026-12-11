'use strict';

/**
 * controllers/partnerController.js — halaman Mitra (/admin/partners).
 *
 * Mitra = penjual lain yang daftar UID-nya ada di GitHub/Pastebin. Buyer mitra
 * memakai Loader Publik yang sama; lihat utils/partners.js untuk alurnya.
 */

const store = require('../db/store');
const asyncHandler = require('../middleware/asyncHandler');
const partners = require('../utils/partners');
const { formatWib, timeAgo } = require('../utils/time');

function back(res, key, message, id) {
  const hash = id ? `#p-${id}` : '';
  return res.redirect(`/admin/partners?${key}=${encodeURIComponent(message)}${hash}`);
}

exports.list = asyncHandler(async (req, res) => {
  const data = await store.read();
  const files = new Set((await store.listScripts()).map((f) => f.name));
  const logs = await store.readLogs(1000);
  const dayAgo = Date.now() - 86400000;
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

  const roleRules = (data.settings.bot_config && Array.isArray(data.settings.bot_config.role_scripts)) ? data.settings.bot_config.role_scripts : [];
  const scriptOptions = [...files].sort((a, b) => a.localeCompare(b));
  const loaderSources = {};
  for (const p of partners.list(data)) {
    if (p.loader_script && files.has(p.loader_script)) loaderSources[p.id] = await store.readScript(p.loader_script);
  }
  const rows = partners.list(data).map((p) => {
    const uids = Object.entries(p.uids || {});
    const tag = `mitra: `;
    const runs = logs.filter((l) => new Date(l.at).getTime() >= dayAgo && l.result === 'ok' && String(l.detail || '').startsWith(tag) && String(l.detail).includes(p.id));
    return {
      ...partners.publicView(p),
      uidCount: uids.length,
      overlap: uids.filter(([uid]) => data.whitelist[uid]).length,
      sample: uids.slice(0, 8).map(([uid, r]) => ({ uid, name: r.name || '', expires: r.expires ? formatWib(r.expires) : '' })),
      match: q && p.uids && p.uids[q] ? p.uids[q] : null,
      runs24: runs.length,
      runUids24: new Set(runs.map((l) => l.uid)).size,
      scriptRows: (p.scripts || []).map((s) => ({ ...s, hasFile: files.has(s.name) })),
      scriptsText: (p.scripts || []).map((s) => (s.path ? `${s.name}=${s.path}` : s.name)).join('\n'),
      syncedDisplay: p.sync_ok_at ? `${formatWib(p.sync_ok_at)} (${timeAgo(p.sync_ok_at)})` : 'belum pernah',
      scriptsSyncedDisplay: p.scripts_synced_at ? `${formatWib(p.scripts_synced_at)} (${timeAgo(p.scripts_synced_at)})` : '',
      tokenSource: partners.tokenSource(p),
      loaderExists: Boolean(p.loader_script && files.has(p.loader_script)),
      loaderWarnings: loaderSources[p.id] ? partners.loaderWarnings(loaderSources[p.id]) : [],
      /* role Discord yang memberi script mitra (deteksi role lewat bot) */
      roles: roleRules
        .filter((r) => (r.scripts || []).some((s) => s === p.loader_script || (p.scripts || []).some((x) => x.name === s)))
        .map((r) => ({ label: r.label || r.role_id, max: r.max_uids || 1, scripts: r.scripts })),
      buyerUids: Object.values(data.whitelist).filter((e) => p.loader_script && (e.scripts || []).includes(p.loader_script)).length,
    };
  });

  res.render('partners', {
    title: 'Mitra',
    admin: req.admin,
    rows,
    scriptOptions,
    q,
    msg: typeof req.query.ok === 'string' ? req.query.ok : null,
    err: typeof req.query.err === 'string' ? req.query.err : null,
  });
});

exports.save = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const isNew = !req.params.id;
  const id = isNew ? String(body.id || '').trim().toLowerCase() : req.params.id;
  if (!partners.ID_RE.test(id)) return back(res, 'err', 'ID mitra: 2–24 huruf kecil/angka/strip, mis. "zuante".');
  /* loader mitra bisa langsung ditempel di form → disimpan sebagai script "<id>-loader" */
  const loaderSource = typeof body.loader_source === 'string' ? body.loader_source.replace(/\r\n/g, '\n') : '';
  const { errors, config } = partners.sanitizeConfig({
    ...body,
    loader_script: String(body.loader_script || '').trim() || (loaderSource.trim() && partners.ID_RE.test(id) ? `${id}-loader` : ''),
  });
  /* token: kosong = tidak diubah, centang "hapus" = dibuang */
  const newToken = String(body.token || '').trim();
  const clearToken = body.clear_token === '1';
  if (newToken && !partners.TOKEN_RE.test(newToken)) errors.push('Token GitHub tidak valid (salin utuh, mis. github_pat_… atau ghp_…).');
  if (loaderSource.trim()) {
    if (/^\s*<(!doctype|html)/i.test(loaderSource)) errors.push('Yang ditempel halaman HTML, bukan source Lua.');
    if (Buffer.byteLength(loaderSource, 'utf8') > 2 * 1024 * 1024) errors.push('Loader terlalu besar (maks 2 MB).');
  }
  if (errors.length) return back(res, 'err', errors.join(' '), isNew ? '' : id);

  const data = await store.read();
  if (isNew && partners.get(data, id)) return back(res, 'err', `ID "${id}" sudah dipakai.`);
  const owned = (name) => data.scripts[name] && !data.scripts[name].partner;
  if (config.loader_script && owned(config.loader_script) && loaderSource.trim()) {
    return back(res, 'err', `Script "${config.loader_script}" milik panel ini. Pakai nama lain untuk loader mitra.`, isNew ? '' : id);
  }
  if (config.loader_script && !loaderSource.trim() && (await store.readScript(config.loader_script)) === null) {
    return back(res, 'err', `Script "${config.loader_script}" belum ada. Tempel source loader mitra di form, atau upload di Scripts Lua.`, isNew ? '' : id);
  }
  /* nama script mitra tidak boleh menimpa script milik panel ini / mitra lain */
  for (const s of config.scripts) {
    const meta = data.scripts[s.name];
    if (meta && meta.partner && meta.partner !== id) return back(res, 'err', `Script "${s.name}" sudah milik mitra "${meta.partner}".`, id);
    if (meta && !meta.partner && s.path) return back(res, 'err', `Script "${s.name}" sudah ada sebagai script panel ini. Pakai nama lain (mis. ${id}-${s.name}).`, id);
  }

  if (loaderSource.trim()) await store.writeScript(config.loader_script, loaderSource);

  await store.update((db) => {
    if (config.loader_script) {
      const prevMeta = db.scripts[config.loader_script] || {};
      db.scripts[config.loader_script] = {
        ...prevMeta,
        client: config.client,
        version: prevMeta.version || '1.0',
        partner: id,
        ...(loaderSource.trim() ? { updated_at: new Date().toISOString() } : {}),
      };
    }
    db.settings.partners = { ...(db.settings.partners || {}) };
    const prev = db.settings.partners[id] || { uids: {}, created_at: new Date().toISOString() };
    const urlChanged = prev.uid_url && prev.uid_url !== config.uid_url;
    db.settings.partners[id] = { ...prev, ...config, synced_at: urlChanged ? '' : prev.synced_at || '' };
    if (newToken) {
      db.settings.partners[id].token = newToken;
      db.settings.partners[id].token_updated_at = new Date().toISOString();
    } else if (clearToken) {
      delete db.settings.partners[id].token;
      delete db.settings.partners[id].token_updated_at;
    }
    /* tandai script supaya panel tahu ini milik mitra */
    for (const s of config.scripts) {
      if (db.scripts[s.name]) {
        db.scripts[s.name].partner = id;
        db.scripts[s.name].client = config.client;
      }
    }
  });

  if (!config.uid_url) return back(res, 'ok', `Mitra "${config.name}" disimpan.`, id);
  const sync = await partners.syncUids(id);
  const syncMsg = sync.ok ? `${Object.keys(sync.uids).length} UID tersinkron.` : `Sinkron UID gagal: ${sync.error}`;
  return back(res, sync.ok ? 'ok' : 'err', `Mitra "${config.name}" disimpan. ${syncMsg}`, id);
});

exports.syncNow = asyncHandler(async (req, res) => {
  const id = req.params.id;
  const what = req.body && req.body.what === 'scripts' ? 'scripts' : 'uids';
  if (what === 'scripts') {
    const r = await partners.syncScripts(id);
    if (r.error) return back(res, 'err', r.error, id);
    const msg = `${r.done.length} script diperbarui.${r.errors.length ? ` Gagal: ${r.errors.join(' · ')}` : ''}`;
    return back(res, r.ok ? 'ok' : 'err', msg, id);
  }
  const r = await partners.syncUids(id);
  if (!r.ok) return back(res, 'err', `Sinkron gagal: ${r.error}`, id);
  const s = r.stats;
  return back(res, 'ok', `${s.total} UID aktif (${s.expired} kedaluwarsa, ${s.disabled} nonaktif, ${s.invalid} baris diabaikan).`, id);
});

exports.toggle = asyncHandler(async (req, res) => {
  const id = req.params.id;
  let name = '';
  let enabled = false;
  await store.update((db) => {
    const p = db.settings.partners && db.settings.partners[id];
    if (!p) return;
    p.enabled = p.enabled === false;
    enabled = p.enabled;
    name = p.name;
  });
  if (!name) return back(res, 'err', 'Mitra tidak ditemukan.');
  return back(res, 'ok', `Mitra "${name}" ${enabled ? 'diaktifkan' : 'dinonaktifkan — buyer mitra tidak bisa memuat script mitra'}.`, id);
});

exports.remove = asyncHandler(async (req, res) => {
  const id = req.params.id;
  await store.update((db) => {
    if (!db.settings.partners) return;
    delete db.settings.partners[id];
    for (const meta of Object.values(db.scripts)) if (meta && meta.partner === id) delete meta.partner;
  });
  return back(res, 'ok', `Mitra "${id}" dihapus. File script-nya tetap ada di Scripts Lua.`);
});
