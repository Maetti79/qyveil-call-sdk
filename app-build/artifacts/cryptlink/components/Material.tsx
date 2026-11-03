import React, { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Path } from 'react-native-svg';
import { useThemeName } from '@/hooks/useColors';
import type { ThemeName } from '@/constants/colors';

/**
 * Decorative paper/metal material. Strictly opt-in: only a Screen with `material` provides
 * the context; Card/Action outside such a Screen (chat, modals, native screens) stay flat.
 * Every layer is pointerEvents="none" and hidden from accessibility.
 */
const MaterialContext = React.createContext(false);
export function MaterialScope({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return <MaterialContext.Provider value={enabled}>{children}</MaterialContext.Provider>;
}
export function useMaterial() { return React.useContext(MaterialContext); }

const hidden = { pointerEvents: 'none' as const, accessible: false, importantForAccessibility: 'no-hide-descendants' as const, accessibilityElementsHidden: true };

type Kind = 'screen' | 'surface' | 'action';
const palette: Record<ThemeName, Record<Kind, readonly [string, string, string]>> = {
  navy: {
    screen: ['rgba(140,175,215,0.07)', 'rgba(140,175,215,0)', 'rgba(3,10,24,0.22)'],
    surface: ['rgba(200,220,240,0.075)', 'rgba(200,220,240,0)', 'rgba(3,10,24,0.16)'],
    action: ['rgba(255,255,255,0.14)', 'rgba(255,255,255,0)', 'rgba(0,0,0,0.08)'],
  },
  sand: {
    screen: ['rgba(255,252,240,0.55)', 'rgba(255,252,240,0)', 'rgba(150,115,60,0.09)'],
    surface: ['rgba(255,251,238,0.5)', 'rgba(255,251,238,0)', 'rgba(140,105,55,0.08)'],
    action: ['rgba(255,250,235,0.16)', 'rgba(255,250,235,0)', 'rgba(90,60,20,0.07)'],
  },
};

// Deterministic, sparse fleck/fiber positions in a 100x100 viewBox (no randomness per render).
const FLECKS = [[8, 12, .35], [23, 41, .25], [37, 7, .3], [52, 66, .35], [71, 23, .25], [86, 54, .3], [14, 83, .3], [62, 91, .25], [93, 9, .25], [44, 33, .2], [79, 77, .3], [29, 62, .2]] as const;
const FIBERS = ['M5 30 q6 -2 11 1', 'M60 15 q5 3 10 1', 'M30 88 q7 -3 12 0', 'M80 40 q4 4 9 3', 'M45 55 q6 1 9 -3'];

export function MaterialLayer({ kind, radius = 0, testID }: { kind: Kind; radius?: number; testID?: string }) {
  const theme = useThemeName();
  const [a, b, d] = palette[theme][kind];
  const navy = theme === 'navy';
  return <View testID={testID} {...hidden} style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
    <LinearGradient pointerEvents="none" colors={[a, b, d]} locations={[0, .45, 1]}
      start={navy ? { x: 0, y: 0 } : { x: .2, y: 0 }} end={navy ? { x: 1, y: 1 } : { x: .8, y: 1 }} style={StyleSheet.absoluteFill} />
    {navy && kind !== 'action' && <LinearGradient pointerEvents="none" colors={['rgba(190,215,240,0)', 'rgba(190,215,240,0.045)', 'rgba(190,215,240,0)']}
      locations={[.3, .5, .7]} start={{ x: 0, y: .2 }} end={{ x: 1, y: .8 }} style={StyleSheet.absoluteFill} />}
    {!navy && kind === 'screen' && <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
      {FLECKS.map(([x, y, r], i) => <Circle key={i} cx={x} cy={y} r={r} fill="#8A6A3C" opacity={.16} />)}
      {FIBERS.map((p, i) => <Path key={i} d={p} stroke="#A0804F" strokeWidth={.18} fill="none" opacity={.18} />)}
    </Svg>}
  </View>;
}
