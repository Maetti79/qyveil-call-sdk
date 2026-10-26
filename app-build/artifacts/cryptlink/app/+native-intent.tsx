// Expo Router calls this for both cold-start and warm native URL intents.
// Packet validation happens in the engine; older-version links only reach guidance screens.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const url = new URL(path, 'cryptlink://');
    if (url.protocol === 'cryptlink:' && url.hostname === 'message') {
      if (path.length > 32768 || url.searchParams.getAll('packet').length !== 1 ||
          [...url.searchParams.keys()].some(key => key !== 'packet') || url.hash ||
          url.username || url.password || url.port || (url.pathname && url.pathname !== '/')) return '/ratchet';
      return `/ratchet?packet=${encodeURIComponent(url.searchParams.get('packet')!)}`;
    }
    // Old lab links never connect anyone; show guidance to scan directly.
    if (url.protocol === 'cryptlink:' && url.hostname === 'ratchet-lab') return '/ratchet?old=1';
    if (url.protocol === 'cryptlink:' && url.hostname === 'ratchet') return '/import';
    if (url.protocol === 'https:' && ['/m', '/m/'].includes(url.pathname)) {
      // Older-version messages are never decrypted here; show guidance only.
      return '/message';
    }
    if (url.protocol === 'cryptlink:' && url.hostname === 'connect') {
      return '/ratchet?old=1';
    }
    return path;
  } catch { return '/import'; }
}