export interface ReadPayload { text: string; one_time?: boolean; password_required?: boolean; [k: string]: unknown }
/** Reads once; prompts only when the core answers password_required. Null means cancelled. */
export async function readWithPassword(read: (password?: string) => Promise<string>,
  ask: (retry: boolean) => Promise<string | null>, valid: () => boolean): Promise<ReadPayload | null> {
  let payload = JSON.parse(await read()) as ReadPayload;
  let retry = false;
  while (payload.password_required === true) {
    if (!valid()) return null;
    const password = await ask(retry);
    if (password === null || !valid()) return null;
    try { payload = JSON.parse(await read(password)) as ReadPayload; retry = false; }
    catch { if (!valid()) return null; retry = true; }
  }
  return payload;
}
