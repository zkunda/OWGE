#!/usr/bin/env node
/**
 * OWGE GLBEditor CLI
 *
 * 用法：
 *   node LastDance/Editor/Animation/glb-editor.mjs inspect <input.glb> [--list-meshes] [--list-anims] [--prefix-stats]
 *   node LastDance/Editor/Animation/glb-editor.mjs extract-mesh <input.glb> -o <out.glb> [--meshes <indices>]
 *   node LastDance/Editor/Animation/glb-editor.mjs extract-anims <input.glb> -o <out.glb> [--match <pat>] [--indices <0,1,5-9>] [--names <a,b>]
 *   node LastDance/Editor/Animation/glb-editor.mjs split-anims <input.glb> -o <outDir> [--by-prefix | --by-count <N> | --each | --config <groups.json>] [--min-group-size <N>]
 *   node LastDance/Editor/Animation/glb-editor.mjs split <input.glb> -o <outDir> [--mesh-name <file.glb>] [--by-prefix | --by-count <N> | --each | --config <groups.json>] [--min-group-size <N>]
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  readGLBJsonOnly,
  readGLB,
  extractMeshGLB,
  extractAnimationsGLB,
  compilePattern,
  parseIndexList,
  sanitizeFileName,
  getAnimPrefix,
  getAnimationDuration,
} from './glb-core.mjs';

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    } else if (tok === '-o') {
      args.out = argv[++i];
    } else {
      args._.push(tok);
    }
  }
  return args;
}

function printHelp() {
  console.log(`OWGE GLBEditor — Mesh 与动画无损拆分/分组工具（纯 Node ESM，零依赖）

用法:
  node LastDance/Editor/Animation/glb-editor.mjs <command> <input.glb> [options]

命令:
  inspect <input.glb>       查看模型/骨架/贴图/动画概况
    --list-meshes           列出全部 Mesh 名称与图元数
    --list-anims            列出全部动画下标、名称与时长
    --prefix-stats          按 "_" 前缀统计动画分组分布

  extract-mesh <input.glb>  剥离全部动画，输出纯 Mesh + Skeleton + 贴图 .glb
    -o <out.glb>            输出路径（必填）
    --meshes <0,1,3-5>      可选：仅保留指定下标的 Mesh

  extract-anims <input.glb> 提取选中动画为独立纯动画 .glb（保留骨骼名与层级）
    -o <out.glb>            输出路径（必填）
    --match <pattern>       按通配符（如 "Boomerang_*"）或 /regex/i 匹配（支持逗号多模式）
    --indices <0,1,5-10>    按动画下标范围提取
    --names <a,b,c>         按精确动画名提取

  split-anims <input.glb>   一次读取并按组批量拆分多个纯动画 .glb + manifest.json
    -o <outDir>             输出目录（必填）
    --anims-dir <name>      动画输出子目录名（默认 "anims"）
    --by-prefix             按 "_" 前缀自动分组（默认模式）
    --min-group-size <N>    配合 --by-prefix：少于 N 条的小组合并进 misc.glb（默认 2）
    --by-count <N>          每 N 条动画打成一个包（anim_group_000.glb ...）
    --each                  每条动画单独输出一个 .glb
    --config <groups.json>  按自定义 JSON 分组配置拆分

  split <input.glb>         一键拆分：1 个纯模型 .glb + 多个分组纯动画 .glb + manifest.json
    -o <outDir>             输出目录（必填）
    --mesh-name <name.glb>  纯模型文件名（默认 <输入文件名>_mesh.glb）
    （其余分组参数同 split-anims）
`);
}

function cmdInspect(inputPath, args) {
  const { gltf, fileSize, jsonLen, binLen } = readGLBJsonOnly(inputPath);
  const anims = gltf.animations || [];
  const meshes = gltf.meshes || [];

  console.log(`File:       ${inputPath}`);
  console.log(`Size:       ${formatBytes(fileSize)} (JSON: ${formatBytes(jsonLen)}, BIN: ${formatBytes(binLen)})`);
  console.log(`Nodes:      ${gltf.nodes?.length ?? 0}`);
  console.log(`Meshes:     ${meshes.length}`);
  console.log(`Skins:      ${gltf.skins?.length ?? 0}`);
  console.log(`Materials:  ${gltf.materials?.length ?? 0}`);
  console.log(`Images:     ${gltf.images?.length ?? 0}`);
  console.log(`Animations: ${anims.length}`);
  console.log(`Accessors:  ${gltf.accessors?.length ?? 0} | BufferViews: ${gltf.bufferViews?.length ?? 0}`);

  if (args['list-meshes']) {
    console.log('\n--- Meshes ---');
    meshes.forEach((m, i) => {
      console.log(`  [${i}] ${m.name || '(unnamed)'} (primitives=${m.primitives?.length ?? 0})`);
    });
  }

  if (args['prefix-stats']) {
    const counts = new Map();
    for (const a of anims) {
      const p = getAnimPrefix(a.name);
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    console.log(`\n--- Animation Prefix Groups (${sorted.length} prefixes) ---`);
    for (const [prefix, count] of sorted) {
      console.log(`  ${prefix.padEnd(28)} : ${count}`);
    }
  }

  if (args['list-anims']) {
    console.log('\n--- Animations ---');
    anims.forEach((a, i) => {
      const dur = getAnimationDuration(gltf, a).toFixed(3);
      console.log(`  [${String(i).padStart(4)}] ${a.name || '(unnamed)'} (${dur}s, ch=${a.channels?.length ?? 0})`);
    });
  }
}

function selectAnimationIndices(gltf, args) {
  const anims = gltf.animations || [];
  const selected = new Set();

  if (args.indices) {
    for (const idx of parseIndexList(String(args.indices), anims.length)) {
      selected.add(idx);
    }
  }
  if (args.names) {
    const nameSet = new Set(String(args.names).split(',').map((s) => s.trim()).filter(Boolean));
    anims.forEach((a, i) => {
      if (nameSet.has(a.name)) selected.add(i);
    });
  }
  if (args.match) {
    const matchers = String(args.match).split(',').map((p) => compilePattern(p.trim()));
    anims.forEach((a, i) => {
      const name = a.name || `anim_${i}`;
      if (matchers.some((fn) => fn(name))) selected.add(i);
    });
  }

  if (!args.indices && !args.names && !args.match) {
    for (let i = 0; i < anims.length; i++) selected.add(i);
  }
  return Array.from(selected).sort((a, b) => a - b);
}

function buildAnimGroups(gltf, args) {
  const anims = gltf.animations || [];
  /** @type {Map<string, number[]>} */
  const groups = new Map();

  if (args.config) {
    const cfg = JSON.parse(fs.readFileSync(String(args.config), 'utf8'));
    const assigned = new Set();
    for (const [groupName, patterns] of Object.entries(cfg.groups || {})) {
      const matchers = (Array.isArray(patterns) ? patterns : [patterns]).map((p) => compilePattern(String(p)));
      const list = [];
      anims.forEach((a, i) => {
        if (assigned.has(i)) return;
        const name = a.name || `anim_${i}`;
        if (matchers.some((fn) => fn(name))) {
          assigned.add(i);
          list.push(i);
        }
      });
      if (list.length > 0) groups.set(sanitizeFileName(groupName), list);
    }
    if (cfg.rest !== false && cfg.rest !== null) {
      const restName = sanitizeFileName(typeof cfg.rest === 'string' ? cfg.rest.replace(/\.glb$/i, '') : 'misc');
      const restList = [];
      for (let i = 0; i < anims.length; i++) {
        if (!assigned.has(i)) restList.push(i);
      }
      if (restList.length > 0) groups.set(restName, restList);
    }
    return { groups, config: cfg };
  }

  if (args.each) {
    const usedNames = new Map();
    anims.forEach((a, i) => {
      let base = sanitizeFileName(a.name || `anim_${i}`);
      const dup = usedNames.get(base) ?? 0;
      usedNames.set(base, dup + 1);
      if (dup > 0) base = `${base}_${dup}`;
      groups.set(base, [i]);
    });
    return { groups, config: null };
  }

  if (args['by-count']) {
    const chunkSize = Math.max(1, Number.parseInt(String(args['by-count']), 10) || 32);
    for (let start = 0; start < anims.length; start += chunkSize) {
      const gIdx = Math.floor(start / chunkSize);
      const list = [];
      for (let i = start; i < Math.min(start + chunkSize, anims.length); i++) list.push(i);
      groups.set(`anim_group_${String(gIdx).padStart(3, '0')}`, list);
    }
    return { groups, config: null };
  }

  // 默认：--by-prefix（按 "_" 前缀自动分组）
  const minGroupSize = Math.max(1, Number.parseInt(String(args['min-group-size'] ?? '2'), 10) || 2);
  const rawBuckets = new Map();
  anims.forEach((a, i) => {
    const prefix = sanitizeFileName(getAnimPrefix(a.name || `anim_${i}`));
    if (!rawBuckets.has(prefix)) rawBuckets.set(prefix, []);
    rawBuckets.get(prefix).push(i);
  });

  const misc = [];
  for (const [prefix, list] of rawBuckets) {
    if (list.length < minGroupSize) {
      misc.push(...list);
    } else {
      groups.set(prefix, list);
    }
  }
  if (misc.length > 0) {
    const existing = groups.get('misc') || [];
    groups.set('misc', existing.concat(misc));
  }
  return { groups, config: null };
}

