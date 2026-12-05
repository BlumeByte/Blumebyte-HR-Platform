import { Monitor, Moon, Sun } from 'lucide-react';
import { useDarkMode, type ThemePreference } from '../lib/dark-mode-context';

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

/**
 * System / Light / Dark switch. `compact` shows icons only (for headers);
 * the full version shows labels (for Settings → Appearance).
 */
export function ThemeToggle({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  const { theme, setTheme } = useDarkMode();
  return (
    <div role="radiogroup" aria-label="Colour theme" className={`hr-theme-toggle inline-flex items-center gap-0.5 rounded-full border border-border bg-muted p-0.5 ${className}`}>
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${label} theme`}
            title={value === 'system' ? 'Match my device' : `${label} theme`}
            onClick={() => setTheme(value)}
            className={`inline-flex items-center gap-1.5 rounded-full text-xs font-medium transition-colors ${compact ? 'h-7 w-7 justify-center' : 'px-3 py-1.5'} ${active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <Icon className="h-3.5 w-3.5" />
            {!compact && label}
          </button>
        );
      })}
    </div>
  );
}

/** Settings row: title, description and the full switch. */
export function ThemeSettingRow() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium">Theme</p>
        <p className="text-xs text-muted-foreground mt-0.5">System matches your device’s light or dark setting. Your choice is saved on this device.</p>
      </div>
      <ThemeToggle />
    </div>
  );
}
