import * as assert from 'assert';
import { DetectedSymbol, SymbolKindName } from '../../src/detection/types';
import { LineBookmark } from '../../src/bookmarks/model';
import { SymbolMark } from '../../src/storage/marks';
import {
  BookmarksSignatureInput,
  computeBookmarksSignature,
  ResolvedFavoriteLike,
  sameResolvedFavoriteList,
  sameSymbolDisplayTree,
  SymbolNodeLike,
  symbolMarksDisplayChanged,
} from '../../src/views/treeDiff';

function makeSym(
  name: string,
  nameLine: number,
  opts: Partial<DetectedSymbol> = {},
): DetectedSymbol {
  return {
    name,
    kind: (opts.kind ?? 'function') as SymbolKindName,
    ruleId: opts.ruleId ?? 'py-def',
    startLine: opts.startLine ?? nameLine,
    endLine: opts.endLine ?? nameLine + 3,
    nameLine,
    nameStartCol: opts.nameStartCol ?? 4,
    nameEndCol: opts.nameEndCol ?? 4 + name.length,
    startOffset: opts.startOffset ?? nameLine * 20,
    endOffset: opts.endOffset ?? (nameLine + 3) * 20,
    target: opts.target,
    path: opts.path ?? name,
    children: opts.children ?? [],
  };
}

function makeNode(sym: DetectedSymbol, opts: Partial<SymbolNodeLike> = {}): SymbolNodeLike {
  return {
    id: opts.id ?? `current:file:///w/a.py::${sym.kind}:${sym.path}#0`,
    symbol: sym,
    override: opts.override,
    children: opts.children ?? [],
  };
}

