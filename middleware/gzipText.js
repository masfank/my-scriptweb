'use strict';

/**
 * middleware/gzipText.js — gzip untuk balasan teks besar (source script terenkripsi).
 *
 * Source script 200 KB dikirim sebagai hex (±400 KB). Buyer dengan koneksi
 * lambat bisa kena timeout di MakeRequest. Kalau client mengirim
 * `Accept-Encoding: gzip`, balasan ≥ 8 KB dikompres. Client yang tidak
 * mengirim header itu (sebagian build game) tetap menerima teks biasa.
 */

const zlib = require('zlib');

const MIN_BYTES = 8 * 1024;

module.exports = function gzipText(req, res, next) {
  const accepts = /\bgzip\b/i.test(String(req.get('accept-encoding') || ''));
  if (!accepts) return next();

  const send = res.send.bind(res);
  res.send = (body) => {
    if (typeof body !== 'string' || Buffer.byteLength(body) < MIN_BYTES || res.get('Content-Encoding')) {
      return send(body);
    }
    const gz = zlib.gzipSync(Buffer.from(body, 'utf8'), { level: 6 });
    res.set('Content-Encoding', 'gzip');
    res.vary('Accept-Encoding');
    if (!res.get('Content-Type')) res.type('text/plain');
    return send(gz);
  };
  return next();
};
