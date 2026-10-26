import appConfig from '../../app.json';

/** Deployment configuration, not a user-entered setup step. HTTPS only. */
export function defaultTransportOrigin(): string {
  const input = process.env.EXPO_PUBLIC_TRANSPORT_ORIGIN ?? appConfig.expo.extra.transportOrigin;
  if (typeof input !== 'string') throw new Error('Transport server not configured');
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || url.pathname !== '/') throw new Error('Invalid transport server configuration');
  return url.origin;
}
