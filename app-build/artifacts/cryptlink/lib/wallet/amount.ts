// Stellar classic amounts use signed 64-bit stroops: seven decimal places.
const SCALE = 10_000_000n;
const MAX = 9_223_372_036_854_775_807n;
export function stroops(value: unknown): bigint {
  if (typeof value !== 'string' || value.length > 28 ||
      !/^(0|[1-9][0-9]{0,11})(\.[0-9]{1,7})?$/.test(value)) throw Error('INVALID_AMOUNT');
  const [whole, fraction = ''] = value.split('.');
  const result = BigInt(whole) * SCALE + BigInt(fraction.padEnd(7, '0'));
  if (result > MAX) throw Error('INVALID_AMOUNT');
  return result;
}
export function decimal(value: bigint): string {
  if (value < 0n || value > MAX) throw Error('INVALID_AMOUNT');
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(7, '0').replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''}`;
}
export function nonnegative(value: bigint) { return value < 0n ? 0n : value; }
