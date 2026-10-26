/** Use the first letter of each of the first two whitespace-separated words. */
export function contactInitials(name: string): string {
  return name.trim().split(/\s+/u).slice(0, 2)
    .map(word => (Array.from(word)[0] ?? '').toUpperCase()).join('');
}
