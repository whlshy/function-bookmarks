import { childOf, field, named } from './nodes.mjs';

function csharpMember(node) {
  const start = node.children.find((child) => child.type === (node.type === 'destructor_declaration' ? '~' : 'operator'));
  if (!start || !/destructor|operator/.test(node.type)) {
    const at = field(node, 'name');
    return { name: at.text, at };
  }
  const parameters = childOf(node, 'parameter_list');
  return { name: node.text.slice(start.startIndex - node.startIndex, parameters.startIndex - node.startIndex).trim(), at: start };
}

export const csharp = {
  id: 'csharp',
  label: 'C#',
  projects: [['JamesNK/Newtonsoft.Json', '13.0.3'], ['dotnet/efcore', 'v8.0.0'], ['AutoMapper/AutoMapper', 'v13.0.1']],
  misread: /"""/,
  extensions: ['.cs'],
  grammarsFor: () => ['c_sharp'],
  types: [
    'namespace_declaration',
    'file_scoped_namespace_declaration',
    'class_declaration',
    'struct_declaration',
    'interface_declaration',
    'enum_declaration',
    'record_declaration',
    'record_struct_declaration',
    'method_declaration',
    'constructor_declaration',
    'destructor_declaration',
    'operator_declaration',
    'conversion_operator_declaration',
    'local_function_statement',
  ],
  describe(node) {
    if (node.type === 'file_scoped_namespace_declaration') {
      const at = field(node, 'name');
      return { name: at.text, at, end: at, group: 'namespace' };
    }
    if (!/method|structor|operator|function/.test(node.type)) {
      return named(node, node.type === 'namespace_declaration' ? 'namespace' : 'class');
    }
    const hasBody = field(node, 'body') ?? childOf(node, 'block', 'arrow_expression_clause');
    return hasBody ? { ...csharpMember(node), group: 'method', onlyIn: 'class', optional: node.type === 'local_function_statement' } : undefined;
  },
};
