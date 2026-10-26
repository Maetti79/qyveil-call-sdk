/** Multiple mounted routes share one foreground worker. Releases are idempotent. */
export function sharedLifetime(start: () => void, stop: () => void): () => () => void {
  let users = 0;
  return () => {
    if (!users) start();
    users++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--users === 0) stop();
    };
  };
}
