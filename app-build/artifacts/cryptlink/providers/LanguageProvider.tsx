import React, { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColors } from '@/hooks/useColors';
import { translate, type Language } from '@/lib/translations';
import { textStyles } from '@/constants/typography';

export const LANGUAGE_KEY = 'cryptlink.language.v1';
const Context = createContext({ language: 'de' as Language, t: (text: string) => text,
  setLanguage: async (_language: Language) => {} });
export const useLanguage = () => useContext(Context);
export function LanguageProvider({ children }: { children: ReactNode }) {
  const c = useColors();
  const [language, setValue] = useState<Language | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let mounted = true;
    void AsyncStorage.getItem(LANGUAGE_KEY).then(value => {
      if (mounted && (value === 'de' || value === 'en')) setValue(value);
    }).catch(() => { if (mounted) setError(true); }).finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, []);
  const setLanguage = async (value: Language) => {
    setBusy(true); setError(false);
    try { await AsyncStorage.setItem(LANGUAGE_KEY, value); setValue(value); }
    catch { setError(true); throw new Error('Sprache konnte nicht gespeichert werden / Could not save language'); }
    finally { setBusy(false); }
  };
  return <Context.Provider value={{ language: language ?? 'de', setLanguage, t: text => translate(text, language ?? 'de') }}>
    {language && !loading ? children : <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 24, backgroundColor: c.background }}>
      <Text style={[textStyles.label, { color: c.primary }]}>Qyveil</Text>
      <Text accessibilityRole="header" style={[textStyles.title, { color: c.foreground }]}>Sprache wählen{'\n'}Choose your language</Text>
      {loading ? <ActivityIndicator color={c.primary} /> : (['de', 'en'] as const).map(value =>
        <Pressable key={value} testID={`language-${value}`} accessibilityRole="button" disabled={busy}
          onPress={() => void setLanguage(value).catch(() => {})}
          style={{ padding: 20, borderRadius: 14, backgroundColor: c.secondary }}>
          <Text style={[textStyles.body, { color: c.foreground }]}>{value === 'de' ? 'Deutsch' : 'English'}</Text>
        </Pressable>)}
      {error && <Text style={{ color: c.destructive }}>Sprache konnte nicht gespeichert oder geladen werden. Bitte erneut versuchen.{'\n'}Could not save or load language. Please try again.</Text>}
    </View>}
  </Context.Provider>;
}