function cmdExtractMesh(inputPath, args) {
  if (!args.out) throw new Error('Missing -o <out.glb>');
  const { gltf, bin, fileSize } = readGLB(inputPath);
  const meshIndices = args.meshes ? parseIndexList(String(args.meshes), (gltf.meshes || []).length) : null;
  const { glb, stats } = extractMeshGLB(gltf, bin, { meshIndices });
  fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  fs.writeFileSync(args.out, glb);
  console.log(
    `[extract-mesh] ${inputPath} (${formatBytes(fileSize)}) -> ${args.out} (${formatBytes(stats.byteLength)})` +
    ` | meshes=${stats.meshes}, skins=${stats.skins}, images=${stats.images}, nodes=${stats.nodes}`
  );
}

function cmdExtractAnims(inputPath, args) {
  if (!args.out) throw new Error('Missing -o <out.glb>');
  const { gltf, bin } = readGLB(inputPath);
  const indices = selectAnimationIndices(gltf, args);
  if (indices.length === 0) {
    throw new Error('No animations matched the given filter.');
  }
  const { glb, stats } = extractAnimationsGLB(gltf, bin, indices);
  fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  fs.writeFileSync(args.out, glb);
  console.log(
    `[extract-anims] ${indices.length} clips -> ${args.out} (${formatBytes(stats.byteLength)})` +
    ` | nodes=${stats.nodes}, accessors=${stats.accessors}`
  );
}

