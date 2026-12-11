'use strict';

const { formatWib, wibDate } = require('../utils/time');

const store = require('../db/store');
const asyncHandler = require('../middleware/asyncHandler');
const { normalizeClient, inferScriptClient, CLIENT_LABELS } = require('../utils/scriptClient');

const MAX_SOURCE = 2_000_000;

function displayTime(iso) {
  return formatWib(iso);
}

function back(res, path, key, message) {
  return res.redirect(`${path}?${key}=` + encodeURIComponent(message));
}

exports.list = asyncHandler(async (req, res) => {
  const data = await store.read();
  const files = await store.listScripts();

  const usedBy = {};
  for (const entry of Object.values(data.whitelist)) {
    for (const name of entry.scripts) usedBy[name] = (usedBy[name] || 0) + 1;
  }

  const rows = files.map((file) => {
    const meta = data.scripts[file.name];
    const client = inferScriptClient(file.name, meta);
    return {
      name: file.name,
      client,
      client_label: CLIENT_LABELS[client] || 'CGT',
      version: meta && meta.version ? meta.version : '—',
      size_kb: (file.size / 1024).toFixed(1),
      updated_at_display: displayTime(meta && meta.updated_at),
      used_by: usedBy[file.name] || 0,
      partner: meta && meta.partner ? meta.partner : '',
    };
  });

  res.render('scripts', {
    title: 'Scripts',
    admin: req.admin,
    rows,
    msg: typeof req.query.ok === 'string' ? req.query.ok : null,
    err: typeof req.query.err === 'string' ? req.query.err : null,
  });
});

exports.newForm = asyncHandler(async (req, res) => {
  res.render('script_form', {
    title: 'Script baru',
    admin: req.admin,
    mode: 'new',
    action: '/admin/scripts',
    name: '',
    targetClient: 'cgt',
    version: '1.0.0',
    source: '',
    msg: null,
    err: typeof req.query.err === 'string' ? req.query.err : null,
  });
});

exports.editForm = asyncHandler(async (req, res) => {
  const name = req.params.name;
  const source = await store.readScript(name);
  if (source === null) {
    return res.status(404).render('error', {
      title: '404',
      status: 404,
      message: `Script '${name}' tidak ditemukan`,
    });
  }

  const data = await store.read();
  const meta = data.scripts[name];

  res.render('script_form', {
    title: `Edit ${name}`,
    admin: req.admin,
    mode: 'edit',
    action: `/admin/scripts/${encodeURIComponent(name)}`,
    name,
    targetClient: inferScriptClient(name, meta),
    version: meta && meta.version ? meta.version : '1.0.0',
    source,
    msg: null,
    err: typeof req.query.err === 'string' ? req.query.err : null,
  });
});

exports.saveNew = asyncHandler(async (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const client = normalizeClient(req.body.client) || inferScriptClient(name, null);
  const version = (typeof req.body.version === 'string' ? req.body.version.trim() : '') || '1.0.0';
  const source = typeof req.body.source_code === 'string' ? req.body.source_code : '';

  if (!store.isSafeName(name)) {
    return back(res, '/admin/scripts/new', 'err', 'Nama script: huruf, angka, _ dan - (maks 64)');
  }
  if (version.length > 32) return back(res, '/admin/scripts/new', 'err', 'Versi maksimal 32 karakter');
  if (!source) return back(res, '/admin/scripts/new', 'err', 'Source tidak boleh kosong');
  if (source.length > MAX_SOURCE) return back(res, '/admin/scripts/new', 'err', 'Source terlalu besar');

  const data = await store.read();
  if (data.scripts[name] || (await store.readScript(name)) !== null) {
    return back(res, '/admin/scripts/new', 'err', 'Script sudah ada');
  }

  await store.writeScript(name, source);
  await store.update((db) => {
    db.scripts[name] = { client, version, updated_at: new Date().toISOString() };
  });

  return back(res, '/admin/scripts', 'ok', `Script ${name} dibuat`);
});

