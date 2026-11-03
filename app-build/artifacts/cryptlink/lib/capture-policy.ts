export const CAPTURE_PROTECTION_REQUIRED = 'SCREEN_CAPTURE_PROTECTION_REQUIRED';
export function captureProtectionRequired(error: unknown) {
  return error instanceof Error && (error.message.includes(CAPTURE_PROTECTION_REQUIRED)
    || ('code' in error && error.code === CAPTURE_PROTECTION_REQUIRED));
}
export function captureProtectionHint(english: boolean) {
  return english
    ? 'Enable “Prevent screen captures” in Settings to open one-time or password-protected messages.'
    : 'Aktiviere „Bildschirmaufnahmen verhindern“ in den Einstellungen, um Einmal- oder passwortgeschützte Nachrichten zu öffnen.';
}
export async function requireMessageCaptureProtection(
  allowed: boolean, inspect: () => Promise<{ one_time: boolean; password_protected: boolean; tap_required: boolean }>,
) {
  if (allowed) return;
  const policy = await inspect();
  if (policy.one_time !== false || policy.password_protected !== false || policy.tap_required !== false) {
    throw new Error(CAPTURE_PROTECTION_REQUIRED);
  }
}
export type CaptureSnapshot = {
  state: 'pending' | 'ready' | 'error'; enabled: boolean; busy: boolean; configurable: boolean;
};
type Lease = { ready: Promise<void>; release(): Promise<void> };
type Dependencies = {
  load(): Promise<{ enabled: boolean; configurable: boolean }>;
  save(enabled: boolean): Promise<void>;
  acquire(): Lease;
  conceal(): Promise<void>;
};

/** One shared policy, including pre-login startup. Never derives access from a packet's outer metadata. */
export function createCapturePolicy(deps: Dependencies) {
  let value: CaptureSnapshot = { state: 'pending', enabled: true, busy: false, configurable: false };
  let lease: Lease | undefined;
  let initialization: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const publish = (next: CaptureSnapshot) => { value = next; for (const fn of listeners) fn(); };
  return {
    snapshot: () => value,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    protectedReadsAllowed: () => value.state === 'ready' && value.enabled && !value.busy,
    initialize() {
      return initialization ??= (async () => {
        try {
          const pref = await deps.load();
          if (pref.enabled) { lease = deps.acquire(); await lease.ready; }
          publish({ state: 'ready', ...pref, busy: false });
        } catch { publish({ ...value, state: 'error', enabled: true, busy: false }); }
      })();
    },
    async setEnabled(enabled: boolean) {
      if (value.state !== 'ready' || value.busy || !value.configurable) throw new Error('Capture setting unavailable');
      if (enabled === value.enabled) return;
      publish({ ...value, busy: true });
      try {
        // Invalidate pending reads and native presentation tokens before relaxing protection.
        await deps.conceal();
        if (enabled) {
          const next = deps.acquire();
          lease = next;
          await next.ready; // Protection must be installed before native protected reads are allowed.
          await deps.save(true);
        } else {
          await deps.save(false); // Native protected reads are denied BEFORE Expo releases protection.
          await lease?.release();
          lease = undefined;
        }
        publish({ ...value, state: 'ready', enabled, busy: false });
      } catch (error) {
        // An uncertain native transition must never present a supposedly protected app.
        publish({ ...value, state: 'error', busy: false });
        throw error;
      }
    },
  };
}
