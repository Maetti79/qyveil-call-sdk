/** Fixed public diagnostics only; never display raw network/provider errors. */
export const CALL_SETUP_ERRORS = {
  local: 'Push/P2P is not ready on this iPhone. Open Settings and check Push registration.',
  peer: 'The other phone is not ready for Push/P2P. Open Qyveil on both phones and try again.',
  backend: 'The server does not support call setup. Publish the updated backend.',
  permission: 'Call setup was not authorized. Check the connection and Push settings on both phones.',
  registration: 'The recipient is busy or its call registration is not ready. Open Qyveil and check call settings on that iPhone.',
  provider: 'The server could not send the call notification through Apple. Text Push may still work.',
  limit: 'Too many call attempts. Wait a moment and try again.',
  unavailable: 'The call setup server could not be reached or returned an invalid response.',
} as const;
export class CallSetupError extends Error {
  constructor(readonly reason: keyof typeof CALL_SETUP_ERRORS) {
    super(CALL_SETUP_ERRORS[reason]); this.name = 'CallSetupError';
  }
}
export function callSetupHTTPError(status?: number): CallSetupError {
  return new CallSetupError(status === 404 ? 'backend'
    : status === 401 || status === 403 ? 'permission'
    : status === 409 ? 'registration'
    : status === 503 ? 'provider'
    : status === 429 ? 'limit' : 'unavailable');
}
export function callSetupMessage(error: unknown): string {
  return error instanceof CallSetupError ? error.message : CALL_SETUP_ERRORS.unavailable;
}