exports.update = asyncHandler(async (req, res) => {
  const oldName = req.params.name;
  const newName = (typeof req.body.name === 'string' ? req.body.name.trim() : '') || oldName;
  const client = normalizeClient(req.body.client) || inferScriptClient(newName, null);
  const version = (typeof req.body.version === 'string' ? req.body.version.trim() : '') || '1.0.0';
  const source = typeof req.body.source_code === 'string' ? req.body.source_code : '';
  const editUrl = `/admin/scripts/${encodeURIComponent(oldName)}`;

  if (!store.isSafeName(newName)) {
    return back(res, editUrl, 'err', 'Nama script: huruf, angka, _ dan - (maks 64)');
  }
  if (version.length > 32) return back(res, editUrl, 'err', 'Versi maksimal 32 karakter');
  if (!source) return back(res, editUrl, 'err', 'Source tidak boleh kosong');
  if (source.length > MAX_SOURCE) return back(res, editUrl, 'err', 'Source terlalu besar');

  if ((await store.readScript(oldName)) === null) {
    return res.status(404).render('error', {
      title: '404',
      status: 404,
      message: `Script '${oldName}' tidak ditemukan`,
    });
  }

  const isRename = newName !== oldName;
  if (isRename) {
    const data = await store.read();
    if (data.scripts[newName] || (await store.readScript(newName)) !== null) {
      return back(res, editUrl, 'err', `Script '${newName}' sudah ada`);
    }
  }

  /* file dulu, metadata belakangan: metadata gagal = file tetap terlayani */
  await store.writeScript(newName, source);
  await store.update((db) => {
    const now = new Date().toISOString();
    /* penanda mitra ikut terbawa saat edit/rename (lihat utils/partners.js) */
    const partnerId = db.scripts[oldName] && db.scripts[oldName].partner;
    if (isRename) {
      delete db.scripts[oldName];

      const swapList = (arr) =>
        Array.isArray(arr)
          ? Array.from(new Set(arr.map((s) => (s === oldName ? newName : s))))
          : arr;

      for (const entry of Object.values(db.whitelist || {})) {
        if (entry && Array.isArray(entry.scripts) && entry.scripts.includes(oldName)) {
          entry.scripts = swapList(entry.scripts);
        }
      }
      for (const tok of Object.values(db.tokens || {})) {
        if (tok && tok.bundle === oldName) tok.bundle = newName;
      }
      for (const perScript of Object.values(db.configs || {})) {
        if (perScript && perScript[oldName]) {
          if (!perScript[newName]) perScript[newName] = perScript[oldName];
          delete perScript[oldName];
        }
      }
      const bc = db.settings && db.settings.bot_config;
      if (bc && typeof bc === 'object') {
        if (Array.isArray(bc.default_scripts)) bc.default_scripts = swapList(bc.default_scripts);
        if (Array.isArray(bc.role_scripts)) {
          for (const rs of bc.role_scripts) {
            if (rs && Array.isArray(rs.scripts)) rs.scripts = swapList(rs.scripts);
          }
        }
      }
    }
    db.scripts[newName] = { client, version, updated_at: now, ...(partnerId ? { partner: partnerId } : {}) };
    if (isRename && partnerId && db.settings.partners && db.settings.partners[partnerId]) {
      const p = db.settings.partners[partnerId];
      p.scripts = (p.scripts || []).map((s) => (s.name === oldName ? { ...s, name: newName } : s));
    }
  });

  if (isRename) {
    await store.deleteScript(oldName);
    return back(res, '/admin/scripts', 'ok', `Script ${oldName} diubah menjadi ${newName}`);
  }

  return back(res, '/admin/scripts', 'ok', `Script ${oldName} disimpan`);
});

exports.remove = asyncHandler(async (req, res) => {
  const name = req.params.name;
  const data = await store.read();
  const used = Object.values(data.whitelist).filter((e) => e.scripts.includes(name)).length;

  if (used > 0) {
    return back(res, '/admin/scripts', 'err', `Script masih dipakai ${used} UID`);
  }

  await store.deleteScript(name);
  await store.update((db) => {
    delete db.scripts[name];
  });

  return back(res, '/admin/scripts', 'ok', `Script ${name} dihapus`);
});

exports.exportData = asyncHandler(async (req, res) => {
  const data = await store.read();
  const files = await store.listScripts();
  const scripts = [];

  for (const file of files) {
    const source = await store.readScript(file.name);
    if (source === null) continue;
    const meta = data.scripts[file.name] || {};
    scripts.push({
      name: file.name,
      client: inferScriptClient(file.name, meta),
      version: meta.version || '1.0.0',
      updated_at: meta.updated_at || null,
      source,
    });
  }

  const dateTag = wibDate();
  res.setHeader('Content-Disposition', `attachment; filename="scripts-export-${dateTag}.json"`);
  return res.json({
    type: 'script-web-scripts',
    version: 1,
    exported_at: new Date().toISOString(),
    scripts,
  });
});

exports.importData = asyncHandler(async (req, res) => {
  const rawPayload = typeof req.body.payload === 'string' ? req.body.payload.trim() : '';
  const overwrite = req.body.overwrite === '1' || req.body.overwrite === 'true';

  if (!rawPayload) return back(res, '/admin/scripts', 'err', 'Isi JSON import tidak boleh kosong');

  let parsed;
  try {
    parsed = JSON.parse(rawPayload);
  } catch {
    return back(res, '/admin/scripts', 'err', 'Format JSON script tidak valid');
  }

  let items = [];
  const rawList = parsed && typeof parsed === 'object' && parsed.scripts !== undefined ? parsed.scripts : parsed;
  if (Array.isArray(rawList)) {
    items = rawList;
  } else if (rawList && typeof rawList === 'object') {
    items = Object.entries(rawList).map(([name, val]) => ({ name, ...(val && typeof val === 'object' ? val : {}) }));
  } else {
    return back(res, '/admin/scripts', 'err', 'Struktur JSON script tidak valid');
  }

  const data = await store.read();
  let added = 0;
  let updated = 0;
  let skipped = 0;
  const metaUpdates = {};

  for (const item of items) {
    if (!item || typeof item !== 'object') {
      skipped++;
      continue;
    }
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const source = typeof item.source === 'string' ? item.source : '';
    const version = (typeof item.version === 'string' ? item.version.trim() : '').slice(0, 32) || '1.0.0';

    if (!store.isSafeName(name) || !source || source.length > MAX_SOURCE) {
      skipped++;
      continue;
    }

    const existed = Boolean(data.scripts[name]) || (await store.readScript(name)) !== null;
    if (existed && !overwrite) {
      skipped++;
      continue;
    }

    await store.writeScript(name, source);
    metaUpdates[name] = {
      client: normalizeClient(item.client) || inferScriptClient(name, null),
      version,
      updated_at: typeof item.updated_at === 'string' && item.updated_at ? item.updated_at : new Date().toISOString(),
    };
    if (existed) updated++;
    else added++;
  }

  if (Object.keys(metaUpdates).length > 0) {
    await store.update((db) => {
      for (const [name, meta] of Object.entries(metaUpdates)) {
        db.scripts[name] = meta;
      }
    });
  }

  return back(res, '/admin/scripts', 'ok', `Import script selesai: ${added} ditambah, ${updated} ditimpa, ${skipped} dilewati.`);
});
