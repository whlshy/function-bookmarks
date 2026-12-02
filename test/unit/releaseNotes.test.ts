import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'scripts', 'release-notes.mjs');

function notes(version: string, changelog?: string) {
  const env = { ...process.env, CHANGELOG_FILE: changelog ?? '' };
  const r = spawnSync(process.execPath, [SCRIPT, version], { cwd: ROOT, encoding: 'utf8', env });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe('GitHub Release 說明（scripts/release-notes.mjs）', () => {
  it('只取出這一版的段落，不含前後版本', () => {
    const r = notes('0.12.0');
    assert.strictEqual(r.code, 0, r.err);
    assert.match(r.out, /^## 0\.12\.0 \(2026-11-28\)/);
    assert.match(r.out, /Scrollbar markers can move or be turned off/);
    assert.doesNotMatch(r.out, /## 0\.11\.0|## 0\.13\.0|Bookmark sets/);
  });

  it('版本號要完全相同：0.1 不會抓到 0.10.0、0.12.0 這類段落', () => {
    const r = notes('0.1');
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /沒有 0\.1 的段落/);
  });

  it('程式碼區塊裡的 ## 不會被當成下一版的標題', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-notes-'));
    try {
      const file = path.join(dir, 'CHANGELOG.md');
      fs.writeFileSync(
        file,
        [
          '# Changelog',
          '',
          '## 2.0.0 (2030-01-01) — x',
          '',
          '- a',
          '',
          '```md',
          '## not a heading',
          '```ts',
          '## still not a heading',
          '```',
          '',
          '- b',
          '',
          '## 1.0.0 (2029-01-01) — y',
          '',
          '- old',
        ].join('\n'),
      );
      const r = notes('2.0.0', file);
      assert.strictEqual(r.code, 0, r.err);
      assert.match(r.out, /## not a heading/);
      assert.match(r.out, /## still not a heading/);
      assert.match(r.out, /- b/);
      assert.doesNotMatch(r.out, /- old/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('package.json 目前的版本在 CHANGELOG 有段落（升版時要把 Unreleased 改成版本號）', () => {
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version as string;
    const r = notes(version);
    assert.strictEqual(r.code, 0, r.err);
  });

  it('中文版 CHANGELOG.zh-TW.md 與英文版的版本段落一一對應（含 Unreleased，順序也相同）', () => {
    const versions = (file: string) =>
      fs
        .readFileSync(path.join(ROOT, file), 'utf8')
        .split(/\r?\n/)
        .filter((l) => /^## /.test(l))
        .map((l) => l.slice(3).split(/[\s(]/)[0]);
    const en = versions('CHANGELOG.md');
    assert.ok(en.length > 20, `英文版只找到 ${en.length} 個版本`);
    assert.deepStrictEqual(versions('CHANGELOG.zh-TW.md'), en, '改了英文版 CHANGELOG 時，中文版也要同步');
  });
});
