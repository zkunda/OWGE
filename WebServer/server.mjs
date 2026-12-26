import { assetIndex, batchResponse } from './asset-batch.mjs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packEngine } from './pack.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(__dirname, 'dist');
const LIVE_DIR = path.join(ROOT_DIR, 'LastDance');
const SHARED_DIR = path.join(ROOT_DIR, 'shared');
const CERTS_DIR = path.join(__dirname, 'certs');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.gltf': 'model/gltf+json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.pak': 'application/octet-stream',
  '.bin': 'application/octet-stream',
};

function parseArgs(argv) {
  const opts = {
    port: 8080,
    host: '0.0.0.0',
    wsHost: '127.0.0.1',
    wsPort: 9001,
    https: false,
    regenCert: false,
    pack: false,
    dir: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--https') {
      opts.https = true;
    } else if (arg === '--regen-cert') {
      opts.regenCert = true;
    } else if (arg === '--batch') {
      opts.batch = true;
    } else if (arg === '--production') {
      opts.production = true;
    } else if (arg === '--pack') {
      opts.pack = true;
    } else if (arg === '--port' || arg === '-p') {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val) || val < 1 || val > 65535) {
        throw new Error(`Invalid port: ${argv[i]}`);
      }
      opts.port = val;
    } else if (arg === '--ws-port') {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val) || val < 1 || val > 65535) {
        throw new Error(`Invalid ws-port: ${argv[i]}`);
      }
      opts.wsPort = val;
    } else if (arg === '--ws-host') {
      opts.wsHost = argv[++i] || '127.0.0.1';
    } else if (arg === '--host') {
      opts.host = argv[++i] || '0.0.0.0';
    } else if (arg === '--dir') {
      opts.dir = argv[++i];
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`LastDance Local WebServer (for LAN / Mobile WebGPU testing)

Usage:
  node WebServer/server.mjs [options]

Options:
  --batch             Enable /api/assets/batch for indexed files
  --production        Cache versioned assets with immutable URLs
  --pack              Pack LastDance into WebServer/dist before serving
  --dir <mode|path>   "dist" (WebServer/dist), "live" (LastDance/), or custom path
  --https             Serve over HTTPS (required for navigator.gpu over LAN IP)
  --regen-cert        Regenerate self-signed SAN certificate in WebServer/certs/
  -p, --port <num>    Port to listen on (default: 8080)
  --host <addr>       Bind address (default: 0.0.0.0)
  -h, --help          Show this help
`);
}

function getLanIPv4s() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return [...new Set(ips)];
}

function ensureSelfSignedCert(regen = false) {
  const keyPath = path.join(CERTS_DIR, 'key.pem');
  const certPath = path.join(CERTS_DIR, 'cert.pem');
  const opensslCfgPath = path.join(CERTS_DIR, 'openssl.cnf');

  if (!regen && fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
    };
  }

  fs.mkdirSync(CERTS_DIR, { recursive: true });
  const lanIps = getLanIPv4s();
  const altNames = ['DNS.1 = localhost', 'IP.1 = 127.0.0.1'];
  lanIps.forEach((ip, idx) => {
    altNames.push(`IP.${idx + 2} = ${ip}`);
  });

  const cfg = `[req]
default_bits = 2048
prompt = no
default_md = sha256
x509_extensions = v3_req
distinguished_name = dn

[dn]
CN = LastDance Local Dev

[v3_req]
subjectAltName = @alt_names
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth

[alt_names]
${altNames.join('\n')}
`;
  fs.writeFileSync(opensslCfgPath, cfg, 'utf8');

  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '365',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-config',
        opensslCfgPath,
      ],
      { stdio: 'pipe' }
    );
  } catch (err) {
    throw new Error(
      `Failed to generate self-signed HTTPS certificate via openssl (${err.message}). ` +
        `Please install openssl or place key.pem & cert.pem into ${CERTS_DIR}.`
    );
  }

  return {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
  };
}

function resolveServeRoot(opts) {
  if (opts.pack) {
    const packed = packEngine({batch:opts.batch});
    const kb = (packed.bytes / 1024).toFixed(1);
    console.log(`[WebServer] Packed ${packed.files} files (${kb} KB) -> ${packed.outDir}`);
    return packed.outDir;
  }

  if (opts.dir === 'dist') return DIST_DIR;
  if (opts.dir === 'live') return LIVE_DIR;
  if (opts.dir) return path.resolve(process.cwd(), opts.dir);

  return fs.existsSync(path.join(DIST_DIR, 'index.html')) ? DIST_DIR : LIVE_DIR;
}

