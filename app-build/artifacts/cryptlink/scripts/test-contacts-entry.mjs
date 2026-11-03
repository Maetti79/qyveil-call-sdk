import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const Redirect = () => null;
const RatchetScreen = () => null;
const load = (path, params = {}) => {
  const { code } = transformSync(read(path), {
    loader: 'tsx', format: 'cjs', jsx: 'automatic',
  });
  const module = { exports: {} };
  const require = name => {
    if (name === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }) };
    if (name === 'expo-router') return { Redirect, useLocalSearchParams: () => params };
    if (name === '@/components/RatchetScreen') return { RatchetScreen };
    throw new Error(`Unexpected route dependency: ${name}`);
  };
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return module.exports.default();
};

for (const params of [
  {},
  { packet: '{"domain":"qyveil-messages-mls","ciphertext":"test-only"}' },
  { old: '1' },
  { incoming: 'test', packet: ['first', 'second'] },
]) {
  const entry = load('app/ratchet.tsx', params);
  assert.equal(entry.type, Redirect);
  assert.equal(entry.props.href.pathname, '/(tabs)');
  assert.deepEqual(entry.props.href.params, params, 'Preserve link parameters for existing validation');
}
const home = load('app/(tabs)/index.tsx');
assert.equal(home.type, RatchetScreen);
assert.equal(home.props.home, true, 'Contacts must live inside the tab navigator');
assert.equal(home.props.production, true);
const layout = read('app/_layout.tsx');
assert.doesNotMatch(layout, /__DEV__\s*\?\s*['"]\/ratchet['"]/,
  'The development root must not push a duplicate standalone contacts screen');
assert.match(layout, /Platform\.OS === 'web' && !__DEV__/,
  'Keep the public website redirect limited to published web visitors');
console.log('PASS: contact entry uses the main tabs, preserves link parameters and public website routing');
