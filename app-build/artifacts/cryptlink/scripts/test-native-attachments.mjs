import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Execute unchanged Swift reader method bodies against narrow UI
// fixtures. This is NOT a UIKit compile, signed build, simulator or device test.
const ios = new URL('../modules/cryptlink-guard/ios/', import.meta.url);
const files = await readFile(new URL('QyveilFileActions.swift', ios), 'utf8');
const reader = await readFile(new URL('CryptLinkPrivacyView.swift', ios), 'utf8');
const zoom = await readFile(new URL('QyveilImageZoom.swift', ios), 'utf8');
const privacy = await readFile(new URL('CryptLinkPrivacyModule.swift', ios), 'utf8');
function method(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `Missing Swift method: ${signature}`);
  const open = source.indexOf('{', start);
  let depth = 1, end = open + 1;
  for (; end < source.length && depth; end++) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
  }
  assert.equal(depth, 0);
  return source.slice(start, end);
}

// Source tripwires for integration that host fixtures cannot exercise.
const conceal = method(reader, 'func conceal()');
assert.match(conceal, /imageZoom\?\.revoke\(\); imageZoom = nil/);
assert.match(conceal, /picture\.image = nil/);
assert.match(conceal, /resetBytes[\s\S]*fileBytes = nil; fileName = nil/);
assert.match(conceal, /timer\?\.invalidate\(\); timer = nil; deadline = nil/);
assert.match(reader, /forMode: \.common/);
assert.match(zoom, /scroll\.minimumZoomScale = 1; scroll\.maximumZoomScale = 6/);
assert.match(zoom, /func viewForZooming[^\n]*\{ picture \}/);
assert.match(method(zoom, 'func revoke()'), /picture\.image = nil[\s\S]*isHidden = true[\s\S]*dismiss\(animated: false\)/);
for (const event of ['willResignActiveNotification', 'willDeactivateNotification', 'capturedDidChangeNotification']) {
  assert.ok(privacy.includes(event), event);
}
const share = method(files, 'static func share(');
assert.match(share, /guard PrivacySession\.safe, validName\(name\), data\.count <= 1048576/);
assert.match(share, /FileProtectionType\.complete/);
assert.match(share, /isExcludedFromBackup = true/);
assert.match(share, /completionWithItemsHandler[\s\S]*removeItem\(at: directory\)/);
assert.match(share, /asyncAfter[\s\S]*removeItem\(at: directory\)/);
assert.match(files, /forOpeningContentTypes: \[\.data\], asCopy: false/);
assert.match(files, /defer \{ if scoped \{ url\.stopAccessingSecurityScopedResource\(\) \} \}/);
assert.match(files, /if !PrivacySession.safe \{ self.finish\(nil, "FILE_PICKER_INTERRUPTED"\); return \}/);
assert.match(method(files, 'func documentPickerWasCancelled('), /Self\.current = nil; finish\(nil, nil\)/);
const boundedRead = method(files, 'static func boundedRead(');
assert.match(boundedRead, /isRegularFile == true[\s\S]*size <= 1048576/);
assert.match(boundedRead, /data\.count \+ count <= 1048576/);
assert.match(boundedRead, /defer \{ stream\.close\(\) \}/);
assert.match(method(files, 'static func validName('), /!name\.isEmpty && name\.count <= 64 && !name\.hasPrefix\("\."\)/);
for (const action of ['zoomImage', 'exportFile']) {
  assert.match(privacy, new RegExp(`AsyncFunction\\("${action}"\\)[\\s\\S]*?privacyID == id[\\s\\S]*?\\?\\? false\\s*\\}.runOnQueue\\(\\.main\\)`));
}
console.log('PASS: native attachment source tripwires (not UIKit execution).');

