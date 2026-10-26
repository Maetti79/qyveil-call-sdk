export function locationMessage(latitude: number, longitude: number, english: boolean): string {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('Invalid location');
  const coordinates = `${latitude.toFixed(6)},${longitude.toFixed(6)}`;
  // A plain link inside the existing encrypted message, not a new transport.
  return `${english ? 'Location' : 'Standort'}: ${coordinates}\nhttps://maps.apple.com/?ll=${coordinates}&q=${coordinates}`;
}

export function appendLocation(text: string, location: string): string {
  const result = text.trimEnd() ? `${text.trimEnd()}\n\n${location}` : location;
  if (result.length > 700) throw new Error('Message too long');
  return result;
}

/** Only our coordinate line is interpreted; arbitrary message URLs are not opened. */
export function locationMapUrl(text: string, provider: 'apple' | 'google'): string | null {
  const match = /(?:^|\n)(?:Standort|Location): (-?\d{1,3}(?:\.\d{1,8})?),(-?\d{1,3}(?:\.\d{1,8})?)(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  const latitude = Number(match[1]), longitude = Number(match[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const coordinates = `${latitude.toFixed(6)},${longitude.toFixed(6)}`;
  // ll centers the map; q also selects the coordinates as a marked location.
  return provider === 'apple' ? `https://maps.apple.com/?ll=${coordinates}&q=${coordinates}`
    : `https://www.google.com/maps/search/?api=1&query=${coordinates}`;
}
