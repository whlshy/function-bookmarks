import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { parseArgs } from 'util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const ID = `${pkg.publisher}.${pkg.name}`;
const OPEN_VSX_PATH = `${pkg.publisher}/${pkg.name}`;
const CURSOR = 'https://marketplace.cursorapi.com';
const INTERVAL_MS = 30_000;
const CONFIRMATIONS = 2;

const USAGE = `用法：npm run release:status -- [--version <版本>] [--wait <分鐘>]
  查看發布進度：GitHub 發布流程、GitHub Release、Open VSX、VS Code 商店、Cursor 商店與安裝檔。
  --version  預設是 package.json 的版本
  --wait     每 30 秒查一次，直到全部完成或超過時間；不加就只查一次
  Cursor 商店有舊快取，要連續 ${CONFIRMATIONS} 次查到新版才算完成。
  結束碼：0 全部完成、1 還沒完成、2 發布流程失敗`;

const { values } = (() => {
  try {
    return parseArgs({ options: { version: { type: 'string', default: pkg.version }, wait: { type: 'string', default: '0' }, help: { type: 'boolean', short: 'h' } } });
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(1);
  }
})();
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
const version = values.version.replace(/^v/, '');
const waitMinutes = Number(values.wait);
if (!(waitMinutes >= 0)) {
  console.error('--wait 要是分鐘數，例如 --wait 40。');
  process.exit(1);
}

function gh(args) {
  try {
    return JSON.parse(execFileSync('gh', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error('這台電腦沒有 gh 指令，請先安裝 GitHub CLI', { cause: err });
    }
    const reason = String(err.stderr ?? '').trim().split('\n')[0] || err.message.split('\n')[0];
    throw new Error(/auth login|not logged/i.test(reason) ? '還沒登入 GitHub，請先執行 gh auth login' : reason, { cause: err });
  }
}

async function json(url, init) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) {
    throw new Error(`HTTP ${r.status}`);
  }
  return r.json();
}

async function gallery(base) {
  const data = await json(`${base}/_apis/public/gallery/extensionquery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json;api-version=3.0-preview.1' },
    body: JSON.stringify({ filters: [{ criteria: [{ filterType: 7, value: ID }] }], flags: 914 }),
  });
  return data.results[0].extensions[0].versions[0].version;
}

const CHECKS = {
  'GitHub 發布流程': async () => {
    const [run] = gh(['run', 'list', '--workflow', 'release.yml', '--branch', `v${version}`, '--limit', '1', '--json', 'status,conclusion,url']);
    if (!run) {
      return { note: `還沒有 v${version} 的發布流程，確認標籤已經推上去` };
    }
    if (run.status !== 'completed') {
      return { note: `執行中 ${run.url}` };
    }
    return run.conclusion === 'success' ? { ok: true } : { failed: true, note: `失敗 ${run.url}` };
  },
  'GitHub Release': async () => {
    const release = gh(['release', 'view', `v${version}`, '--json', 'assets,isDraft']);
    return { ok: !release.isDraft && release.assets.length > 0, note: `${release.assets.length} 個檔案` };
  },
  'Open VSX': async () => {
    const found = (await json(`https://open-vsx.org/api/${OPEN_VSX_PATH}`)).version;
    return { ok: found === version, note: found };
  },
  'VS Code 商店': async () => {
    const found = await gallery('https://marketplace.visualstudio.com');
    return { ok: found === version, note: found };
  },
  'Cursor 商店': async () => {
    const seen = [];
    for (let i = 0; i < CONFIRMATIONS; i++) {
      seen.push(await gallery(CURSOR));
    }
    return { ok: seen.every((v) => v === version), note: seen.join('、') };
  },
  'Cursor 安裝檔': async () => {
    const r = await fetch(`${CURSOR}/open-vsx-mirror/api/${OPEN_VSX_PATH}/${version}/file/${ID}-${version}.vsix`, { method: 'HEAD', signal: AbortSignal.timeout(20_000) });
    return { ok: r.ok, note: `HTTP ${r.status}` };
  },
};

const done = new Set();
const lastShown = new Map();
const deadline = Date.now() + waitMinutes * 60_000;
for (;;) {
  const results = await Promise.all(
    Object.entries(CHECKS)
      .filter(([name]) => !done.has(name))
      .map(async ([name, check]) => [name, await check().catch((err) => ({ note: `查不到（${String(err.message).split('\n')[0]}）` }))]),
  );
  for (const [name, r] of results) {
    if (r.ok) {
      done.add(name);
    }
    const line = `${r.ok ? '完成' : r.failed ? '失敗' : '等待'}  ${name}${r.note ? `：${r.note}` : ''}`;
    if (lastShown.get(name) !== line) {
      lastShown.set(name, line);
      console.log(line);
    }
  }
  if (results.some(([, r]) => r.failed)) {
    process.exit(2);
  }
  if (done.size === Object.keys(CHECKS).length) {
    console.log(`v${version} 全部完成。`);
    process.exit(0);
  }
  if (Date.now() >= deadline) {
    console.log(`v${version} 還沒完成：${Object.keys(CHECKS).filter((n) => !done.has(n)).join('、')}`);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, INTERVAL_MS));
}
