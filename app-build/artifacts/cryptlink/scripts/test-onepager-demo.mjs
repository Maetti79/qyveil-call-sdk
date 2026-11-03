// Execute the actual inline demo controller with deterministic timers and DOM
// boundaries. Screenshots verify layout separately; this is not a crypto test.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const html = await readFile(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');
assert.match(html,/--pri:#7FD3C9/,'sender keeps app Navy teal');
assert.match(html,/--rx:#8DB8F0;--rxsurface:#132A4D/,'receiver matches app Navy blue palette');
assert.match(html,/\.dm-p\[data-role="r"\]\{[^}]*--dm-accent:var\(--rx\)/,'receiver role selects blue accents');
assert.match(html,/id="dmPB" data-role="r"/,'initial recipient is blue before JavaScript');
assert.equal([...html.matchAll(/<rect class="flow-receive"/g)].length,6,'desktop and mobile receiving flow boxes use blue');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
new vm.Script(script);
const prefix = script.slice(0, script.indexOf("var lang='de'"));
const demo = script.slice(script.indexOf("(function(){var dm=document.getElementById('dm')"));
assert.ok(demo.startsWith('(function(){var dm='), 'actual demo controller located');

function harness(reduced = false) {
  let now = 0, serial = 0, observer;
  const timers = new Map(), events = new Map(), windowEvents = new Map();
  const mediaEvents = new Map();
  const nodes = new Map();
  class Element {
    constructor() { this.textContent = ''; this.className = ''; this.attrs = {}; this.events = new Map(); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k]; }
    addEventListener(k, fn) { this.events.set(k, fn); }
    click() { this.events.get('click')?.(); }
  }
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) nodes.set(id, new Element());
  const pips = Array.from({ length: 4 }, () => new Element());
  const document = {
    hidden: false, getElementById: id => {
      assert.ok(nodes.has(id), `real DOM contains ${id}`); return nodes.get(id);
    },
    querySelectorAll: query => {
      assert.equal(query, '.dm-pips i'); return pips;
    },
    addEventListener: (name, fn) => events.set(name, fn),
  };
  const media = { matches: reduced, addEventListener: (name, fn) => mediaEvents.set(name, fn) };
  const add = (fn, delay, interval) => {
    const id = ++serial; timers.set(id, { fn, time: now + delay, delay, interval }); return id;
  };
  class IntersectionObserver {
    constructor(fn) { observer = fn; }
    observe(el) { assert.equal(el, nodes.get('dm')); }
  }
  const window = {
    matchMedia: () => media, IntersectionObserver,
    addEventListener: (name, fn) => windowEvents.set(name, fn),
  };
  const location = { hash: '#dm' };
  vm.runInNewContext(prefix + `
    var lang='en',pathPage='',views={trust:'v-trust',privacy:'v-privacy',terms:'v-terms',support:'v-support',imprint:'v-imprint'};
    window.setDemoLanguage=function(value){lang=value;window.qvDemoSync();};
  ` + demo, {
    document, window, location, IntersectionObserver,
    setTimeout: (fn, delay) => add(fn, delay, false),
    clearTimeout: id => timers.delete(id),
    setInterval: (fn, delay) => add(fn, delay, true),
    clearInterval: id => timers.delete(id),
  });
  const el = id => nodes.get(id);
  return {
    el, timers, media, window,
    visible(value) { observer([{ isIntersecting: value }]); },
    hidden(value) { document.hidden = value; events.get('visibilitychange')(); },
    route(hash) { location.hash = hash; windowEvents.get('hashchange')(); },
    reduced(value) { media.matches = value; mediaEvents.get('change')(); },
    advance(ms) {
      const end = now + ms;
      for (let n = 0; n < 10000; n++) {
        const due = [...timers].filter(([, t]) => t.time <= end).sort((a, b) => a[1].time - b[1].time)[0];
        if (!due) { now = end; return; }
        const [id, task] = due; now = task.time;
        if (task.interval) task.time += task.delay; else timers.delete(id);
        task.fn();
      }
      throw new Error('Unbounded timer loop');
    },
  };
}
const h = harness();
assert.equal(h.el('dmMsgA').textContent, 'Meet me at 4pm at Central Park', 'render before observer fires');
assert.equal(h.el('dmRoleB').textContent, 'Phone B · Recipient');
assert.equal(h.timers.size, 0, 'offscreen starts without timers');
h.visible(true);
assert.equal(h.timers.size, 1);
h.advance(2270);
assert.equal(h.el('dm').getAttribute('data-stage'), '1');
assert.equal(h.timers.size, 2, 'scramble interval must survive scheduling the next stage');
assert.notEqual(h.el('dmHexA').textContent, h.el('dmHexC').textContent, 'visible transient scramble');
h.advance(840);
assert.equal(h.el('dmHexA').textContent, h.el('dmHexC').textContent);
h.advance(4790); // 7900 ms: decryption animation complete.
assert.equal(h.el('dm').getAttribute('data-stage'), '3');
assert.equal(h.el('dmMsgA').textContent, h.el('dmMsgB').textContent);
const samples = new Set(), directions = new Set(), ciphertexts = new Set();
for (let cycle = 0; cycle < 8; cycle++) {
  assert.equal(h.el('dm').getAttribute('data-stage'), '3');
  assert.equal(h.el('dmMsgA').textContent, h.el('dmMsgB').textContent);
  const cipher = h.el('dmHexC').textContent;
  assert.equal(cipher, h.el('dmHexA').textContent);
  assert.equal(cipher, h.el('dmHexB').textContent);
  assert.match(cipher, /^[a-f0-9 ]+$/, 'carrier holds illustrative hex, not plaintext');
  samples.add(h.el('dmMsgA').textContent);
  ciphertexts.add(cipher);
  directions.add(h.el('dm').getAttribute('data-dir'));
  const reversed=h.el('dm').getAttribute('data-dir')==='ba';
  assert.equal(h.el('dmPA').getAttribute('data-role'),reversed?'r':'s','phone A color follows its current role');
  assert.equal(h.el('dmPB').getAttribute('data-role'),reversed?'s':'r','phone B color follows its current role');
  h.advance(10400);
}
assert.equal(samples.size, 5);
assert.equal(ciphertexts.size, 5);
assert.equal(directions.size, 2);
h.el('dmPlay').click();
assert.equal(h.timers.size, 0);
assert.equal(h.el('dmPlay').getAttribute('aria-pressed'), 'true');
const stage = h.el('dm').getAttribute('data-stage');
h.advance(60000);
assert.equal(h.el('dm').getAttribute('data-stage'), stage);
h.el('dmPlay').click();
assert.equal(h.timers.size, 1);
h.el('dmRe').click();
assert.equal(h.el('dm').getAttribute('data-dir'), 'ab');
assert.equal(h.el('dm').getAttribute('data-stage'), '0');
assert.equal(h.el('dmMsgA').textContent, 'Meet me at 4pm at Central Park');
h.hidden(true); assert.equal(h.timers.size, 0);
h.hidden(false); assert.equal(h.timers.size, 1);
h.visible(false); assert.equal(h.timers.size, 0);
h.visible(true); assert.equal(h.timers.size, 1);
h.route('#trust'); assert.equal(h.timers.size, 0);
h.el('dmRe').click(); assert.equal(h.timers.size, 0, 'Replay cannot run behind legal pages');
h.route('#dm'); assert.equal(h.timers.size, 1);
h.reduced(true);
assert.equal(h.timers.size, 0);
assert.equal(h.el('dm').getAttribute('data-stage'), 'all');
assert.equal(h.el('dmMsgA').textContent, h.el('dmMsgB').textContent);
assert.equal(h.el('dmPlay').hidden, true);
h.window.setDemoLanguage('de');
assert.equal(h.el('dmRoleA').textContent, 'Telefon A · Sender');
h.reduced(false);
assert.equal(h.el('dmPlay').hidden, false);
assert.equal(h.timers.size, 1);
const staticDemo = harness(true);
staticDemo.visible(true);
assert.equal(staticDemo.timers.size, 0, 'reduced motion on first load must never start timers');
assert.equal(staticDemo.el('dm').getAttribute('data-stage'), 'all');
assert.equal(staticDemo.el('dmMsgA').textContent, staticDemo.el('dmMsgB').textContent);
assert.match(staticDemo.el('dmSt').textContent, /identical plaintext/);
console.log('PASS: actual demo loops through five messages in both directions, consistent illustrative ciphertext, reveal effects, Pause/Replay, DE/EN, visibility/legal guards and reduced-motion first load.');
