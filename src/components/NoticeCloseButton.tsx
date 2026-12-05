import React from 'react';
import { X } from 'lucide-react';

export function NoticeCloseButton({ onClick, label = 'Dismiss notice' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="absolute right-3 top-3 rounded-md p-1 opacity-60 transition hover:bg-black/5 hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-current dark:hover:bg-white/10"
    >
      <X className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}
