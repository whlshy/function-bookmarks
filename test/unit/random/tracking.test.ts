import * as assert from 'assert';
import * as fc from 'fast-check';
import { applyChanges, LineChange, makeAnchor } from '../../../src/bookmarks/model';
import { diffLines, hashLine, hashLines, relocateBookmarks, relocateOnBranch, updateLineHashes } from '../../../src/bookmarks/relocate';
import { check, TIMEOUT_MS } from './check';
import { applySplices, freshSplicesArb, isUnique, linesArb, Splice, splicesArb } from './text';

const hashes = (lines: readonly string[]) => lines.map(hashLine);
const at = (lines: string[], line: number) => ({ id: String(line), line, anchor: makeAnchor(lines, line) });

describe('隨機測試：書籤行號', function () {
  this.timeout(TIMEOUT_MS);

  it('套用差異區塊後一定等於新內容', () => {
    check(fc.tuple(linesArb(), splicesArb), ([old, splices]) => {
      const a = hashes(old);
      const b = hashes(applySplices(old, splices).lines);
      const rebuilt: number[] = [];
      let pos = 0;
      for (const h of diffLines(a, b)) {
        rebuilt.push(...a.slice(pos, h.oldStart), ...b.slice(h.newStart, h.newEnd));
        pos = h.oldEnd;
      }
      rebuilt.push(...a.slice(pos));
      assert.deepStrictEqual(rebuilt, b);
    });
  });

  it('任意插入與刪除：內容獨一無二、沒被改到的行，書籤一定跟到新位置', () => {
    check(fc.tuple(linesArb(), freshSplicesArb), ([old, splices]) => {
      const { lines, origin } = applySplices(old, splices);
      if (!lines.length) {
        return;
      }
      const kept = origin.flatMap((o, i) => (o !== undefined && isUnique(old, old[o]) && isUnique(lines, old[o]) ? [{ from: o, to: i }] : []));
      const got = relocateBookmarks(kept.map((k) => at(old, k.from)), hashes(old), lines);
      assert.deepStrictEqual(got, kept.map((k) => ({ id: String(k.from), line: k.to })));
    });
  });

  it('任何改法：沒標成需確認的書籤，行號都在檔案範圍內', () => {
    check(fc.tuple(linesArb(), splicesArb, fc.boolean()), ([old, splices, withSnapshot]) => {
      const { lines } = applySplices(old, splices);
      const text = lines.length ? lines : [''];
      for (const r of relocateBookmarks(old.map((_, i) => at(old, i)), withSnapshot ? hashes(old) : undefined, text)) {
        assert.ok(r.line >= 0 && r.line < text.length, `第 ${r.id} 行換算成 ${r.line}，檔案只有 ${text.length} 行`);
      }
    });
  });

  it('只刪除內容：被刪掉的行標成需確認，不會擠到另一個內容相同的行', () => {
    check(fc.tuple(linesArb(), splicesArb), ([old, splices]) => {
      const { lines } = applySplices(old, splices.map((s) => ({ ...s, insert: [] })));
      const found = relocateBookmarks(old.map((_, i) => at(old, i)), hashes(old), lines).filter((r) => !r.status);
      assert.strictEqual(new Set(found.map((r) => r.line)).size, found.length, '兩個書籤換算到同一行');
      assert.ok(found.length <= lines.length);
      for (const r of found) {
        assert.strictEqual(lines[r.line].trim(), old[Number(r.id)].trim());
      }
    });
  });

  it('整個檔案換成別的內容：右括號、pass 這類到處都有的行標成需確認，不會隨便找一個', () => {
    const common = fc.constantFrom('}', 'pass', 'end', 'break;', 'return;');
    const around = (word: string, texts: readonly string[]) => texts.flatMap((text, i) => [`${word}_${i}_a();`, `${word}_${i}_b();`, text, `${word}_${i}_c();`, `${word}_${i}_d();`]);
    check(fc.tuple(fc.array(common, { minLength: 1, maxLength: 6 }), fc.array(common, { minLength: 1, maxLength: 6 })), ([before, after]) => {
      const old = around('old', before.map((text) => `  ${text}`));
      const got = relocateBookmarks(before.map((_, i) => at(old, i * 5 + 2)), hashes(old), around('new', after));
      assert.deepStrictEqual(got.map((r) => r.status), before.map(() => 'lost'));
    });
  });

  it('合併衝突：衝突範圍內的書籤標成需確認，範圍外的跟到新位置', () => {
    const uniqueLines = fc.uniqueArray(fc.nat(999), { minLength: 3, maxLength: 20 }).map((ids) => ids.map((n) => `  stmt_${n}(a, b);`));
    check(fc.tuple(uniqueLines, fc.nat(19), fc.nat(5), fc.nat(4)), ([old, start, span, theirs]) => {
      const from = Math.min(start, old.length - 1);
      const to = Math.min(from + span, old.length - 1);
      const conflict = ['<<<<<<< HEAD', ...old.slice(from, to + 1), '=======', ...Array.from({ length: theirs }, (_, i) => `  theirs_${i}();`), '>>>>>>> feature'];
      const lines = [...old.slice(0, from), ...conflict, ...old.slice(to + 1)];
      const got = relocateBookmarks(old.map((_, i) => at(old, i)), hashes(old), lines);
      got.forEach((r, i) => {
        const inside = i >= from && i <= to;
        assert.strictEqual(r.status, inside ? 'lost' : undefined, `原本第 ${i} 行`);
        if (!inside) {
          assert.strictEqual(r.line, i < from ? i : i + conflict.length - (to - from + 1));
        }
      });
    });
  });

  it('內容沒變：所有書籤留在原行', () => {
    check(linesArb(), (lines) => {
      const got = relocateBookmarks(lines.map((_, i) => at(lines, i)), hashes(lines), lines);
      assert.deepStrictEqual(got, lines.map((_, i) => ({ id: String(i), line: i })));
    });
  });

  it('整段重新縮排：就算內容完全重複，書籤也留在原行', () => {
    const blockArb = fc.uniqueArray(fc.nat(99), { minLength: 1, maxLength: 12 }).map((ids) => ids.map((n) => `  call_${n}();`));
    check(fc.tuple(blockArb, fc.integer({ min: 1, max: 8 })), ([block, times]) => {
      const old = ['function f() {', ...Array.from({ length: times }, () => block).flat(), '}'];
      const lines = old.map((l) => (l.startsWith('  ') ? `\t${l.trimStart()}` : l));
      const got = relocateBookmarks(old.map((_, i) => at(old, i)), hashes(old), lines);
      assert.deepStrictEqual(got, old.map((_, i) => ({ id: String(i), line: i })));
    });
  });

  it('書籤已經是新行號（由命令列新增或隨 git pull 帶來）：不再移動，也不標成需確認', () => {
    check(fc.tuple(linesArb(), freshSplicesArb), ([old, splices]) => {
      const { lines } = applySplices(old, splices);
      const bookmarks = lines.flatMap((text, i) => {
        const b = at(lines, i);
        const context = [...b.anchor.before, ...b.anchor.after].filter(Boolean);
        return text.trim() && isUnique(lines, text) && context.length >= 2 ? [b] : [];
      });
      const got = relocateOnBranch({ bookmarks, oldHashes: hashes(old), newLines: lines, switched: false });
      assert.deepStrictEqual(got, bookmarks.map((b) => ({ id: b.id, line: b.line })));
    });
  });

  it('逐行更新雜湊與整份重算相同', () => {
    check(fc.tuple(linesArb(), fc.nat(39), fc.nat(5), fc.array(fc.stringMatching(/^[ a-z]{0,4}$/), { minLength: 1, maxLength: 4 })), ([old, start, span, insert]) => {
      const startLine = Math.min(start, old.length - 1);
      const endLine = Math.min(startLine + span, old.length - 1);
      const next = [...old.slice(0, startLine), ...insert, ...old.slice(endLine + 1)];
      const got = updateLineHashes(hashes(old), [{ startLine, endLine, text: insert.join('\n') }], next.length, (i) => next[i]);
      assert.deepStrictEqual(got, hashLines(next.join('\n')));
    });
  });

  it('在編輯器裡整行插入或刪除：沒被刪到的書籤跟著原本的內容走', () => {
    check(fc.tuple(linesArb(), splicesArb.map((s) => s[0])), ([old, raw]) => {
      const pos = Math.min(raw.at, old.length - 1);
      const insertOnly = raw.insert.length > 0;
      const splice: Splice = insertOnly
        ? { at: pos, remove: 0, insert: raw.insert }
        : { at: pos, remove: Math.min(raw.remove, old.length - 1 - pos), insert: [] };
      const change: LineChange = {
        startLine: splice.at,
        startChar: 0,
        endLine: splice.at + splice.remove,
        endChar: 0,
        text: splice.insert.map((l) => `${l}\n`).join(''),
      };
      const { origin } = applySplices(old, [splice]);
      for (let line = 0; line < old.length; line++) {
        const got = applyChanges({ line }, [change], 'remove');
        const want = origin.indexOf(line);
        assert.strictEqual(got?.line, want === -1 ? undefined : want, `原本第 ${line} 行`);
      }
    });
  });
});
