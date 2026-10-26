import { useEffect, useState } from 'react';
import { labInspect, type MessageProtection } from '@/lib/ratchet-lab';

/** Metadata is bound to the exact message, not an outer packet or a previous render. */
export function useMessageProtection(connection: string, receipt: string, production: boolean) {
  const key = JSON.stringify([production, connection, receipt]);
  const [state, setState] = useState<{ key: string; value?: MessageProtection; failed?: boolean }>();
  useEffect(() => {
    let active = true;
    if (production) {
      void labInspect(connection, receipt).then(value => {
        if (active) setState({ key, value });
      }).catch(() => { if (active) setState({ key, failed: true }); });
    }
    return () => { active = false; };
  }, [key, connection, receipt, production]);
  const current = state?.key === key ? state : undefined;
  return { protection: current?.value, inspectionFailed: current?.failed === true,
    inspectionPending: production && !current };
}
