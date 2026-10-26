/** Display only: extensions describe filenames, never trust or execute a file type. */
export function attachmentSummary(name: string, bytes: number): string {
  const extension = name.split('.').length > 1 ? name.split('.').at(-1) ?? '' : '';
  const type = /^[a-z0-9]{1,10}$/i.test(extension) ? extension.toUpperCase() : '';
  const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;
  return [type, size].filter(Boolean).join(' · ');
}
