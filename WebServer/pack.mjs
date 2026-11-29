import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_SOURCE_DIR = path.join(ROOT_DIR, 'LastDance');
const DEFAULT_OUT_DIR = path.join(__dirname, 'dist');

const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db']);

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
 * @param {{ sourceDir?: string, outDir?: string }} [options]
 */
export function packEngine(options = {}) {
  const sourceDir = path.resolve(options.sourceDir || DEFAULT_SOURCE_DIR);
  const outDir = path.resolve(options.outDir || DEFAULT_OUT_DIR);

  const indexSrc = path.join(sourceDir, 'index.html');
  const srcDir = path.join(sourceDir, 'src');
  if (!fs.existsSync(indexSrc) || !fs.existsSync(srcDir)) {
    throw new Error(`[WebServer/pack] Invalid LastDance source directory: ${sourceDir}`);
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const stats = { files: 0, bytes: 0 };
  const indexDst = path.join(outDir, 'index.html');
  fs.copyFileSync(indexSrc, indexDst);
  patchIndexForMobileTouch(indexDst);
  stats.files += 1;
  stats.bytes += fs.statSync(indexDst).size;

  copyRecursive(srcDir, path.join(outDir, 'src'), stats);

  const buildInfo = {
    engine: 'LastDance',
    packedAt: new Date().toISOString(),
    files: stats.files,
    totalBytes: stats.bytes,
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
  const result = packEngine();
  const kb = (result.bytes / 1024).toFixed(1);
  console.log(`[WebServer/pack] Packed ${result.files} files (${kb} KB) -> ${result.outDir}`);
}
