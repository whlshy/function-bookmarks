import { field, named } from './nodes.mjs';

export const ruby = {
  id: 'ruby',
  label: 'Ruby',
  projects: [['rails/rails', 'v7.1.0'], ['ruby/ruby', 'v3_3_0']],
  extensions: ['.rb', '.rake'],
  grammarsFor: () => ['ruby'],
  misread: /^[ \t]*def[ \t]+(?:!|[A-Z]\w*)=|^=begin\b(?:(?!\n=end)[^])*\n[ \t]+=end\b/m,
  types: ['class', 'module', 'method', 'singleton_method'],
  describe(node) {
    if (node.type !== 'singleton_method') {
      return named(node, node.type === 'method' ? 'method' : 'class');
    }
    const [keyword, from] = node.children;
    return { name: node.text.slice(from.startIndex - keyword.startIndex, field(node, 'name').endIndex - keyword.startIndex), at: from, group: 'method' };
  },
};