describe('側邊欄比對與指紋（treeDiff）', () => {
  describe('sameSymbolDisplayTree', () => {
    it('僅變更函式本體行數（endLine）或字元位移（offset）時視為畫面相同', () => {
      const a = [makeNode(makeSym('alpha', 0, { endLine: 5, startOffset: 0, endOffset: 100 }))];
      const b = [makeNode(makeSym('alpha', 0, { endLine: 12, startOffset: 0, endOffset: 240 }))];
      assert.strictEqual(sameSymbolDisplayTree(a, b), true);
    });

    it('函式名稱、行號、欄位移、規則、target、override 或子節點有變時視為不同', () => {
      const base = () => [
        makeNode(makeSym('Cls', 0, { kind: 'class' }), {
          children: [makeNode(makeSym('run', 1, { kind: 'method', path: 'Cls.run' }))],
        }),
      ];
      assert.strictEqual(sameSymbolDisplayTree(base(), base()), true);

      const movedLine = base();
      movedLine[0].children[0].symbol.nameLine = 2;
      assert.strictEqual(sameSymbolDisplayTree(base(), movedLine), false);

      const movedCol = base();
      movedCol[0].symbol.nameStartCol = 6;
      assert.strictEqual(sameSymbolDisplayTree(base(), movedCol), false);

      const renamed = base();
      renamed[0].symbol.name = 'Cls2';
      assert.strictEqual(sameSymbolDisplayTree(base(), renamed), false);

      const extraChild = base();
      extraChild[0].children.push(makeNode(makeSym('stop', 5, { kind: 'method', path: 'Cls.stop' })));
      assert.strictEqual(sameSymbolDisplayTree(base(), extraChild), false);

      const withTargetA = [makeNode(makeSym('base.html', 0, { kind: 'reference', target: 'base.html' }))];
      const withTargetB = [makeNode(makeSym('base.html', 0, { kind: 'reference', target: 'other.html' }))];
      assert.strictEqual(sameSymbolDisplayTree(withTargetA, withTargetB), false);

      const ovA = [
        makeNode(makeSym('content', 0, { kind: 'block', ruleId: 'dj-block' }), {
          override: { uriKey: 'file:///w/base.html', label: 'base.html', nameLine: 3, nameStartCol: 0, nameEndCol: 7 },
        }),
      ];
      const ovB = [
        makeNode(makeSym('content', 0, { kind: 'block', ruleId: 'dj-block' }), {
          override: { uriKey: 'file:///w/base.html', label: 'base.html', nameLine: 4, nameStartCol: 0, nameEndCol: 7 },
        }),
      ];
      assert.strictEqual(sameSymbolDisplayTree(ovA, ovB), false);
    });
  });

  describe('sameResolvedFavoriteList', () => {
    const fav = (path: string, line: number | undefined, overrides: Partial<ResolvedFavoriteLike> = {}): ResolvedFavoriteLike => ({
      uriKey: overrides.uriKey ?? 'file:///w/a.py',
      status: overrides.status ?? 'ok',
      mark: { file: 'a.py', path, kind: 'function', favorite: true, line, ...(overrides.mark ?? {}) },
      symbol: overrides.symbol,
    });

    it('僅有 symbol 從 undefined 解析出相同行號，或 updateLine 寫回後改變順序，均視為相同', () => {
      const seeded = [fav('alpha', 4), fav('beta', 10)];
      const resolved = [
        fav('alpha', 4, { symbol: { nameLine: 4 } }),
        fav('beta', 10, { symbol: { nameLine: 10 } }),
      ];
      assert.strictEqual(sameResolvedFavoriteList(seeded, resolved), true);

      // updateLine 透過 upsert 把修改的項目移到陣列尾端，但有效行號與內容不變
      const afterLineMoved = [
        fav('alpha', 4, { symbol: { nameLine: 6 } }),
        fav('beta', 10, { symbol: { nameLine: 10 } }),
      ];
      const afterUpdateLineReordered = [
        fav('beta', 10, { symbol: { nameLine: 10 } }),
        fav('alpha', 6, { symbol: { nameLine: 6 } }),
      ];
      assert.strictEqual(sameResolvedFavoriteList(afterLineMoved, afterUpdateLineReordered), true);
    });

    it('狀態、有效行號、別名、備註、標籤、號碼或顏色有變時視為不同', () => {
      const a = [fav('alpha', 4, { symbol: { nameLine: 4 } })];
      assert.strictEqual(sameResolvedFavoriteList(a, [fav('alpha', 4, { symbol: { nameLine: 5 } })]), false);
      assert.strictEqual(sameResolvedFavoriteList(a, [fav('alpha', 4, { status: 'missing' })]), false);
      assert.strictEqual(
        sameResolvedFavoriteList(a, [fav('alpha', 4, { symbol: { nameLine: 4 }, mark: { file: 'a.py', path: 'alpha', kind: 'function', favorite: true, alias: '入口' } })]),
        false,
      );
      assert.strictEqual(
        sameResolvedFavoriteList(a, [fav('alpha', 4, { symbol: { nameLine: 4 }, mark: { file: 'a.py', path: 'alpha', kind: 'function', favorite: true, tags: ['core'] } })]),
        false,
      );
      assert.strictEqual(
        sameResolvedFavoriteList(a, [fav('alpha', 4, { symbol: { nameLine: 4 }, mark: { file: 'a.py', path: 'alpha', kind: 'function', favorite: true, number: 1 } })]),
        false,
      );
      assert.strictEqual(
        sameResolvedFavoriteList(a, [fav('alpha', 4, { symbol: { nameLine: 4 }, mark: { file: 'a.py', path: 'alpha', kind: 'function', favorite: true, color: 'red' } })]),
        false,
      );
    });
  });

  describe('symbolMarksDisplayChanged', () => {
    const m = (path: string, extra: Partial<SymbolMark> = {}): SymbolMark => ({
      file: 'a.py',
      path,
      kind: 'function',
      favorite: true,
      ...extra,
    });

    it('只有 line／number／color 變動或 upsert 重新排序時不影響「目前檔案／整個專案」顯示', () => {
      const before = [m('alpha', { line: 4 }), m('beta', { line: 10 })];
      const after = [m('beta', { line: 10, number: 1, color: 'blue' }), m('alpha', { line: 6 })];
      assert.strictEqual(symbolMarksDisplayChanged(before, after, undefined), false);
    });

    it('favorite、alias、note、addedAt 或所屬書籤組變動時回傳 true', () => {
      const before = [m('alpha', { tags: ['auth'] })];
      assert.strictEqual(symbolMarksDisplayChanged(before, [m('alpha', { alias: '登入', tags: ['auth'] })], undefined), true);
      assert.strictEqual(symbolMarksDisplayChanged(before, [m('alpha', { note: '重要', tags: ['auth'] })], undefined), true);
      // 沒選書籤組時，單純改標籤不影響目前檔案的 ★ 顯示
      assert.strictEqual(symbolMarksDisplayChanged(before, [m('alpha', { tags: ['api'] })], undefined), false);
      // 選了 auth 書籤組時，把標籤從 auth 改成 api 會讓目前檔案的 ★ 消失
      assert.strictEqual(symbolMarksDisplayChanged(before, [m('alpha', { tags: ['api'] })], 'auth'), true);
    });
  });

  describe('computeBookmarksSignature', () => {
    const lineBm = (extra: Partial<LineBookmark> = {}): LineBookmark => ({
      id: 'bm-1',
      file: 'a.py',
      line: 5,
      label: '重點',
      anchor: { text: 'x = 1', before: ['a = 0'], after: ['b = 2'], symbolPath: 'alpha', symbolOffset: 1 },
      ...extra,
    });

    const baseInput = (overrides: Partial<BookmarksSignatureInput> = {}): BookmarksSignatureInput => ({
      grouping: 'file',
      hideNotOnBranch: false,
      queryKey: '\0\0',
      activeSet: undefined,
      workspaceFolders: [{ uriKey: 'file:///w', name: 'w' }],
      shownCount: 1,
      tagColors: new Map(),
      fileSortOf: () => 'line',
      matchedItems: [{ kind: 'line', uriKey: 'file:///w/a.py', line: 5, bookmark: lineBm() }],
      ...overrides,
    });

    it('僅變更 anchor.before／anchor.after／symbolOffset 不影響指紋；變更行號、標籤、排序或 anchor.text 會改變指紋', () => {
      const s0 = computeBookmarksSignature(baseInput());
      const sAnchorContextOnly = computeBookmarksSignature(
        baseInput({
          matchedItems: [
            {
              kind: 'line',
              uriKey: 'file:///w/a.py',
              line: 5,
              bookmark: lineBm({
                anchor: { text: 'x = 1', before: ['changed'], after: ['changed2'], symbolPath: 'alpha', symbolOffset: 9 },
              }),
            },
          ],
        }),
      );
      assert.strictEqual(sAnchorContextOnly, s0);

      const sMoved = computeBookmarksSignature(
        baseInput({
          matchedItems: [{ kind: 'line', uriKey: 'file:///w/a.py', line: 6, bookmark: lineBm({ line: 6 }) }],
        }),
      );
      assert.notStrictEqual(sMoved, s0);

      const sAnchorText = computeBookmarksSignature(
        baseInput({
          matchedItems: [
            {
              kind: 'line',
              uriKey: 'file:///w/a.py',
              line: 5,
              bookmark: lineBm({ anchor: { text: 'x = 2', before: ['a = 0'], after: ['b = 2'], symbolPath: 'alpha' } }),
            },
          ],
        }),
      );
      assert.notStrictEqual(sAnchorText, s0);

      const sSort = computeBookmarksSignature(baseInput({ fileSortOf: () => 'title' }));
      assert.notStrictEqual(sSort, s0);

      const sTagColor = computeBookmarksSignature(baseInput({ tagColors: new Map([['todo', 'red']]) }));
      assert.notStrictEqual(sTagColor, s0);
    });
  });
});
