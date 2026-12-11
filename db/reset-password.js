'use strict';

/**
 * db/reset-password.js — ganti password admin yang lupa, dari terminal server.
 *
 *   npm run reset-password                 → daftar akun
 *   npm run reset-password -- <username>   → minta password baru (tidak tampil di layar)
 *
 * Hanya mengganti password_hash. api_token, role, dan data lain tetap.
 * Sesi login lama akun itu tetap berlaku sampai logout / cookie kedaluwarsa.
 */

require('dotenv').config();
const readline = require('readline');
const bcrypt = require('bcryptjs');
const store = require('./store');

const PASS_MIN = 6;

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    if (hidden && process.stdin.isTTY) {
      rl._writeToOutput = (s) => {
        if (s.includes(question)) rl.output.write(s);
        else if (s === '\r\n' || s === '\n') rl.output.write(s);
        else rl.output.write('*');
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden && process.stdin.isTTY) process.stdout.write('\n');
      resolve(answer);
    });
  });
}

/* stdin bukan terminal (dipipe): baca semua baris sekaligus */
async function pipedLines() {
  let buf = '';
  for await (const chunk of process.stdin) buf += chunk;
  return buf.split(/\r?\n/);
}

async function main() {
  const data = await store.read();
  const names = Object.keys(data.admins);
  const username = (process.argv[2] || '').trim();

  if (!username) {
    console.log('Akun admin di', store.paths.dbFile);
    for (const n of names) console.log(`  - ${n} (${data.admins[n].role || 'admin'})`);
    console.log('\nPakai: npm run reset-password -- <username>');
    return;
  }
  if (!data.admins[username]) {
    console.error(`Akun '${username}' tidak ada. Akun yang ada: ${names.join(', ') || '(kosong)'}`);
    process.exit(1);
  }

  let pass1;
  let pass2;
  if (process.stdin.isTTY) {
    pass1 = await ask(`Password baru untuk ${username}: `, { hidden: true });
    pass2 = await ask('Ulangi password baru: ', { hidden: true });
  } else {
    [pass1 = '', pass2 = ''] = await pipedLines();
  }

  if (pass1.length < PASS_MIN) {
    console.error(`Password minimal ${PASS_MIN} karakter. Tidak ada yang diubah.`);
    process.exit(1);
  }
  if (pass1 !== pass2) {
    console.error('Password tidak sama. Tidak ada yang diubah.');
    process.exit(1);
  }

  const hash = await bcrypt.hash(pass1, 12);
  await store.update((db) => {
    db.admins[username].password_hash = hash;
    db.admins[username].password_changed_at = new Date().toISOString();
  });
  console.log(`Password '${username}' diganti. Login di /login dengan password baru.`);
}

main().catch((err) => {
  console.error('Gagal:', err.message);
  process.exit(1);
});
