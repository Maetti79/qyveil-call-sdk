export type SecurityProfile = 'paranoid' | 'secure' | 'experimental';
export const PROFILE_RULES = {
  paranoid: { remote: false, captureException: false, media: false, calls: false, audioEncoding: false, messageQr: false },
  secure: { remote: false, captureException: false, media: true, calls: true, audioEncoding: true, messageQr: true },
  experimental: { remote: true, captureException: true, media: true, calls: true, audioEncoding: true, messageQr: true },
} as const;
export function isSecurityProfile(value: unknown): value is SecurityProfile {
  return value === 'paranoid' || value === 'secure' || value === 'experimental';
}

/** A public preference, not key storage. Publish a new profile only after its safeguards succeed. */
export function createSecurityProfilePolicy(storage: { load(): Promise<string | null>; save(value: SecurityProfile): Promise<void> }) {
  let value = { profile: 'secure' as SecurityProfile, ready: false, busy: false, error: false };
  let loading: Promise<SecurityProfile> | null = null;
  let target: SecurityProfile | null = null;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<typeof value>) => {
    value = { ...value, ...patch };
    listeners.forEach(listener => listener());
  };
  const policy = {
    snapshot: () => value,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    rules: () => PROFILE_RULES[value.ready && !value.busy ? value.profile : 'paranoid'],
    configurationRules: () => PROFILE_RULES[target ?? (value.ready ? value.profile : 'paranoid')],
    load(): Promise<SecurityProfile> {
      if (value.ready) return Promise.resolve(value.profile);
      if (loading) return loading;
      loading = storage.load().then(raw => {
        if (raw !== null && !isSecurityProfile(raw)) throw Error('Invalid security profile');
        const profile = raw ?? 'secure';
        publish({ profile, ready: true, error: false });
        return profile;
      }).catch(error => {
        loading = null; publish({ error: true }); throw error;
      });
      return loading;
    },
    async select(profile: SecurityProfile, prepare: () => Promise<void>) {
      if (!isSecurityProfile(profile)) throw Error('Invalid security profile');
      await policy.load();
      if (value.busy) throw Error('Profile change in progress');
      target = profile;
      publish({ busy: true, error: false });
      try {
        await prepare();
        await storage.save(profile);
        target = null; publish({ profile, busy: false });
      } catch (error) {
        target = null; publish({ busy: false, error: true });
        throw error;
      }
    },
  };
  return policy;
}
