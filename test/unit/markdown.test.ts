import * as assert from 'assert';
import MarkdownIt from 'markdown-it';
import { escapeMd } from '../../src/util/markdown';

describe('Markdown 跳脫（escapeMd）', () => {
  it('跳脫尖括號與 Markdown 特殊字元，不讓 List<T> 被當成 HTML 標籤去掉', () => {
    const escaped = escapeMd('List<T>');
    assert.strictEqual(escaped, 'List\\<T\\>');
    const md = new MarkdownIt({ html: true });
    assert.strictEqual(md.renderInline(`**${escaped}**`), '<strong>List&lt;T&gt;</strong>');
  });

  it('跳脫使用者名稱中的 $(star)，避免被 VS Code 渲染成圖示', () => {
    const escaped = escapeMd('$(star)');
    assert.strictEqual(escaped, '$\\(star\\)');
    assert.ok(!escaped.includes('$('));
    const md = new MarkdownIt({ html: true });
    assert.strictEqual(md.renderInline(`**${escaped}**`), '<strong>$(star)</strong>');
  });
});
