import React, { useEffect, useState } from 'react';
import { AppState, Pressable, View, TextInput as NativeInput, type TextInputProps } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
export function TextInput({ placeholder, accessibilityLabel, translatePlaceholder = true, secureTextEntry, style, ...props }: TextInputProps & { translatePlaceholder?: boolean }) {
  const { t } = useLanguage();
  const c = useColors();
  const [visible, setVisible] = useState(false);
  useEffect(() => { if (!props.value) setVisible(false); }, [props.value]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') setVisible(false); });
    return () => sub.remove();
  }, []);
  const input = <NativeInput {...props} secureTextEntry={!!secureTextEntry && !visible}
    style={[style, secureTextEntry && { paddingRight: 52 }]}
    placeholder={placeholder && translatePlaceholder ? t(placeholder) : placeholder}
    accessibilityLabel={accessibilityLabel ? t(accessibilityLabel) : undefined} />;
  if (!secureTextEntry) return input;
  return <View style={{ position: 'relative' }}>
    {input}
    <Pressable testID={props.testID ? `${props.testID}-toggle` : undefined} accessibilityRole="button"
      accessibilityLabel={t(visible ? 'PIN verbergen' : 'PIN anzeigen')} accessibilityState={{ expanded: visible }}
      onPress={() => setVisible(value => !value)}
      style={{ position: 'absolute', right: 4, top: 0, bottom: 0, width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Feather name={visible ? 'eye-off' : 'eye'} size={20} color={c.mutedForeground} />
    </Pressable>
  </View>;
}