/**
 * Semantic design tokens for the mobile app.
 *
 * These tokens mirror the naming conventions used in web artifacts (index.css)
 * so that multi-artifact projects share a cohesive visual identity.
 *
 * Replace the placeholder values below with values that match the project's
 * brand. If a sibling web artifact exists, read its index.css and convert the
 * HSL values to hex so both artifacts use the same palette.
 *
 * To add dark mode, add a `dark` key with the same token names.
 * The useColors() hook will automatically pick it up.
 */

const colors = {
  light: {
    // Legacy aliases (kept for backward compatibility)
    text: '#F1F5EF',
    tint: '#5BFF45',

    // Core surfaces
    background: '#000000',
    foreground: '#F1F5EF',

    // Cards / elevated surfaces
    card: '#080D08',
    cardForeground: '#F1F5EF',

    // Primary action color (buttons, links, active states)
    primary: '#5BFF45',
    primaryForeground: '#001900',

    // Secondary / less-emphasis interactive surfaces
    secondary: '#101A10',
    secondaryForeground: '#F1F5EF',

    // Muted / subdued elements (dividers, timestamps, placeholders)
    muted: '#101A10',
    mutedForeground: '#94AB91',
    inputCounter: '#9A9A9A',

    // Accent highlights (badges, selected items, focus rings)
    accent: '#5BFF45',
    accentForeground: '#132526',

    // Destructive actions (delete, error states)
    destructive: '#FFB3A9',
    destructiveForeground: '#421E1C',
    dangerSurface: '#342323',
    messageOutgoing: '#244538',
    // Receive / Decrypt direction (blue)
    receive: '#6CB6FF',
    receiveForeground: '#04182C',
    receiveSurface: '#0B1626',
    receiveSecondary: '#12253D',
    receiveBorder: '#2B5384',
    receiveMuted: '#9DBFE6',
    qrBackground: '#FFFFFF',
    qrForeground: '#0B1819',

    // Borders and input outlines
    border: '#243B22',
    input: '#375A31',
  },

  // Border radius (in px). Sync from the sibling web artifact's --radius
  // CSS variable. This value applies to cards, buttons, inputs, and modals.
  radius: 8,
};

export default colors;