export function createRequestHandler(serveRoot,{batch=false,production=false}={}) {
  const index = batch || production ? assetIndex(serveRoot) : new Map();
  const rootResolved = fs.realpathSync(serveRoot);
  const rootPrefix = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep;
  const sharedResolved = path.resolve(SHARED_DIR);
  const sharedPrefix = sharedResolved.endsWith(path.sep) ? sharedResolved : sharedResolved + path.sep;
  const engineResolved = path.resolve(LIVE_DIR);
  const enginePrefix = engineResolved.endsWith(path.sep) ? engineResolved : engineResolved + path.sep;

  return (req, res) => {
    const method = req.method || 'GET';
    if (batch && method === 'POST' && req.url === '/api/assets/batch') return batchResponse(req,res,index);
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let reqPath = '/';
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      reqPath = decodeURIComponent(parsed.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (reqPath === '/') reqPath = '/index.html';
    const relative = reqPath.replace(/^\/+/, '');
    let filePath = path.resolve(rootResolved, relative);

    if (filePath !== rootResolved && !filePath.startsWith(rootPrefix)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    if (!fs.existsSync(filePath) && (reqPath === '/shared' || reqPath.startsWith('/shared/'))) {
      const sharedRel = reqPath.slice('/shared'.length).replace(/^\/+/, '');
      const sharedCandidate = path.resolve(sharedResolved, sharedRel);
      if (sharedCandidate !== sharedResolved && !sharedCandidate.startsWith(sharedPrefix)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      filePath = sharedCandidate;
    }

    if (!fs.existsSync(filePath) && (reqPath === '/LastDance' || reqPath.startsWith('/LastDance/'))) {
      const engineRel = reqPath.slice('/LastDance'.length).replace(/^\/+/, '');
      const engineCandidate = path.resolve(engineResolved, engineRel);
      if (engineCandidate !== engineResolved && !engineCandidate.startsWith(enginePrefix)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      filePath = engineCandidate;
    }

    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Not Found: ${reqPath}`);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const fileSize = fs.statSync(filePath).size;
    const rangeHeader = req.headers.range;
    const version = new URL(req.url,'http://localhost').searchParams.get('v');
    const record = index.get(reqPath.replace(/^\/assets\//,'/Assets/'));
    const cachePolicy = production && record && version === record.hash && record.file === filePath
      ? 'public, max-age=31536000, immutable' : 'no-store';

    if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(fileSize - 1, Number(match[2])) : fileSize - 1;
        if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < fileSize) {
          const chunkLength = end - start + 1;
          res.writeHead(206, {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Content-Length': String(chunkLength),
            'Cache-Control': cachePolicy,
          });
          if (method === 'HEAD') {
            res.end();
            return;
          }
          const rangeStream = fs.createReadStream(filePath, { start, end });
          rangeStream.on('error', () => {
            if (!res.headersSent) {
              res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            }
            res.end('Internal Server Error');
          });
          rangeStream.pipe(res);
          return;
        }
        res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
        res.end();
        return;
      }
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(fileSize),
      'Cache-Control': cachePolicy,
    });

    if (method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    });
    stream.pipe(res);
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const serveRoot = resolveServeRoot(opts);
  if (!fs.existsSync(path.join(serveRoot, 'index.html'))) {
    throw new Error(`index.html not found in serve root: ${serveRoot}`);
  }

  const handler = createRequestHandler(serveRoot,opts);
  const server = opts.https
    ? https.createServer(ensureSelfSignedCert(opts.regenCert), handler)
    : http.createServer(handler);

  // 同源 WebSocket 反向代理（/ws -> 本地 BattleServer，解决 HTTPS 局域网跨设备自签名证书 WSS 互通）
  server.on('upgrade', (req, clientSocket, head) => {
    const reqUrl = req.url || '/';
    if (reqUrl !== '/ws' && !reqUrl.startsWith('/ws?')) {
      clientSocket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      clientSocket.destroy();
      return;
    }

    const upstream = net.connect({ host: opts.wsHost, port: opts.wsPort }, () => {
      upstream.setNoDelay(true);
      clientSocket.setNoDelay(true);
      let rawReq = `${req.method || 'GET'} ${reqUrl} HTTP/${req.httpVersion}\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        rawReq += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      }
      rawReq += '\r\n';
      upstream.write(rawReq);
      if (head && head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });

    const cleanup = () => {
      if (!upstream.destroyed) upstream.destroy();
      if (!clientSocket.destroyed) clientSocket.destroy();
    };
    upstream.on('error', () => {
      if (!clientSocket.destroyed) {
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      }
      cleanup();
    });
    clientSocket.on('error', cleanup);
    upstream.on('close', cleanup);
    clientSocket.on('close', cleanup);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[WebServer] Port ${opts.port} is already in use. Try --port ${opts.port + 1}`);
    } else {
      console.error(`[WebServer] Server error:`, err);
    }
    process.exit(1);
  });

  server.listen(opts.port, opts.host, () => {
    const proto = opts.https ? 'https' : 'http';
    const lanIps = getLanIPv4s();

    console.log('');
    console.log(`[WebServer] Serving: ${serveRoot}`);
    console.log(`[WebServer] WSProxy: ${opts.https ? 'wss' : 'ws'}://<host>:${opts.port}/ws -> ws://${opts.wsHost}:${opts.wsPort}`);
    console.log(`[WebServer] Local:   ${proto}://localhost:${opts.port}/`);
    for (const ip of lanIps) {
      console.log(`[WebServer] LAN:     ${proto}://${ip}:${opts.port}/`);
    }
    console.log('');
    if (opts.https) {
      console.log('Mobile Tip: Open the LAN HTTPS URL on your phone and accept the self-signed certificate warning once.');
    } else {
      console.log('Mobile WebGPU Note: Plain HTTP over LAN IP disables navigator.gpu on mobile browsers!');
      console.log(`  - Option A (Recommended): restart with --https (npm run web:https)`);
      console.log(`  - Option B (Android USB): adb reverse tcp:${opts.port} tcp:${opts.port} -> http://localhost:${opts.port}/`);
    }
    console.log('');
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
