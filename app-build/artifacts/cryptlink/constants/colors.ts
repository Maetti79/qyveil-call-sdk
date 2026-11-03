/** Semantic color tokens: two themes (Navy default, Sand). Colors only. */

export type ThemeName = 'navy' | 'sand';
export const DEFAULT_THEME: ThemeName = 'navy';

// Navy: deep blue surfaces, teal own direction, blue incoming. Flat, tonal.
const navy = {
  text: '#EEF2F7', tint: '#7FD3C9',
  background: '#0B1F3B', foreground: '#EEF2F7',
  card: '#112846', cardForeground: '#EEF2F7',
  primary: '#7FD3C9', primaryForeground: '#06231F',
  secondary: '#15304F', secondaryForeground: '#EEF2F7',
  muted: '#15304F', mutedForeground: '#A9B8CC', inputCounter: '#A9B8CC',
  accent: '#7FD3C9', accentForeground: '#06231F',
  destructive: '#FFB3A9', destructiveForeground: '#421E1C', dangerSurface: '#3A2530',
  messageOutgoing: '#2F716E',
  sendSurface: '#0F2C3A', sendBorder: '#2F716E',
  receive: '#8DB8F0', receiveForeground: '#0A1E38',
  receiveSurface: '#132A4D', receiveSecondary: '#1B3760', receiveBorder: '#3D6699', receiveMuted: '#B4CCEA',
  qrBackground: '#FFFFFF', qrForeground: '#0B1819',
  border: '#2A4B70', input: '#2A4B70',
  // Line icons (light silver) and flat two-tone Q-shield logo.
  icon: '#D8E3ED', logoEdge: '#A9B8CC', logoSurface: '#15304F',
};

// Sand: parchment surfaces, dark brown text, olive own direction, blue incoming.
const sand: typeof navy = {
  text: '#2E2416', tint: '#4D5E4C',
  background: '#F9F5EA', foreground: '#2E2416',
  card: '#F2EBD9', cardForeground: '#2E2416',
  primary: '#4D5E4C', primaryForeground: '#F9F5EA',
  secondary: '#E8DFC9', secondaryForeground: '#2E2416',
  muted: '#E8DFC9', mutedForeground: '#5E5240', inputCounter: '#5E5240',
  accent: '#4D5E4C', accentForeground: '#F9F5EA',
  destructive: '#A3291F', destructiveForeground: '#FFF6F2', dangerSurface: '#F5DDD5',
  messageOutgoing: '#D3DCCB',
  sendSurface: '#E9EDDF', sendBorder: '#6B7F6A',
  receive: '#3F5A7A', receiveForeground: '#F9F5EA',
  receiveSurface: '#E3E9EF', receiveSecondary: '#D6DFE9', receiveBorder: '#5E7896', receiveMuted: '#3F5A7A',
  qrBackground: '#FFFFFF', qrForeground: '#0B1819',
  border: '#D4C6A8', input: '#C2B28F',
  // Line icons (warm dark brown) and flat two-tone Q-shield logo.
  icon: '#72532F', logoEdge: '#A88A5E', logoSurface: '#F2EBD9',
};

const colors = {
  // `light` stays as legacy alias of the default (Navy) palette.
  light: navy,
  themes: { navy, sand } as Record<ThemeName, typeof navy>,
  radius: 8,
};

/** Spacing / size / radius scale. See docs/QYVEIL-STYLE-GUIDE.md. */
export const tokens = {
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 22, xxl: 32 },
  radius: { sm: 10, md: 14, lg: 18, pill: 999 },
  touch: { min: 44, button: 56, round: 68 },
  icon: { sm: 18, md: 22, lg: 26 },
} as const;

export default colors;
