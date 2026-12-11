'use strict';

/**
 * controllers/changelogController.js — halaman "Perubahan" (/admin/changelog).
 *
 * Sumber: CHANGELOG.md di root repo. Setiap admin punya penanda versi terakhir
 * yang sudah dibaca (admins[username].seen_version); rilis yang lebih baru
 * ditandai "Baru" dan sidebar menampilkan titik sampai halaman ini dibuka.
 */

const store = require('../db/store');
const asyncHandler = require('../middleware/asyncHandler');
const changelog = require('../utils/changelog');

function cmpVersion(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

function formatDate(ymd) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const [y, m, d] = String(ymd).split('-').map(Number);
  return y ? `${d} ${months[m - 1]} ${y}` : ymd;
}

exports.show = asyncHandler(async (req, res) => {
  const releases = changelog.load();
  const data = await store.read();
  const me = req.admin && data.admins[req.admin.username];
  const seen = (me && me.seen_version) || '';

  /* belum pernah buka: hanya rilis terbaru yang dianggap baru */
  const view = releases.map((r, i) => ({
    ...r,
    dateDisplay: formatDate(r.date),
    isNew: seen ? cmpVersion(r.version, seen) > 0 : i === 0,
    actions: r.sections.filter((s) => s.kind === 'action').flatMap((s) => s.items),
    sections: r.sections.filter((s) => s.kind !== 'action'),
  }));

  /* tandai sudah dibaca */
  const latest = releases[0] && releases[0].version;
  if (me && latest && seen !== latest) {
    await store.update((db) => {
      if (db.admins[req.admin.username]) db.admins[req.admin.username].seen_version = latest;
    });
  }

  res.render('changelog', {
    title: 'Perubahan',
    admin: req.admin,
    releases: view,
    newCount: view.filter((r) => r.isNew).length,
    msg: null,
    err: null,
  });
});

/** Middleware: titik "baru" di sidebar kalau admin belum membuka versi terbaru. */
exports.unseenBadge = async (req, res, next) => {
  try {
    if (req.method === 'GET' && req.admin) {
      const latest = changelog.latestVersion();
      const data = await store.read();
      const me = data.admins[req.admin.username];
      res.locals.changelogUnseen = Boolean(latest && me && me.seen_version !== latest);
      res.locals.appVersion = latest;
    }
  } catch {
    res.locals.changelogUnseen = false;
  }
  next();
};

exports._cmpVersion = cmpVersion;
