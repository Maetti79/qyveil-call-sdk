/** Match voice-message local date/time filenames, without an audio duration. */
export function imageFilename(createdAt?: number): string {
  const time = typeof createdAt === 'number' && Number.isSafeInteger(createdAt)
    && createdAt > 0 && createdAt <= 4_102_444_800_000 ? createdAt : Date.now();
  const date = new Date(time);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}_${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}.jpg`;
}
