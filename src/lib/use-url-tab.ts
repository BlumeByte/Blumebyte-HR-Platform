import { useCallback } from 'react';
import { useSearchParams } from 'react-router';

/**
 * Keeps a dashboard's open tab in the URL (?tab=leave), so links from
 * notifications, stat cards and bookmarks open the right page and the
 * browser's back button returns to the previous tab.
 */
export function useUrlTab(defaultTab: string, param = 'tab'): [string, (tab: string) => void] {
  const [params, setParams] = useSearchParams();
  const tab = params.get(param) || defaultTab;
  const setTab = useCallback(
    (next: string) => {
      setParams(
        prev => {
          const out = new URLSearchParams(prev);
          if (!next || next === defaultTab) out.delete(param);
          else out.set(param, next);
          return out;
        },
        { preventScrollReset: true },
      );
    },
    [setParams, defaultTab, param],
  );
  return [tab, setTab];
}
