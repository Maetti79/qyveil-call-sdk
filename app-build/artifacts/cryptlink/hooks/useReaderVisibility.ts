import { useEffect, useRef } from 'react';

/** Report actual viewer visibility, not whether a message was ever read. */
export function useReaderVisibility(visible: boolean, key: string, onChange?: (visible: boolean) => void) {
  const notify = useRef(onChange); notify.current = onChange;
  useEffect(() => {
    notify.current?.(visible);
    return () => notify.current?.(false);
  }, [visible, key]);
}
