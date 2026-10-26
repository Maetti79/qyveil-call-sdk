import { build } from 'esbuild';
const mocks = {
  'react-native': `export const View='View', Pressable='Pressable';`,
  '@expo/vector-icons': `export const Feather='Icon';`,
  '@/components/ui': `export const AppText='Text';`,
  '@/hooks/useColors': `export const useColors=()=>({border:'#333',secondary:'#222',card:'#111',primary:'#0f0'});`,
};
const result = await build({
  stdin: { resolveDir: new URL('..', import.meta.url).pathname, loader: 'tsx', contents: `
    import React from 'react';
    import {create,act} from 'react-test-renderer';
    import assert from 'node:assert/strict';
    import {LanguageDropdown} from './components/LanguageDropdown';
    globalThis.IS_REACT_ACT_ENVIRONMENT=true;
    let root; const changes=[];
    const props={value:'de',disabled:false,onChange:v=>changes.push(v)};
    await act(async()=>{root=create(<LanguageDropdown {...props}/>);});
    const trigger=()=>root.root.findByProps({testID:'language-dropdown'});
    assert.equal(trigger().props.accessibilityState.expanded,false);
    await act(async()=>trigger().props.onPress());
    assert.equal(root.root.findByProps({testID:'language-de'}).props.accessibilityState.checked,true);
    assert.match(JSON.stringify(root.toJSON()),/🇩🇪/);
    assert.match(JSON.stringify(root.toJSON()),/🇬🇧/);
    await act(async()=>root.root.findByProps({testID:'language-en'}).props.onPress());
    assert.deepEqual(changes,['en']);
    assert.equal(trigger().props.accessibilityState.expanded,false);
    await act(async()=>root.update(<LanguageDropdown {...props} value="en"/>));
    assert.equal(trigger().props.accessibilityLabel,'Language: English');
    await act(async()=>trigger().props.onPress());
    await act(async()=>root.root.findByProps({testID:'language-en'}).props.onPress());
    assert.deepEqual(changes,['en']); // Selected option closes without another save.
    await act(async()=>root.update(<LanguageDropdown {...props} disabled/>));
    assert.equal(trigger().props.disabled,true);
    await act(async()=>root.unmount());
    console.log('PASS: flags, expand/select/collapse, current selection, no duplicate save and disabled state.');
  ` },
  bundle: true, write: false, platform: 'node', format: 'esm',
  banner: { js: `import {createRequire} from 'node:module'; const require=createRequire(${JSON.stringify(import.meta.url)});` },
  plugins: [{ name: 'ui-mocks', setup(b) {
    b.onResolve({ filter: /.*/ }, a => mocks[a.path] ? { path: a.path, namespace: 'mock' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: mocks[a.path] }));
  }}],
});
await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
// React's scheduler can keep a MessagePort alive after all assertions finish.
process.exit(0);
