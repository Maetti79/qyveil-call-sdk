/** Bounded by the eight-contact limit. A slow server must not delay other routes. */
export async function pollRoutes<T>(routes: T[], poll: (route: T) => Promise<void>): Promise<void> {
  await Promise.all(routes.map(async route => {
    try { await poll(route); } catch { /* independent route; retry next poll */ }
  }));
}
