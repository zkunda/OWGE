import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { packFilesToPak } from '../LastDance/src/resource/PakFileSystem.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_SOURCE_DIR = path.join(ROOT_DIR, 'LastDance');
const DEFAULT_OUT_DIR = path.join(__dirname, 'dist');

const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db']);

function collectAssetFiles(dir, relPrefix = '', out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const logical = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collectAssetFiles(full, logical, out);
    } else if (entry.isFile()) {
      out.push({ path: logical, data: fs.readFileSync(full) });
    }
  }
  return out;
}

function copyRecursive(src, dst, stats) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (IGNORED_NAMES.has(entry)) continue;
      copyRecursive(path.join(src, entry), path.join(dst, entry), stats);
    }
    return;
  }

  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  stats.files += 1;
  stats.bytes += stat.size;
}

function patchIndexForMobileTouch(indexPath) {
  let html = fs.readFileSync(indexPath, 'utf8');
  if (!html.includes('touch-action: none')) {
    html = html.replace(
      '#viewport {',
      '#viewport {\n      touch-action: none;\n      user-select: none;\n      -webkit-user-select: none;'
    );
    fs.writeFileSync(indexPath, html, 'utf8');
  }
}

/**
 * 将 LastDance 引擎运行时文件打包为独立可部署静态目录 WebServer/dist/
 * @param {{ sourceDir?: string, outDir?: string, assetsDir?:string, bootFiles?:string[], batch?:boolean }} [options]
 */
export function packEngine(options = {}) {
  const sourceDir = path.resolve(options.sourceDir || DEFAULT_SOURCE_DIR);
  const outDir = path.resolve(options.outDir || DEFAULT_OUT_DIR);

  const assetsSrc = path.resolve(options.assetsDir || path.join(sourceDir, 'assets'));
  if (options.assetsDir && !fs.statSync(assetsSrc).isDirectory()) throw Error('Expected an asset directory');
  const indexSrc = path.join(sourceDir, 'index.html');
  const srcDir = path.join(sourceDir, 'src');
  if (!fs.existsSync(indexSrc) || !fs.existsSync(srcDir)) {
    throw new Error(`[WebServer/pack] Invalid LastDance source directory: ${sourceDir}`);
  }

  const assetIndex = path.join(assetsSrc,'index.json');
  const indexed = Boolean(options.assetsDir || fs.existsSync(assetIndex));
  // HTTP releases fetch assets individually. Only explicit boot dependencies enter the Pak.
  const assetFiles = indexed ? (options.bootFiles ?? []).map(key=>{
    const name = key.replace(/^\/(Assets\/)?/,'');
    if (name.split(/[\/\\]/).includes('..')) throw Error('Invalid boot path');
    return {path:'/'+name,data:fs.readFileSync(path.join(assetsSrc,name))};
  }) : collectAssetFiles(assetsSrc);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const stats = { files: 0, bytes: 0 };
  const indexDst = path.join(outDir, 'index.html');
  fs.copyFileSync(indexSrc, indexDst);
  patchIndexForMobileTouch(indexDst);
  stats.files += 1;
  stats.bytes += fs.statSync(indexDst).size;

  const netArenaSrc = path.join(sourceDir, 'net_arena.html');
  if (fs.existsSync(netArenaSrc)) {
    const netArenaDst = path.join(outDir, 'net_arena.html');
    fs.copyFileSync(netArenaSrc, netArenaDst);
    patchIndexForMobileTouch(netArenaDst);
    stats.files += 1;
    stats.bytes += fs.statSync(netArenaDst).size;
  }

  copyRecursive(srcDir, path.join(outDir, 'src'), stats);

  const sharedSrc = path.join(ROOT_DIR, 'shared');
  if (fs.existsSync(sharedSrc)) {
    copyRecursive(sharedSrc, path.join(outDir, 'shared'), stats);
  }

  // Legacy trees use one boot Pak. HTTP projects use HTTP plus optional boot files.

  const manifest = {
    version: 1,
    paks: [],
    submanifests: [],
  };

  if (indexed) {
    const revision = options.batch && fs.existsSync(assetIndex)
      ? crypto.createHash('sha256').update(fs.readFileSync(assetIndex)).digest('hex') : undefined;
    manifest.httpAssets = {baseUrl:'./assets',batch:{enabled:Boolean(revision),revision}};
  }
  if (indexed || assetFiles.length) copyRecursive(assetsSrc, path.join(outDir, 'assets'), stats);
  if (assetFiles.length) {
    const pakBytes = packFilesToPak(assetFiles);
    const hash = crypto.createHash('sha256').update(pakBytes).digest('hex').slice(0, 16);
    const paksDir = path.join(outDir, 'paks');
    fs.mkdirSync(paksDir, { recursive: true });
    const bootPakPath = path.join(paksDir, 'boot.pak');
    fs.writeFileSync(bootPakPath, pakBytes);
    stats.files += 1;
    stats.bytes += pakBytes.byteLength;

    manifest.paks.push({
      name: 'boot',
      url: './paks/boot.pak',
      version: hash,
      hash,
      size: pakBytes.byteLength,
      mount: '/',
    });
  }

  const manifestPath = path.join(outDir, 'manifest.json');
  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
  fs.writeFileSync(manifestPath, manifestJson, 'utf8');
  stats.files += 1;
  stats.bytes += Buffer.byteLength(manifestJson, 'utf8');

  const buildInfo = {
    engine: 'LastDance',
    packedAt: new Date().toISOString(),
    files: stats.files,
    totalBytes: stats.bytes,
    pakCount: manifest.paks.length,
    assetCount: assetFiles.length,
  };
  fs.writeFileSync(
    path.join(outDir, 'build-info.json'),
    JSON.stringify(buildInfo, null, 2) + '\n',
    'utf8'
  );

  return { outDir, ...stats };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const i = process.argv.indexOf('--assets');
  if (i >= 0 && !process.argv[i+1]) throw Error('Expected --assets <directory>');
  const result = packEngine({
    assetsDir:i >= 0 ? process.argv[i+1] : undefined,
    batch:process.argv.includes('--batch'),
    bootFiles:process.argv.filter(x=>x.startsWith('--boot=')).map(x=>x.slice(7))
  });
  const kb = (result.bytes / 1024).toFixed(1);
  console.log(`[WebServer/pack] Packed ${result.files} files (${kb} KB) -> ${result.outDir}`);
}
