// Only fixed local control stages/reasons may reach the screen. Never display
// arbitrary native exception text (which can contain provider or user data).
const actions = new Set(['start','incoming','answer','authorize','connected','mute','end','preferences','pending']);
const reasons = new Set([
  'invalid-system-call','invalid-system-call-action','invalid-system-call-expiry',
  'system-call-busy','retired-system-call','ring-binding-failed',
  'system-call-requires-unlocked-foreground','pin-or-ring-authorization-required',
  'system-call-not-answerable','system-call-not-connected','call-not-authorized',
  'system-call-rejected','system-action-failed','callkit-transaction-rejected',
  'bridge-unavailable','invalid-response',
]);
export function systemAction(value: unknown): string {
  return typeof value === 'string' && actions.has(value) ? value : 'system';
}
function reason(error: unknown): string {
  const message = error && typeof error === 'object' && 'message' in error
    ? error.message : undefined;
  if (typeof message !== 'string') return 'unknown';
  if (reasons.has(message)) return message;
  return /^callkit-transaction-(?:[0-9]|[12][0-9]|3[01])$/.test(message) ? message : 'unknown';
}
export class SystemCallError extends Error {
  readonly diagnostic: string;
  constructor(action: unknown, error: unknown) {
    super('System call control failed');
    this.diagnostic = `${systemAction(action)} / ${reason(error)}`;
  }
}
export function systemDiagnostic(error: unknown, action: unknown): string {
  return error instanceof SystemCallError ? error.diagnostic : new SystemCallError(action,error).diagnostic;
}
