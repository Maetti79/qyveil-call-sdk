import React, { useEffect, useRef, useState } from 'react';
import { base64 } from '@scure/base';
import { Action } from './ui';
import { imageFullyVisible } from '@/lib/media-viewing';

// Development reader counterpart to the native memory-only text/hex preview.
export function BrowserFilePreview({ data, english, onQualified, onClose }: {
  data: string; english: boolean; onQualified: () => void; onClose: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const element = useRef<HTMLPreElement | null>(null);
  const qualified = useRef(onQualified);
  qualified.current = onQualified;
  useEffect(() => {
    if (text === null) return;
    let since: number | null = null;
    const timer = setInterval(() => {
      if (!imageFullyVisible(element.current)) { since = null; return; }
      if (since === null) since = performance.now();
      else if (performance.now() - since >= 1000) {
        clearInterval(timer); qualified.current();
      }
    }, 25);
    return () => clearInterval(timer);
  }, [text]);
  if (text === null) return <Action testID="file-preview-open" icon="file" secondary
    label={english ? 'Open file preview (text / hex)' : 'Dateivorschau öffnen (Text / Hex)'} onPress={() => {
      const bytes = base64.decode(data);
      try {
        let content: string;
        try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { content = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' '); }
        setText(bytes.length ? content : '0 bytes');
      } finally { bytes.fill(0); }
    }} />;
  return <div role="dialog" aria-label={english ? 'File preview' : 'Dateivorschau'}>
    <Action testID="file-preview-close" secondary label={english ? 'Close' : 'Schließen'} onPress={onClose} />
    <pre ref={element} style={{ maxHeight: '40vh', overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{text}</pre>
  </div>;
}
