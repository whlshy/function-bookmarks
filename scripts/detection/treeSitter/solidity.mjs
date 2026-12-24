import { childOf, named } from './nodes.mjs';

const WITHOUT_NAME = ['constructor_definition', 'fallback_receive_definition'];
const CONTAINERS = ['contract_declaration', 'interface_declaration', 'library_declaration', 'struct_declaration', 'enum_declaration'];

export const solidity = {
  id: 'solidity',
  label: 'Solidity',
  projects: [
    ['OpenZeppelin/openzeppelin-contracts', 'v5.0.2'],
    ['foundry-rs/forge-std', 'v1.7.6'],
    ['Uniswap/v3-core', 'v1.0.0'],
    ['Vectorized/solady', 'v0.1.0'],
    ['compound-finance/compound-protocol', 'v2.8.1'],
    ['ethereum/solidity', 'v0.8.24'],
  ],
  extensions: ['.sol'],
  grammarsFor: () => ['solidity'],
  types: [...CONTAINERS, ...WITHOUT_NAME, 'function_definition', 'yul_function_definition', 'modifier_definition', 'event_definition', 'error_declaration'],
  describe(node) {
    if (WITHOUT_NAME.includes(node.type)) {
      const at = node.children.find((child) => /^(?:constructor|receive|fallback)$/.test(child.type));
      return at && { name: at.text, at, group: 'function' };
    }
    if (node.type === 'yul_function_definition') {
      const at = childOf(node, 'yul_identifier');
      return { name: at.text, at, group: 'function' };
    }
    return named(node, CONTAINERS.includes(node.type) ? 'class' : 'function');
  },
};
