type CaptureAPI = Pick<typeof import('expo-screen-capture'),
  'isAvailableAsync' | 'preventScreenCaptureAsync' | 'allowScreenCaptureAsync'>;
let nextLease = 0;

/** Same native prevention API as usePreventScreenCapture, with readiness/error handling. */
export function acquireCaptureProtection(load: () => Promise<CaptureAPI> = () => import('expo-screen-capture')) {
  const key = `qyveil-root-${++nextLease}`;
  let api: CaptureAPI | undefined;
  let acquired = false;
  let released: Promise<void> | undefined;
  const ready = (async () => {
    api = await load();
    if (!await api.isAvailableAsync()) throw new Error('Native screen-capture protection unavailable');
    await api.preventScreenCaptureAsync(key);
    acquired = true;
  })();
  return {
    ready,
    release() {
      // Never release ahead of an unfinished native acquisition. Unique keys
      // also keep Strict Mode/unmount/remount instances from releasing each other.
      return released ??= (async () => {
        try { await ready; } catch { return; }
        if (acquired) await api!.allowScreenCaptureAsync(key);
      })();
    },
  };
}
