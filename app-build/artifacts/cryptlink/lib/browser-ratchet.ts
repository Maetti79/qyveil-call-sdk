import { Platform } from 'react-native';

export const browserLabAvailable = __DEV__ && Platform.OS === 'web' && typeof Worker !== 'undefined';
let worker: Worker | null = null;
let failure: string | null = null;
let serial = 0;
const pending = new Map<number, { resolve: (value: string) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
let removePageHide: (() => void) | null = null;
const lostSession = 'Reload to reopen saved browser connections. No data was automatically reset.';

export function browserFailureReason() { return failure; }

function stop(reason: string, fatal = true) {
  failure = fatal ? reason : null;
  removePageHide?.(); removePageHide = null;
  worker?.terminate(); worker = null;
  for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error(reason)); }
  pending.clear();
}
function instance() {
  if (!browserLabAvailable) throw new Error('Browser WebAssembly lab unavailable');
  if (failure) throw new Error(failure);
  if (!worker) {
    // Expo sets this prefix when exporting web under a subpath; root is the
    // existing Qyveil artifact's normal preview path.
    const base = `${process.env.EXPO_BASE_URL || ''}/`.replace(/\/+/g, '/');
    const current = new Worker(new URL(`${base}ratchet-wasm/worker.js?protection-inspection=2`, window.location.origin), { type: 'module' });
    worker = current;
    current.onmessage = ({ data }) => {
      if (worker !== current) return;
      const item = pending.get(data.id);
      if (!item) return;
      pending.delete(data.id); clearTimeout(item.timer);
      if (data.error) item.reject(new Error(data.error));
      else item.resolve(data.result);
    };
    const fail = (reason: string) => { if (worker === current) stop(`${reason} ${lostSession}`); };
    current.onerror = () => fail('Browser ratchet failed.');
    current.onmessageerror = () => fail('Invalid worker response.');
    const pageHide = () => fail('Browser page closed.');
    window.addEventListener('pagehide', pageHide, { once: true });
    removePageHide = () => window.removeEventListener('pagehide', pageHide);
  }
  return worker;
}
export function browserRequest(request: Record<string, unknown>, production = false): Promise<string> {
  const payload = JSON.stringify(request);
  if (payload.length > 24576) return Promise.reject(new Error('Test request too large'));
  const target = instance();
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => {
      if (worker === target && pending.has(id)) stop(`Browser ratchet timed out. ${lostSession}`);
    }, 30000);
    pending.set(id, { resolve, reject, timer });
    try { target.postMessage({ id, request: payload, production }); }
    catch { if (worker === target) stop(`Browser request could not be sent. ${lostSession}`); }
  });
}
export async function eraseBrowserLab(production = false) {
  // Explicit erasure removes only the selected mode. Other saved modes survive.
  if (failure && !worker) failure = null;
  await browserRequest({ operation: 'Erase' }, production);
}