import { useEffect, useState } from 'react';
import { transportAvailable } from '@/lib/transport/credentials';
import { transportService } from '@/lib/transport/service';
import type { ScheduledDelivery } from '@/lib/transport/model';

export function useScheduledMessages(id: string | undefined, unlocked: boolean, production: boolean) {
  const key = unlocked && production && transportAvailable ? id ?? '' : '';
  const [state, setState] = useState<{ key: string; rows: Record<string, ScheduledDelivery>; error?: boolean }>({ key: '', rows: {} });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true, generation = 0;
    if (!key) { setState({ key: '', rows: {} }); return; }
    const reload = () => {
      const mine = ++generation;
      void transportService.scheduled(key).then(rows => {
        if (alive && mine === generation) setState({ key, rows });
      }).catch(() => {
        if (alive && mine === generation) setState({ key, rows: {}, error: true });
      });
    };
    reload();
    const stop = transportService.subscribe(reload);
    return () => { alive = false; stop(); };
  }, [key, revision]);
  const current = state.key === key;
  return {
    rows: current ? state.rows : {},
    ready: !key || (current && !state.error),
    error: !!key && current && !!state.error,
    reload: () => setRevision(value => value + 1),
  };
}
