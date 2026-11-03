import assert from 'node:assert/strict';

// Real reader, protection inspection, password prompt and reading generation.
// Only the core, attachment decoder and native view APIs are fixture boundaries.
export async function checkReaderLifecycle({
  act,LabReader,BrowserLabReader,h,payload,intervals,mount,tap,menu,find,state,
  root,snapshot,hideRead,rerender,emit,unmount,
}) {
  const failures=[];
  const nativeLayout=async Component=>{
    if(Component===LabReader) await act(async()=>root().findByType('PrivacyView').props.onLayout());
  };
  const assertClosed=message=>{
    assert.equal(state().expanded,false,message);
    assert.equal(h.visible.at(-1),false,'parent actions lose visibility');
    assert.ok(!snapshot().includes('Private fixture plaintext'));
  };
  for(const Component of [LabReader,BrowserLabReader]) {
    const name=Component===LabReader?'native':'browser';
    h.payload=payload;
    await mount(Component,{seconds:0});
    if(Component===LabReader) assert.equal(h.automatic,0,'native automatic read waits for layout');
    await nativeLayout(Component);
    assert.equal(h.automatic,1,`${name}: 0 seconds automatically opens ordinary messages`);
    assert.equal(h.calls,0,'automatic display does not use the consuming explicit Read');
    assert.equal(state().expanded,true);
    assert.equal(intervals.size,0,'ordinary automatic display has no expiry timer');
    if(Component===LabReader) assert.equal(h.shows[0].seconds,0);
    h.mono=600000;
    await act(async()=>[...intervals.values()].forEach(fn=>fn()));
    assert.equal(state().expanded,true,'0 seconds is untimed, not immediate expiry');
    await tap();
    assertClosed('explicit hide closes an automatic message');
    await rerender();
    assert.equal(state().expanded,false,'unrelated render does not reopen a hidden message');
    await unmount();

    for(const seconds of [7,0]) {
      for(const protection of [
        {one_time:true,password_protected:false,tap_required:true},
        {one_time:false,password_protected:true,tap_required:true},
        {one_time:true,password_protected:true,tap_required:true},
      ]) {
        h.payload=JSON.stringify({...JSON.parse(payload),one_time:protection.one_time});
        await mount(Component,{seconds,protection});
        await nativeLayout(Component);
        assert.equal(h.calls,0);
        assert.equal(h.automatic,0,'protected messages never open automatically');
        assertClosed('protected message waits for an explicit tap');
        await tap();
        if(protection.password_protected) {
          assert.ok(find('password-prompt'),'real recipient password prompt opens');
          assertClosed('password prompt is not plaintext exposure');
          await act(async()=>find('read-password-cancel').props.onPress());
          assertClosed('cancel keeps protected message closed');
          await tap();
          await act(async()=>find('read-password-input').props.onChangeText('wrong-password'));
          await act(async()=>find('read-password-submit').props.onPress());
          assert.ok(find('password-prompt'),'incorrect password cannot open message');
          assertClosed('incorrect password never reveals');
          await act(async()=>find('read-password-input').props.onChangeText('fixture-password'));
          await act(async()=>find('read-password-submit').props.onPress());
        }
        assert.equal(state().expanded,true,'explicit authorized opening reveals');
        assert.equal(h.visible.at(-1),true);
        if(Component===LabReader) assert.equal(h.shows.at(-1).seconds,seconds||15,
          'protected messages retain a bounded display even in automatic mode');
        await menu();
        assert.equal(!!find('message-reader-copy'),!protection.one_time);
        assert.equal(!!find('fixture-delete'),!protection.one_time,
          'one-time cards cannot export, share or delete through ordinary actions');
        await unmount();
        assert.equal(intervals.size,0);
      }
    }

    // Exercise the actual generation/attempt invalidation, not a mocked
    // always-valid reading token. Lock uses the same hideRead as AppLockProvider.
    h.payload=payload;
    for(const reason of ['lock','focus','background','unmount']) {
      await mount(Component);
      h.delay=true;await tap();
      assert.equal(state().busy,true);
      await act(async()=>{
        if(reason==='lock') hideRead();
        if(reason==='background') {
          h.appState='background';document.hidden=true;
          for(const fn of h.listeners)fn('background');
        }
      });
      if(reason==='focus'){h.focused=false;await rerender();}
      if(reason==='unmount') await unmount();
      await act(async()=>h.resolve());
      assert.equal(h.shows.length,0,`${name}: ${reason} rejects in-flight native exposure`);
      if(reason!=='unmount') assertClosed(`${name}: ${reason} rejects stale read completion`);
      await unmount();
    }
    for(const reason of ['lock','focus','background','unmount']) {
      await mount(Component,{seconds:0,automaticDelay:true});
      await nativeLayout(Component);
      assert.equal(h.automatic,1,'delayed automatic read actually started');
      if(reason==='lock') await act(async()=>hideRead());
      if(reason==='focus'){h.focused=false;await rerender();}
      if(reason==='background') {
        h.appState='background';document.hidden=true;
        await emit('visibilitychange');
      }
      if(reason==='unmount') await unmount();
      await act(async()=>h.resolve());
      // Keep every later protection assertion reachable when an independent
      // production regression is found. The suite still exits nonzero below.
      try {
        assert.equal(h.shows.length,0,`${name}: ${reason} rejects stale automatic native exposure`);
        if(reason!=='unmount') assertClosed(`${name}: ${reason} rejects stale automatic completion`);
      } catch(error) { failures.push(error); }
      await unmount();
    }
    for(const reason of ['lock','focus','background']) {
      await mount(Component);await tap();
      assert.equal(state().expanded,true);
      if(reason==='lock') await act(async()=>hideRead());
      if(reason==='focus'){h.focused=false;await rerender();}
      if(reason==='background') {
        document.hidden=true;await emit('visibilitychange');
        // Native UIKit reports revocation separately; this fixture is not
        // evidence that UIKit handles OS background events on an iPhone.
        if(Component===LabReader) await act(async()=>root().findByType('PrivacyView').props.onVisibility({nativeEvent:{visible:false}}));
      }
      assertClosed(`${name}: visible plaintext revoked on ${reason}`);
      await unmount();
    }

    // One-time audio remains encrypted/reopenable until exposure is acknowledged.
    h.payload=JSON.stringify({...JSON.parse(payload),text:'fixture voice',one_time:true,media_pending:true});
    const protection={one_time:true,password_protected:false,tap_required:true};
    await mount(Component,{protection});await tap();
    assert.equal(state().expanded,true);
    assert.equal(root().findAllByProps({testID:'message-reader-card'})[0].props.onPress,undefined,
      'native media touches must not bubble into the card hide handler');
    assert.equal(h.removals.length,0,'opening media is not consumption');
    assert.equal(h.operations.filter(op=>op.operation==='CompleteMedia').length,0);
    await tap();
    assertClosed('early media close hides without consuming');
    assert.equal(h.removals.length,0,'interrupted media retains encrypted sidecar');
    await tap();
    if(Component===LabReader) {
      assert.deepEqual(h.armed,['message-contact-encrypted-message-id','contact','encrypted-message-id']);
      const consumed=root().findByType('PrivacyView').props.onMediaConsumed;
      await act(async()=>consumed({nativeEvent:{connection:'other',receipt:'encrypted-message-id'}}));
      assert.equal(h.removals.length,0,'wrong native media binding cannot remove attachment');
      await act(async()=>consumed({nativeEvent:{connection:'contact',receipt:'encrypted-message-id'}}));
      await act(async()=>consumed({nativeEvent:{connection:'contact',receipt:'encrypted-message-id'}}));
      assert.equal(h.operations.filter(op=>op.operation==='CompleteMedia').length,0,
        'native core acknowledgement must not be repeated in JS');
    } else {
      const playback=root().findAll(n=>typeof n.type==='function'&&n.type.name==='BrowserVoicePlayback')[0];
      assert.ok(playback,'real browser playback component is mounted');
      await act(async()=>playback.props.onQualified());
      await act(async()=>playback.props.onQualified());
      assert.equal(h.operations.filter(op=>op.operation==='CompleteMedia').length,1,
        'browser qualified exposure acknowledges exactly once');
    }
    assert.deepEqual(h.removals,[['contact','a'.repeat(32)]],
      'only acknowledged exposure removes the encrypted sidecar, once');
    await unmount();
    assert.equal(h.visible.at(-1),false,'unmount revokes action visibility');
    assert.equal(intervals.size,0);
    assert.equal(h.listeners.size,0);
  }
  h.payload=payload;
  console.log('Executed real native/browser lifecycle assertions: untimed automatic display, explicit password/one-time opening, cancellation/wrong password, lock/focus/background/unmount stale-read rejection, and deferred once-only media cleanup. Native events/core/media decoding are fixtures, not iPhone evidence.');
  return failures;
}