function writeSplitOutputs(inputPath, args, includeMesh) {
  if (!args.out) throw new Error('Missing -o <outDir>');
  const outDir = path.resolve(args.out);
  const animsSubDir = sanitizeFileName(typeof args['anims-dir'] === 'string' ? args['anims-dir'] : 'anims');
  const animsDir = path.join(outDir, animsSubDir);
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(animsDir, { recursive: true });

  const t0 = performance.now();
  const { gltf, bin, fileSize } = readGLB(inputPath);
  const baseName = path.basename(inputPath, path.extname(inputPath));
  const { groups, config } = buildAnimGroups(gltf, args);

  const manifest = {
    source: path.basename(inputPath),
    mesh: null,
    groups: {},
    clips: {},
  };

  let totalAnimBytes = 0;
  let totalClips = 0;
  const extFiles = [];
  const extClips = {};
  for (const [groupName, indices] of groups) {
    const fileName = `${groupName}.glb`;
    const relPath = `${animsSubDir}/${fileName}`;
    const fullPath = path.join(animsDir, fileName);
    const { glb, clips, stats } = extractAnimationsGLB(gltf, bin, indices);
    fs.writeFileSync(fullPath, glb);

    const fileIdx = extFiles.length;
    extFiles.push(relPath);

    totalAnimBytes += stats.byteLength;
    totalClips += clips.length;
    manifest.groups[groupName] = {
      file: relPath,
      size: stats.byteLength,
      clipCount: clips.length,
    };
    for (const c of clips) {
      manifest.clips[c.name] = {
        group: groupName,
        file: relPath,
        animIndex: c.index,
        duration: c.duration,
      };
      extClips[c.name] = [fileIdx, c.index, c.duration];
    }
  }

  if (includeMesh) {
    const meshFileName = args['mesh-name'] || config?.mesh || `${baseName}_mesh.glb`;
    const meshOutPath = path.join(outDir, meshFileName);
    const meshTmpPath = `${meshOutPath}.tmp`;
    const meshIndices = args.meshes
      ? parseIndexList(String(args.meshes), (gltf.meshes || []).length)
      : (Array.isArray(config?.meshIndices) ? config.meshIndices : null);
    const extras = extFiles.length > 0
      ? { externalAnimations: { files: extFiles, clips: extClips } }
      : null;
    const { glb, stats } = extractMeshGLB(gltf, bin, { meshIndices, extras });
    // 先写临时文件再原子替换，保证原地覆盖安全无损
    fs.writeFileSync(meshTmpPath, glb);
    fs.renameSync(meshTmpPath, meshOutPath);
    manifest.mesh = {
      file: meshFileName,
      size: stats.byteLength,
      meshes: stats.meshes,
      skins: stats.skins,
      images: stats.images,
    };
    console.log(`[split] Mesh -> ${meshFileName} (${formatBytes(stats.byteLength)}, meshes=${stats.meshes}, skins=${stats.skins})`);
  }

  const manifestPath = path.join(outDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const elapsedMs = Math.round(performance.now() - t0);
  console.log(
    `[split] Done in ${elapsedMs}ms | source=${formatBytes(fileSize)} -> ${groups.size} anim groups (${totalClips} clips, ${formatBytes(totalAnimBytes)}) + manifest.json`
  );
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const [cmd, inputPath] = args._;
  if (!cmd || cmd === 'help' || args.help) {
    printHelp();
    return;
  }
  if (!inputPath) {
    throw new Error(`Missing <input.glb> for command "${cmd}"`);
  }

  switch (cmd) {
    case 'inspect':
      cmdInspect(inputPath, args);
      break;
    case 'extract-mesh':
      cmdExtractMesh(inputPath, args);
      break;
    case 'extract-anims':
      cmdExtractAnims(inputPath, args);
      break;
    case 'split-anims':
      writeSplitOutputs(inputPath, args, false);
      break;
    case 'split':
      writeSplitOutputs(inputPath, args, true);
      break;
    default:
      throw new Error(`Unknown command: ${cmd}`);
  }
}

try {
  main();
} catch (err) {
  console.error(`[GLBEditor Error] ${err.message}`);
  process.exitCode = 1;
}
