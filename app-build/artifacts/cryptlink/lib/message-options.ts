export interface MessageOptions { oneTime: boolean; password: string; sendAt?: number }
export const NO_OPTIONS: MessageOptions = { oneTime: false, password: '' };
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 20;
// Unicode scalar values, exact: never trim or normalise.
export const scalarCount = (value: string) => Array.from(value).length;
export const passwordValid = (value: string) => { const n = scalarCount(value); return n >= PASSWORD_MIN && n <= PASSWORD_MAX; };
export const optionsActive = (o: MessageOptions) => o.oneTime || o.password.length > 0 || o.sendAt !== undefined;
export function sendFields(o: MessageOptions): { one_time?: boolean; password?: string } {
  // Preserve the ordinary request shape for native builds without this feature.
  return { ...(o.oneTime ? { one_time: true } : {}), ...(o.password ? { password: o.password } : {}) };
}
export function optionsKey(o: MessageOptions) { return `${o.oneTime ? 1 : 0}:${o.password}${o.sendAt === undefined ? '' : `:at:${o.sendAt}`}`; }
