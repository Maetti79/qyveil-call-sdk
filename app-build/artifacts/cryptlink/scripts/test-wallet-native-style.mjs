// Source regression checks for the protected native wallet styling pass.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const ios = 'modules/qyveil-ratchet-probe/ios/';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const style = read(ios + 'WalletStyle.swift');
const pod = read(ios + 'QyveilRatchetProbe.podspec');
assert.match(pod, /source_files\s*=\s*'\*\.swift'/, 'podspec glob must include WalletStyle.swift');

for (const hex of ['0x0B1F3B', '0xF9F5EA', '0x7FD3C9', '0x4D5E4C', '0xEEF2F7', '0x2E2416', '0xFFB3A9', '0xA3291F', '0x15304F', '0xE8DFC9'])
  assert.ok(style.includes(hex), `existing token ${hex}`);
assert.ok(style.includes('.byCharWrapping'), 'identifiers wrap by character');
assert.ok(!/byTruncating|lineBreakMode = \.byTruncat/.test(style), 'no truncation in helper');
assert.ok(style.includes('UIImage(named: WalletStyle.isSand ? "QyveilLogoSand" : "QyveilLogoNavy"'), 'native supplied logo per theme');
assert.ok(style.includes('final class WalletShieldLogo: UIImageView') && style.includes('.scaleAspectFit'), 'logo image view');
assert.ok(!/Georgia|draw\(_ rect/.test(style), 'no vector re-creation');
assert.ok(style.includes('equalToConstant: 32') && style.includes('logo.accessibilityLabel = "Qyveil"'), 'header geometry and a11y kept');
assert.ok(style.includes('let logo = WalletShieldLogo()') && !style.includes('WalletEyeLogo'), 'native header uses Q-shield');
assert.ok(style.includes('adjustsFontForContentSizeCategory = true'), 'Dynamic Type');

for (const f of ['WalletOnboardingController', 'WalletPaymentController', 'WalletChatOfferController']) {
  const src = read(ios + f + '.swift');
  assert.ok(src.includes('WalletStyle.header('), `${f} header`);
  assert.ok(!/UIColor\(|\.white\b|\.black\b|systemRed/.test(src), `${f} uses only WalletStyle colours`);
  assert.ok(src.includes('surface.install()'), `${f} keeps secure surface install`);
}
const pay = read(ios + 'WalletPaymentController.swift');
assert.ok(pay.includes('identifier(text("An: ", "To: "), request.destination)'), 'full destination on approval');
const offer = read(ios + 'WalletChatOfferController.swift');
assert.ok(offer.includes('WalletStyle.field(text("Von: ", "From: "), offer.source)'), 'full offer source');
const onboarding = read(ios + 'WalletOnboardingController.swift');
assert.ok(onboarding.includes('WalletStyle.text("\\(index + 1). \\(words[index])", .identifier)'), 'seed words complete');

const nearby = read('components/NearbyTransfer.tsx');
for (const w of ['Gerätenamen bestätigen keine Identität', 'Device names do not verify identity. Direct verification-QR scanning is required.',
  'Device names do not verify identity. Only encrypted Qyveil packets are transferred.'])
  assert.ok(nearby.includes(w), 'identity warning retained: ' + w);
console.log('wallet native style: ok');
