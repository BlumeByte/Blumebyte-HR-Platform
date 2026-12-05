import { useCallback, useState } from 'react';

/**
 * Remembers that the user closed a notice. With `days`, the notice comes back
 * after that many days (for warnings that may still need attention).
 */
export function useDismissed(key: string, days?: number): [boolean, () => void] {
  const storageKey = `bbDismissed:${key}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      const at = Number(localStorage.getItem(storageKey));
      if (!at) return false;
      return days ? Date.now() - at < days * 86_400_000 : true;
    } catch {
      return false;
    }
  });
  const dismiss = useCallback(() => {
    setDismissed(true);
    try { localStorage.setItem(storageKey, String(Date.now())); } catch { /* ignore */ }
  }, [storageKey]);
  return [dismissed, dismiss];
}
