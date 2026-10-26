import React, { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

const ConversationTabsContext = createContext({
  hidden: false,
  setHidden: (_hidden: boolean) => {},
});

export function ConversationTabsProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  const value = useMemo(() => ({ hidden, setHidden }), [hidden]);
  return <ConversationTabsContext.Provider value={value}>{children}</ConversationTabsContext.Provider>;
}

export const useConversationTabs = () => useContext(ConversationTabsContext);
