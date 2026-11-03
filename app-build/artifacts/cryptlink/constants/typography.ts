import { Platform, type TextStyle } from 'react-native';

// The existing four AppText roles, shared with inputs and provider-free views.
const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';
const sans = Platform.OS === 'ios' ? 'System' : Platform.OS === 'android' ? 'sans-serif' : 'system-ui';
export const textStyles = {
  body: { fontFamily: sans, fontSize: 16, lineHeight: 23 },
  title: { fontFamily: mono, fontWeight: '700', fontSize: 28, lineHeight: 34, letterSpacing: -.6 },
  label: { fontFamily: mono, fontWeight: '600', fontSize: 16, lineHeight: 22 },
  small: { fontFamily: sans, fontSize: 13, lineHeight: 18 },
} as const satisfies Record<'body' | 'title' | 'label' | 'small', TextStyle>;
