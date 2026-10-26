/** One failed server must not starve other contacts in the same poll. */
export async function pollRoutes<T>(routes: T[], poll: (route: T) => Promise<void>): Promise<void> {
  for (const route of routes) {
    try { await poll(route); } catch { /* independent route; retry next poll */ }
  }
}
