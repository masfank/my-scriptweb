'use strict';

/**
 * controllers/guideController.js — /admin/panduan (panduan untuk admin baru) dan
 * middleware yang menyediakan teks panduan per halaman ke semua view admin.
 */

const pageGuides = require('../utils/pageGuides');

const MENU = [
  ['dashboard', '/admin'],
  ['loader-private', '/admin/loader-private'],
  ['bot', '/admin/bot'],
  ['partners', '/admin/partners'],
  ['logs', '/admin/logs'],
  ['scripts', '/admin/scripts'],
  ['configs', '/admin/configs'],
  ['tokens', '/admin/tokens'],
  ['secret', '/admin/secret'],
];

const OWNER_ONLY = new Set(['bot', 'partners', 'scripts', 'secret']);

const COMMANDS = [
  ['!add <uid> <role>', 'Buyer', 'Daftarkan UID untuk satu role'],
  ['!myuid', 'Buyer', 'Lihat UID, role tiap UID, dan sisa kuota'],
  ['!error <kode/kata>', 'Buyer & admin', 'Penyebab & solusi error, mis. !error timeout'],
  ['!diag <uid>', 'Admin', 'Kenapa buyer gagal: cek log & status UID'],
  ['!uid <uid>', 'Admin', 'Detail UID + aktivitas terakhir'],
  ['!buyer @buyer', 'Admin', 'Semua UID, role, kuota satu buyer'],
  ['!moveuid <lama> <baru>', 'Admin', 'Buyer ganti akun, role & config ikut'],
  ['!setmax @buyer <role> <n>', 'Admin', 'Tambah slot UID buyer'],
  ['!ban <uid> / !unban <uid>', 'Admin', 'Blokir / buka UID'],
  ['!sync [@buyer]', 'Admin', 'Cadangan: cabut akses role yang sudah tidak dimiliki (otomatis sudah jalan)'],
];

/** res.locals.guides untuk partial page_guide. */
exports.locals = (req, res, next) => {
  res.locals.guides = pageGuides.PAGES;
  next();
};

exports.show = (req, res) => {
  const isLeader = req.admin && req.admin.role === 'leader';
  const pages = MENU.filter(([key]) => !(isLeader && OWNER_ONLY.has(key))).map(([key, href]) => ({
    href,
    title: pageGuides.PAGES[key].title,
    what: pageGuides.PAGES[key].what,
  }));
  res.render('guide', {
    title: 'Panduan Admin',
    admin: req.admin,
    tasks: pageGuides.TASKS,
    pages,
    commands: COMMANDS,
    msg: null,
    err: null,
  });
};
