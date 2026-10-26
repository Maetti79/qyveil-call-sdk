// Offline inspection of an iOS WebRTC XCFramework ZIP. Not a security audit,
// Apple link test, media encryption test, or approval to enable calls.
import { spawnSync } from 'node:child_process';

if (process.argv.length !== 3) {
  console.error('Usage: node scripts/qualify-call-media.mjs /path/to/SDK.xcframework.zip');
  process.exit(1);
}
const result = spawnSync('python3', ['-c', `
import sys, zipfile, hashlib, json
filename = sys.argv[1]
with open(filename, 'rb') as source:
    digest = hashlib.file_digest(source, 'sha256').hexdigest()
with zipfile.ZipFile(filename) as archive:
    names = [n for n in archive.namelist()
             if '/ios-arm64/' in n and '/Headers/' in n and n.endswith('.h')]
    if not names or len(names) > 1000:
        raise ValueError('Expected bounded iOS arm64 public headers')
    headers = {}
    total = 0
    for name in names:
        size = archive.getinfo(name).file_size
        total += size
        if size > 1024 * 1024 or total > 8 * 1024 * 1024:
            raise ValueError('Header scan limit exceeded')
        headers[name.rsplit('/', 1)[-1]] = archive.read(name).decode('utf-8')
    cryptor = headers.get('RTCFrameCryptor.h', '')
    provider = headers.get('RTCFrameCryptorKeyProvider.h', '')
    sender = 'initWithFactory:' in cryptor and 'rtpSender:' in cryptor
    receiver = 'initWithFactory:' in cryptor and 'rtpReceiver:' in cryptor
    explicit_size = 'keySize:(int)' in ''.join(provider.split())
    discard = 'discardFrameWhenCryptorNotReady:' in provider
    api_candidate = sender and receiver and explicit_size and discard
    reason = ('native-api-candidate-needs-build-and-crypto-tests' if api_candidate
              else 'missing-public-frame-cryptor-api' if not (sender and receiver)
              else 'missing-explicit-frame-key-size-api' if not explicit_size
              else 'missing-explicit-not-ready-discard-api')
    print(json.dumps({
        'evidence': 'public-header-inspection-only',
        'sha256': digest,
        'iosArm64HeaderCount': len(names),
        'frameSenderAPI': sender,
        'frameReceiverAPI': receiver,
        'explicitKeySizeAPI': explicit_size,
        'discardWhenNotReadyAPI': discard,
        'nativeAPICandidate': api_candidate,
        'releaseReady': False,
        'reason': reason
    }, indent=2))
sys.exit(0 if api_candidate else 2)
`, process.argv[2]], { encoding: 'utf8', maxBuffer: 64 * 1024 });
if (result.error || result.signal || (result.status !== 0 && result.status !== 2)) {
  console.error('SDK inspection failed. No call capability has been established.');
  process.exit(1);
}
process.stdout.write(result.stdout);
process.exit(result.status);