const source = `
typealias TimeInterval = Double
struct Data {
  let bytes: [UInt8]
  init(_ bytes: [UInt8]) { self.bytes = bytes }
}
func expect(_ ok: Bool, _ label: String) {
  if !ok { fatalError(label) }
}
enum GuardClock { static var now: TimeInterval = 100 }
enum PrivacySession {
  static var safe = true
  static var owner: Reader?
}
enum Activation { case foregroundActive, background }
final class Scene { var activationState = Activation.foregroundActive }
final class Window { var windowScene: Scene? = Scene() }
final class Picture { var image: Int? = 1 }
final class Presenter {
  var isBeingDismissed = false, isBeingPresented = false
  var presentations = 0
  func present(_ zoom: QyveilImageZoom, animated: Bool) {
    presentations += 1; zoom.presentingViewController = self
  }
}
final class QyveilImageZoom {
  var onQualified: (() -> Bool)?
  var presentingViewController: Presenter?
  init(image: Int, closeLabel: String) {}
}
enum QyveilFileActions {
  static var host: Presenter? = Presenter()
  static var shares = 0
  static func presenter() -> Presenter? { host }
  static func share(name: String, data: Data) throws -> Bool { shares += 1; return true }
}
final class Reader {
  var restrictedMedia = false
  func checkImageExposure() {}
  func qualifyMedia() -> Bool { true }
  var deadline: TimeInterval? = 115
  var parallel = false
  var window: Window? = Window()
  var fileBytes: Data? = Data([1, 2, 3])
  var fileName: String? = "sample.pdf"
  var picture = Picture()
  var imageZoom: QyveilImageZoom?
  var revocations = 0
  // Only revocation side effects are fixtures; the entry-point guards below
  // are extracted unchanged from the production reader.
  func revoke() {
    revocations += 1; deadline = nil; fileBytes = nil; fileName = nil
    picture.image = nil; imageZoom = nil
  }
  ${method(reader, 'private func checkDeadline()')}
  ${method(reader, 'func exportFile()')}
  ${method(reader, 'func zoomImage(')}
}
func fresh() -> Reader {
  PrivacySession.safe = true; GuardClock.now = 100
  QyveilFileActions.host = Presenter()
  let view = Reader(); PrivacySession.owner = view
  return view
}
var view = fresh()
expect(try view.exportFile(), "visible export")
let until = view.deadline
expect(view.zoomImage(closeLabel: "Close"), "visible zoom")
expect(view.deadline == until, "zoom must not restart original deadline")
expect(!view.zoomImage(closeLabel: "Close"), "no duplicate overlay")
GuardClock.now = 115
expect(!(try view.exportFile()), "reject export at exact original deadline")
expect(!view.zoomImage(closeLabel: "Close"), "reject zoom at original deadline")
expect(view.revocations == 1, "deadline revokes")
for reason in ["unsafe", "detached", "inactive", "no-scene", "wrong-owner", "concealed", "no-bytes", "no-name"] {
  view = fresh()
  switch reason {
  case "unsafe": PrivacySession.safe = false
  case "detached": view.window = nil
  case "inactive": view.window?.windowScene?.activationState = .background
  case "no-scene": view.window?.windowScene = nil
  case "wrong-owner": PrivacySession.owner = Reader()
  case "concealed": view.revoke()
  case "no-bytes": view.fileBytes = nil
  default: view.fileName = nil
  }
  let shares = QyveilFileActions.shares
  expect(!(try view.exportFile()), "reject stale export: " + reason)
  expect(QyveilFileActions.shares == shares, "rejected export has no side effect")
  if reason != "no-bytes" && reason != "no-name" {
    expect(!view.zoomImage(closeLabel: "Close"), "reject stale zoom: " + reason)
  }
}
for reason in ["no-image", "no-presenter", "dismissing", "presenting"] {
  view = fresh()
  switch reason {
  case "no-image": view.picture.image = nil
  case "no-presenter": QyveilFileActions.host = nil
  case "dismissing": QyveilFileActions.host?.isBeingDismissed = true
  default: QyveilFileActions.host?.isBeingPresented = true
  }
  expect(!view.zoomImage(closeLabel: "Close"), "reject unavailable zoom: " + reason)
}
view = fresh(); view.parallel = true; view.deadline = .infinity; PrivacySession.owner = nil
expect(try view.exportFile(), "parallel automatic export")
expect(view.zoomImage(closeLabel: "Close"), "parallel automatic zoom")
PrivacySession.safe = false
expect(!(try view.exportFile()), "parallel privacy still enforced")
expect(!view.zoomImage(closeLabel: "Close"), "parallel zoom still revoked")
print("PASS: extracted production Swift reader export/zoom guards; UI/lifecycle side effects are fixtures, NOT device evidence.")
`;
const dir = await mkdtemp(join(tmpdir(), 'qyveil-native-attachments-'));
try {
  const input = join(dir, 'main.swift');
  await writeFile(input, source);
  const swift = process.env.SWIFTC_BIN ?? 'swiftc';
  // Interpret real Swift without depending on a host executable linker.
  const run = spawnSync(swift, ['-frontend', '-interpret', input], { encoding: 'utf8', timeout: 120000 });
  if (run.error) throw new Error(`Host Swift compiler unavailable: ${run.error.message}. Set SWIFTC_BIN.`);
  assert.equal(run.status, 0, run.stderr);
  console.log(run.stdout.trim());
} finally {
  await rm(dir, { recursive: true, force: true });
}
