// Serves the app to your phone over the local network.
//   https://<pc-ip>:8443  -> for the phone over Wi-Fi (browsers only allow the camera on HTTPS)
//   http://localhost:8080 -> for this PC, or for a phone over USB with `adb reverse`
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { X509Certificate } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import selfsigned from 'selfsigned';
import qrcode from 'qrcode-terminal';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(ROOT, '..', 'docs'); // the same folder GitHub Pages serves
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443);
const HTTP_PORT = Number(process.env.HTTP_PORT || 8080);
const CERT_DIR = path.join(ROOT, '.cert');

// ---------------------------------------------------------------- network + certificate
function lanAddresses() {
  const virtual = /vethernet|wsl|virtualbox|vmware|docker|hyper-v|tailscale|zerotier|vpn|loopback/i;
  const score = (a) =>
    (virtual.test(a.name) ? 100 : 0) +
    (/^192\.168\./.test(a.address) ? 0 : /^10\./.test(a.address) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.address) ? 2 : 10);
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => (list || []).map((i) => ({ name, ...i })))
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .sort((a, b) => score(a) - score(b));
}

async function certificate(ips) {
  const keyFile = path.join(CERT_DIR, 'key.pem');
  const certFile = path.join(CERT_DIR, 'cert.pem');
  try {
    const key = fs.readFileSync(keyFile), cert = fs.readFileSync(certFile);
    const x = new X509Certificate(cert);
    const fresh = new Date(x.validTo) - Date.now() > 864e5;
    if (fresh && ips.every((ip) => x.checkIP(ip))) return { key, cert };
  } catch { /* none yet */ }
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'Optics Table' }], {
    keySize: 2048,
    algorithm: 'sha256',
    notAfterDate: new Date(Date.now() + 365 * 864e5),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...['127.0.0.1', ...ips].map((ip) => ({ type: 7, ip }))] },
    ],
  });
  fs.mkdirSync(CERT_DIR, { recursive: true });
  fs.writeFileSync(keyFile, pems.private, { mode: 0o600 });
  fs.writeFileSync(certFile, pems.cert);
  return { key: pems.private, cert: pems.cert };
}

// ---------------------------------------------------------------- static files
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.task': 'application/octet-stream',
};
const gz = new Map();

function handler(req, res) {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (url.endsWith('/')) url += 'index.html';
  const file = path.normalize(path.join(SITE, url));
  if (!file.startsWith(SITE + path.sep)) { res.writeHead(403).end(); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('Not found'); return; }
    const etag = `"${st.size}-${Math.round(st.mtimeMs)}"`;
    const head = {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache', ETag: etag, 'X-Content-Type-Options': 'nosniff',
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, head).end(); return; }
    // Compress big scripts/wasm once and keep them in memory: much faster over Wi-Fi.
    if (/\.(m?js|wasm|css|html)$/.test(file) && /gzip/.test(req.headers['accept-encoding'] || '')) {
      const key = file + etag;
      if (!gz.has(key)) gz.set(key, new Promise((ok, no) => fs.readFile(file, (e, d) => e ? no(e) : zlib.gzip(d, { level: 6 }, (e2, z) => e2 ? no(e2) : ok(z)))));
      gz.get(key).then(
        (z) => { res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', 'Content-Length': z.length }); res.end(z); },
        () => { gz.delete(key); res.writeHead(500).end(); });
      return;
    }
    res.writeHead(200, { ...head, 'Content-Length': st.size });
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}

// ---------------------------------------------------------------- start
function listen(server, port) {
  return new Promise((ok) => {
    server.once('error', (e) => {
      console.error(e.code === 'EADDRINUSE'
        ? `Port ${port} is already in use. Is the server already running in another window?`
        : `Could not open port ${port}: ${e.message}`);
      process.exit(1);
    });
    server.listen(port, '0.0.0.0', ok);
  });
}

{
  const lan = lanAddresses();
  const cert = await certificate(lan.map((a) => a.address));
  await listen(https.createServer(cert, handler), HTTPS_PORT);
  await listen(http.createServer((req, res) => {
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    if (host === 'localhost' || host === '127.0.0.1') return handler(req, res);
    res.writeHead(302, { Location: `https://${host}:${HTTPS_PORT}/` }).end(); // camera needs HTTPS
  }), HTTP_PORT);

  console.log('\n  Optics Table is running. Press Ctrl+C to stop.\n');
  console.log(`  On this PC:      http://localhost:${HTTP_PORT}`);
  if (lan.length) {
    const main = `https://${lan[0].address}:${HTTPS_PORT}`;
    console.log(`  On your phone:   ${main}   (${lan[0].name})`);
    for (const a of lan.slice(1)) console.log(`       or try:     https://${a.address}:${HTTPS_PORT}   (${a.name})`);
    console.log('\n  Scan with the phone camera (same Wi-Fi as this PC):\n');
    qrcode.generate(main, { small: true });
    console.log('  Chrome will warn about the certificate. That is expected: tap Advanced, then Proceed.\n');
  } else {
    console.log('  No network connection found, so a phone cannot reach this PC yet.\n');
  }
}
