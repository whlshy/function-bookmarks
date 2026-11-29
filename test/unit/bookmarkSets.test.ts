import * as assert from 'assert';
import {
  addBookmark,
  emptyStore,
  findMark,
  inBookmarkSet,
  joinNewToSet,
  MarkKey,
  setFavorite,
  setTags,
  unfavoriteFiles,
  withTag,
} from '../../src/storage/marks';
import { LineBookmark } from '../../src/bookmarks/model';
import { removeTypedWords, typedTags } from '../../src/bookmarks/tagInput';

const fnKey: MarkKey = { file: 'auth.py', path: 'login', kind: 'function' };
const fnKey2: MarkKey = { file: 'auth.py', path: 'logout', kind: 'function' };
const bm = (id: string, tags?: string[]): LineBookmark => ({ id, file: 'auth.py', line: 3, ...(tags ? { tags } : {}) });

describe('書籤組', () => {
  it('沒選組時全部顯示；選了組只看標籤裡有組名的', () => {
    assert.strictEqual(inBookmarkSet(undefined, undefined), true);
    assert.strictEqual(inBookmarkSet(['a'], undefined), true);
    assert.strictEqual(inBookmarkSet(undefined, 'login'), false);
    assert.strictEqual(inBookmarkSet(['todo', 'login'], 'login'), true);
    assert.strictEqual(inBookmarkSet(['logins'], 'login'), false, '組名要完全相同，不是部分比對');
  });

  it('withTag 加在最後、不重複', () => {
    assert.deepStrictEqual(withTag(undefined, 'a'), ['a']);
    assert.deepStrictEqual(withTag(['x'], 'a'), ['x', 'a']);
    assert.deepStrictEqual(withTag(['a', 'x'], 'a'), ['a', 'x']);
  });

  it('新建立的行號書籤與剛加入的函式書籤加上組名；原有的不動', () => {
    const before = setFavorite(addBookmark(emptyStore(), bm('old')), fnKey2, true);
    const after = setFavorite(addBookmark(before, bm('new', ['todo'])), fnKey, true);
    const joined = joinNewToSet(before, after, 'login');
    assert.deepStrictEqual(joined.bookmarks.find((b) => b.id === 'new')?.tags, ['todo', 'login']);
    assert.strictEqual(joined.bookmarks.find((b) => b.id === 'old')?.tags, undefined);
    assert.deepStrictEqual(findMark(joined, fnKey)?.tags, ['login']);
    assert.strictEqual(findMark(joined, fnKey2)?.tags, undefined);
  });

  it('沒選組、沒有變化、或已經有組名時原樣回傳', () => {
    const before = emptyStore();
    const after = addBookmark(before, bm('a'));
    assert.strictEqual(joinNewToSet(before, after, undefined), after);
    assert.strictEqual(joinNewToSet(before, before, 'login'), before);
    const tagged = addBookmark(before, bm('b', ['login']));
    assert.strictEqual(joinNewToSet(before, tagged, 'login'), tagged);
  });

  it('只是改標籤、取消函式書籤時不會被加回組名', () => {
    const before = setTags(setFavorite(emptyStore(), fnKey, true), fnKey, ['login']);
    const untagged = setTags(before, fnKey, []);
    assert.strictEqual(joinNewToSet(before, untagged, 'login'), untagged);
    const removed = setFavorite(before, fnKey, false);
    assert.strictEqual(joinNewToSet(before, removed, 'login'), removed);
  });

  it('清除時可以只清組裡的函式書籤', () => {
    let d = setTags(setFavorite(emptyStore(), fnKey, true), fnKey, ['login']);
    d = setFavorite(d, fnKey2, true);
    const cleared = unfavoriteFiles(d, undefined, (m) => inBookmarkSet(m.tags, 'login'));
    assert.strictEqual(findMark(cleared, fnKey)?.favorite, undefined);
    assert.strictEqual(findMark(cleared, fnKey2)?.favorite, true);
  });
});

describe('標籤選單的輸入', () => {
  it('既有標籤的一部分仍算新標籤；只差大小寫或 # 的用既有寫法', () => {
    assert.deepStrictEqual(typedTags('api', ['api-v2']), { fresh: ['api'], existing: [] });
    assert.deepStrictEqual(typedTags('#Auth', ['auth']), { fresh: [], existing: ['auth'] });
    assert.deepStrictEqual(typedTags('api urgent', ['api-v2']), { fresh: ['api', 'urgent'], existing: [] });
    assert.deepStrictEqual(typedTags('', ['a']), { fresh: [], existing: [] });
    assert.deepStrictEqual(typedTags('Foo foo', []), { fresh: ['Foo'], existing: [] }, '只差大小寫的新字算同一個');
  });

  it('勾選其中一個新標籤後，輸入框留下其他還沒處理的字', () => {
    assert.strictEqual(removeTypedWords('foo bar', ['foo']), 'bar');
    assert.strictEqual(removeTypedWords('#Foo, bar', ['foo']), 'bar');
    assert.strictEqual(removeTypedWords('foo', ['foo']), '');
  });
});
