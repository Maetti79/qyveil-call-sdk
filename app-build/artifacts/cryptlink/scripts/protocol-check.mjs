import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encode, decode, publicKeyFor, qrFor, parseQR, sealMessage, openMessage, messageLink, parseMessageLink, sealVault, openVault, MAX_LINK_CHARS, MAX_TEXT_CHARS, characterLength } from '../lib/protocol.ts';

const random = size => new Uint8Array(randomBytes(size));
const aliceSecret = random(32), bobSecret = random(32), id = encode(random(16));
const alice = { id, name: 'Peer', publicKey: publicKeyFor(aliceSecret), peerPublicKey: publicKeyFor(bobSecret), createdAt: Date.now() };
const bob = { ...alice, publicKey: alice.peerPublicKey, peerPublicKey: alice.publicKey };
const lengths = [];
for (const content of ['Hallo. Antwort möglich.', 'A'.repeat(MAX_TEXT_CHARS), '🔒'.repeat(MAX_TEXT_CHARS), '\0'.repeat(MAX_TEXT_CHARS)]) {
  const sealed = sealMessage(alice, aliceSecret, content, random(24), random(16), Date.now());
  for (const mode of ['custom', 'https']) {
    const link = messageLink(sealed.packet, mode, 'app.example.org');
    assert.ok(link.length <= MAX_LINK_CHARS);
    assert.equal(openMessage(parseMessageLink(link, 'app.example.org'), bob, bobSecret).text, content);
    lengths.push({ mode, textCharacters: characterLength(content), textBytes: new TextEncoder().encode(content).length, linkCharacters: link.length });
  }
}
const { packet } = sealMessage(alice, aliceSecret, 'Authentifizierte Nachricht', random(24), random(16), Date.now());
const response = sealMessage(bob, bobSecret, 'Antwort von B an A', random(24), random(16), Date.now());
assert.equal(openMessage(response.packet, alice, aliceSecret).text, 'Antwort von B an A');
const altered = decode(packet.cipher); altered[0] ^= 1;
assert.throws(() => openMessage({ ...packet, cipher: encode(altered) }, bob, bobSecret));
assert.throws(() => openMessage({ ...packet, nonce: encode(random(24)) }, bob, bobSecret));
assert.throws(() => openMessage({ ...packet, connection: encode(random(16)) }, bob, bobSecret));
assert.throws(() => openMessage(packet, bob, random(32)));
assert.throws(() => openMessage(packet, { ...bob, peerPublicKey: publicKeyFor(random(32)) }, bobSecret));
assert.throws(() => parseMessageLink('https://wrong.example/m#x', 'app.example.org'));
assert.throws(() => parseMessageLink('cryptlink://message?data=x&data=y', ''));
assert.throws(() => parseMessageLink('cryptlink://message?data=' + 'A'.repeat(MAX_LINK_CHARS), ''));
assert.throws(() => parseMessageLink('not a link', ''));
assert.throws(() => parseMessageLink('cryptlink://message?data=' + encode(new TextEncoder().encode(JSON.stringify({ ...packet, v: 2 }))), ''));
assert.equal(characterLength('🔒'), 1);
assert.throws(() => sealMessage(alice, aliceSecret, 'A'.repeat(MAX_TEXT_CHARS + 1), random(24), random(16), Date.now()));
assert.throws(() => sealMessage(alice, aliceSecret, '🔒'.repeat(MAX_TEXT_CHARS + 1), random(24), random(16), Date.now()));
assert.equal(parseQR(qrFor(alice)).publicKey, alice.publicKey);
assert.equal(qrFor(alice).includes(encode(aliceSecret)), false);
assert.throws(() => parseQR('cryptlink://connect?data=invalid'));
assert.throws(() => parseQR('cryptlink://connect?data=' + encode(new TextEncoder().encode(JSON.stringify({ v: 2, connection: id, publicKey: alice.publicKey })))));
assert.throws(() => parseQR('cryptlink://connect?data=' + encode(new TextEncoder().encode(JSON.stringify({ v: 1, connection: id, publicKey: encode(new Uint8Array(32)) })))));
const master = random(32);
const local = sealVault({ privateKeys: { [id]: encode(aliceSecret) }, text: 'Lokale Historie' }, master, random(24));
assert.equal(local.includes('Lokale Historie'), false);
assert.deepEqual(openVault(local, master), { privateKeys: { [id]: encode(aliceSecret) }, text: 'Lokale Historie' });
assert.throws(() => openVault(local, random(32)));
console.log('Protocol checks passed: two-way key agreement, authenticated roundtrip, wrong keys, modified ciphertext/nonce/connection, malformed/oversized links, public-only QR, encrypted local vault.');
console.log(JSON.stringify(lengths));