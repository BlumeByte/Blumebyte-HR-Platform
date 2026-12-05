import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { useAuth } from './auth-context';

/**
 * Theme handling.
 *
 * By default the whole app follows the operating system / browser setting
 * (prefers-color-scheme) and updates live when it changes. Anyone can pick
 * Light or Dark instead; that choice is stored on this device and kept until
 * they switch back to System.
 */
export type ThemePreference = 'system' | 'light' | 'dark';

interface DarkModeContextType {
  /** Whether dark mode is currently applied. */
  darkMode: boolean;
  /** The user's choice: follow the system, or force light/dark. */
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  loading: boolean;
  /** Flip between light and dark (kept for older callers). */
  toggleUserDarkMode: () => void;
}

const DarkModeContext = createContext<DarkModeContextType>({
  darkMode: false,
  theme: 'system',
  setTheme: () => {},
  loading: false,
  toggleUserDarkMode: () => {},
});

export function useDarkMode() {
  return useContext(DarkModeContext);
}

const THEME_KEY = 'bbTheme';
const LEGACY_KEYS = ['userDarkMode', 'darkMode'];

/** Dashboard routes; leaving these for a public page signs the user out. */
const DASHBOARD_PATHS = ['/admin', '/manager', '/employee', '/superadmin', '/notifications', '/developer', '/support', '/customer-care'];
const AUTHENTICATED_NON_DASHBOARD_PATHS = ['/subscription', '/payment-verify', '/payment-verify-license'];

function isDashboardPath(pathname: string): boolean {
  return DASHBOARD_PATHS.some(p => pathname === p || pathname.startsWith(p + '/'));
}

function isAuthenticatedAppPath(pathname: string): boolean {
  return isDashboardPath(pathname) || AUTHENTICATED_NON_DASHBOARD_PATHS.some(p => pathname === p || pathname.startsWith(p + '/'));
}

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

function readStoredTheme(): ThemePreference {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
    // Migrate the old per-user switch, then drop the old keys.
    const legacy = localStorage.getItem('userDarkMode');
    LEGACY_KEYS.forEach(key => localStorage.removeItem(key));
    if (legacy === 'true') return 'dark';
    if (legacy === 'false') return 'light';
  } catch {
    // Storage can be unavailable (private mode); fall back to the system.
  }
  return 'system';
}

function resolveDark(theme: ThemePreference): boolean {
  return theme === 'dark' || (theme === 'system' && systemPrefersDark());
}

function applyTheme(isDark: boolean) {
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.style.colorScheme = isDark ? 'dark' : 'light';
}

export function DarkModeProvider({ children }: { children: React.ReactNode }) {
  const { accessToken, logout } = useAuth();
  const location = useLocation();
  const [theme, setThemeState] = useState<ThemePreference>(readStoredTheme);
  const [darkMode, setDarkMode] = useState(() => resolveDark(readStoredTheme()));
  const prevPathRef = useRef(location.pathname);

  // Apply whenever the preference changes, and follow live system changes.
  useEffect(() => {
    const update = () => {
      const isDark = resolveDark(theme);
      setDarkMode(isDark);
      applyTheme(isDark);
    };
    update();
    if (theme !== 'system') return;
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    query?.addEventListener?.('change', update);
    return () => query?.removeEventListener?.('change', update);
  }, [theme]);

  // Keep other tabs in sync.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_KEY) setThemeState(readStoredTheme());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Auto-logout when navigating from a dashboard route to a public route.
  useEffect(() => {
    const prev = prevPathRef.current;
    const curr = location.pathname;
    if (accessToken && isDashboardPath(prev) && !isAuthenticatedAppPath(curr)) {
      logout().catch(() => {});
    }
    prevPathRef.current = curr;
  }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps -- only react to navigation

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore storage errors; the choice still applies for this visit
    }
  }, []);

  const toggleUserDarkMode = useCallback(() => {
    setTheme(darkMode ? 'light' : 'dark');
  }, [darkMode, setTheme]);

  return (
    <DarkModeContext.Provider value={{ darkMode, theme, setTheme, loading: false, toggleUserDarkMode }}>
      {children}
    </DarkModeContext.Provider>
  );
}
