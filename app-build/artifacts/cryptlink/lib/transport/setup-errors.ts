/** Public classifications only. Never surface raw server/provider error text. */
export class PushSetupError extends Error {
  constructor(readonly reason: 'local-not-ready' | 'peer-not-ready' | 'unavailable') {
    super(reason);
    this.name = 'PushSetupError';
  }
}
