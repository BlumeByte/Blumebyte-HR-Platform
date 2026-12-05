import { useEffect, useState } from 'react';

/**
 * Keeps the floating chat panels (team chat, HR assistant) from overlapping:
 * opening one closes the others and hides their launch buttons.
 */
const EVENT = 'bb:floating-panel';

export function announcePanel(id: string, open: boolean) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { id, open } }));
}

/** Returns whether another floating panel is open; calls onOtherOpened when one opens. */
export function useOtherPanelOpen(id: string, onOtherOpened: () => void): boolean {
  const [otherOpen, setOtherOpen] = useState(false);
  useEffect(() => {
    const handler = (e: Event) => {
      const { id: other, open } = (e as CustomEvent<{ id: string; open: boolean }>).detail;
      if (other === id) return;
      setOtherOpen(open);
      if (open) onOtherOpened();
    };
    window.addEventListener(EVENT, handler);
    return () => window.removeEventListener(EVENT, handler);
  }, [id, onOtherOpened]);
  return otherOpen;
}
