import React, { useEffect, useState } from 'react';
import { Platform, View, useWindowDimensions, type TextInputProps } from 'react-native';
import { TextInput } from '@/components/LocalizedTextInput';
import { textStyles } from '@/constants/typography';

const sans = textStyles.body.fontFamily;
const FONT = textStyles.body.fontSize;
const LINE = textStyles.body.lineHeight;
export const COMPOSER_CONTROL_HEIGHT = 44;
const PAD_V = (COMPOSER_CONTROL_HEIGHT - LINE) / 2;
export const COMPOSER_ROW_GAP = 8;

/** Borderless multiline input: starts at one line, grows with content up to `maxLines`, then scrolls. */
export function AutoGrowInput({ maxLines = 4, style, onContentSizeChange, value, ...props }: TextInputProps & { maxLines?: number }) {
  const { fontScale } = useWindowDimensions();
  const scale = props.allowFontScaling === false ? 1 : fontScale;
  const line = LINE * scale;
  const min = Math.ceil(line);
  const max = Math.ceil(line * Math.max(1, maxLines));
  const [content, setContent] = useState(min);
  const height = Math.min(max, Math.max(min, content));
  useEffect(() => { if (!value) setContent(min); }, [value, min]);
  // Keep vertical padding outside TextInput: content-size events then measure
  // only text, without platform-dependent native padding being counted twice.
  return <View style={{ flex: 1, minWidth: 0, paddingVertical: PAD_V }}>
    <TextInput {...props} value={value} multiline submitBehavior="newline" scrollEnabled={content > max}
      onContentSizeChange={e => {
        const measured = e.nativeEvent.contentSize.height;
        if (Number.isFinite(measured) && measured > 0) setContent(Math.ceil(measured));
        onContentSizeChange?.(e);
      }}
      style={[{ fontFamily: sans, fontSize: FONT, lineHeight: LINE, padding: 0, paddingHorizontal: 4,
        textAlignVertical: 'top', borderWidth: 0, height, minHeight: min, maxHeight: max }, style]} />
  </View>;
}
