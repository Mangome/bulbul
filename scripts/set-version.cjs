#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const rootDir = path.join(__dirname, '..');

// 读取当前版本号
function getCurrentVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf-8'));
  return pkg.version;
}

// Semver 比较器（仅比较数字部分，预发布标签按字母序）
function compareSemver(a, b) {
  const parseVersion = (v) => {
    const match = v.match(/^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/);
    if (!match) return null;
    return { major: +match[1], minor: +match[2], patch: +match[3], pre: match[4] || null };
  };
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return 0;
  for (const key of ['major', 'minor', 'patch']) {
    if (va[key] !== vb[key]) return va[key] - vb[key];
  }
  if (va.pre && !vb.pre) return -1;
  if (!va.pre && vb.pre) return 1;
  if (va.pre && vb.pre) return va.pre.localeCompare(vb.pre);
  return 0;
}

// 根据当前版本生成推荐版本
function suggestVersions(current) {
  const match = current.match(/^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/);
  if (!match) return [];
  const [, major, minor, patch, pre] = match;
  const M = +major, m = +minor, p = +patch;
  const suggestions = [];

  if (pre) {
    suggestions.push({ version: `${M}.${m}.${p}`, label: '正式版' });
    suggestions.push({ version: `${M}.${m}.${p}-${incrementPre(pre)}`, label: '预发布递增' });
  }
  suggestions.push({ version: `${M}.${m}.${p + 1}`, label: 'patch' });
  suggestions.push({ version: `${M}.${m + 1}.0`, label: 'minor' });
  suggestions.push({ version: `${M + 1}.0.0`, label: 'major' });

  return suggestions;
}

function incrementPre(pre) {
  const match = pre.match(/^(.+?)(?:\.(\d+))?$/);
  if (!match) return pre + '.1';
  const [, prefix, num] = match;
  if (num !== undefined) return `${prefix}.${+num + 1}`;
  return `${prefix}.1`;
}

// 同步包自身的版本，保留依赖版本和文件原有的换行风格。
function versionFiles(targetVersion) {
  const version = (value) => {
    if (typeof value !== 'string') throw new Error('缺少版本字段');
    return targetVersion;
  };
  const update = (content, pattern) => {
    if (!pattern.test(content)) throw new Error('找不到应用版本字段');
    return content.replace(pattern, (_, prefix) => prefix + targetVersion + '"');
  };
  const json = (content, lock = false) => {
    const data = JSON.parse(content);
    data.version = version(data.version);
    if (lock) data.packages[''].version = version(data.packages[''].version);
    const newline = content.includes('\r\n') ? '\r\n' : '\n';
    return JSON.stringify(data, null, 2).replace(/\n/g, newline) + newline;
  };
  const files = {
    'package.json': content => json(content),
    'package-lock.json': content => json(content, true),
    'src-tauri/Cargo.toml': content => update(content, /^(\[package\]\r?\nname = "bulbul"\r?\nversion = ")[^"]+"/m),
    'src-tauri/Cargo.lock': content => update(content, /^(\[\[package\]\]\r?\nname = "bulbul"\r?\nversion = ")[^"]+"/m),
    'src-tauri/tauri.conf.json': content => json(content),
  };
  return Object.entries(files).map(([name, transform]) => {
    const file = path.join(rootDir, name);
    const original = fs.readFileSync(file, 'utf8');
    const next = transform(original);
    const changed = name.endsWith('.json')
      ? JSON.stringify(JSON.parse(original)) !== JSON.stringify(JSON.parse(next))
      : original !== next;
    return { name, file, original, next, changed };
  });
}

function applyVersionUpdate(targetVersion) {
  const { execFileSync } = require('node:child_process');
  const tag = 'v' + targetVersion;
  if (execFileSync('git', ['tag', '--list', tag], { cwd: rootDir, encoding: 'utf8' }).trim()) {
    throw new Error('已有版本标签 ' + tag);
  }
  // 在写入之前先解析全部文件，避免某个锁文件缺失时只升了一半。
  const files = versionFiles(targetVersion).filter(f => f.changed);
  const written = [];
  try {
    for (const item of files) {
      written.push(item);
      fs.writeFileSync(item.file, item.next, 'utf8');
      console.log('已更新 ' + item.name);
    }
  } catch (error) {
    for (const item of written) fs.writeFileSync(item.file, item.original, 'utf8');
    throw error;
  }
  console.log('应用版本已更新为 ' + targetVersion);
}

const currentVersion = getCurrentVersion();
if (process.argv[2] === '--check') {
  const tag = process.argv[3];
  const mismatches = versionFiles(currentVersion).filter(f => f.changed).map(f => f.name);
  if (tag && tag !== 'v' + currentVersion) mismatches.push(tag);
  if (mismatches.length) throw new Error('与 ' + currentVersion + ' 不一致的版本项 ' + mismatches.join(', '));
  console.log('发布版本一致 ' + currentVersion);
  process.exit(0);
}

const suggestions = suggestVersions(currentVersion);

console.log(`\n当前版本: ${currentVersion}\n`);
console.log('建议版本:');
suggestions.forEach(({ version, label }, i) => {
  console.log(`  [${i + 1}] ${version.padEnd(16)} (${label})`);
});
console.log();

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

rl.question('请输入版本号（或序号选择建议版本）：', (input) => {
  rl.close();

  const trimmed = input.trim();
  if (!trimmed) {
    console.error('❌ 版本号不能为空');
    process.exit(1);
  }

  // 支持通过序号选择建议版本
  let targetVersion = trimmed;
  const index = Number(trimmed);
  if (Number.isInteger(index) && index >= 1 && index <= suggestions.length) {
    targetVersion = suggestions[index - 1].version;
  }

  // 验证版本号格式
  if (!/^\d+\.\d+\.\d+(-[a-zA-Z0-9.]+)?$/.test(targetVersion)) {
    console.error(`❌ 无效的版本号格式: ${targetVersion}`);
    console.error('格式要求: X.Y.Z 或 X.Y.Z-prerelease（如 0.7.0、0.7.0-beta.1）');
    process.exit(1);
  }

  // 禁止新版本 <= 现有版本
  if (compareSemver(targetVersion, currentVersion) <= 0) {
    console.error(`❌ 新版本 ${targetVersion} 必须大于当前版本 ${currentVersion}`);
    process.exit(1);
  }

  applyVersionUpdate(targetVersion);
});
