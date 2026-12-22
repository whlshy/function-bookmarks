import * as fs from 'fs';
import { createRequire } from 'module';
import * as path from 'path';
import { fileURLToPath } from 'url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(ROOT, 'out', 'tools', 'settings.cjs');
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src', 'core', 'settings.ts')], bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'error' });
const { DEFAULT_PROJECT_INCLUDE } = createRequire(import.meta.url)(outfile);

const manifest = path.join(ROOT, 'package.json');
const before = fs.readFileSync(manifest, 'utf8');
const setting = /("functionBookmarks\.project\.include": \{\s*"type": "string",\s*"default": )"[^"]*"/;
if (!setting.test(before)) {
  console.error('在 package.json 找不到 functionBookmarks.project.include 的預設值，格式可能改過了，請更新 scripts/sync-include.mjs。');
  process.exit(1);
}
const after = before.replace(setting, (_, head) => head + JSON.stringify(DEFAULT_PROJECT_INCLUDE));
if (after === before) {
  console.log('副檔名清單已經是最新的。');
} else {
  fs.writeFileSync(manifest, after);
  console.log('已更新 package.json 的副檔名清單。');
}
