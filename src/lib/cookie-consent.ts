// Cookie consent. Essential cookies/storage (sign-in, security, preferences)
// are always on. Analytics (Google Analytics) only loads after the visitor
// opts in. The choice is stored for 12 months, then we ask again.

const STORAGE_KEY = 'bbCookieConsent';
const MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
const GA_ID = 'G-SE1MXYTMXS';
export const OPEN_COOKIE_SETTINGS_EVENT = 'bb:open-cookie-settings';

export interface CookieConsent {
  analytics: boolean;
  at: string;
}

declare global {
  interface Window {
    bbLoadAnalytics?: () => void;
    [key: `ga-disable-${string}`]: boolean | undefined;
  }
}

export function getCookieConsent(): CookieConsent | null {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!raw || typeof raw.analytics !== 'boolean') return null;
    if (!(Date.now() - Date.parse(raw.at) < MAX_AGE_MS)) return null;
    return raw;
  } catch {
    return null;
  }
}

export function clearAnalyticsCookies() {
  const host = window.location.hostname;
  const domains = ['', host, `.${host}`, `.${host.split('.').slice(-2).join('.')}`];
  document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(n => n === '_ga' || n.startsWith('_ga_') || n === '_gid' || n === '_gat').forEach(name => {
    domains.forEach(d => {
      document.cookie = `${name}=; Max-Age=0; path=/${d ? `; domain=${d}` : ''}`;
    });
  });
}

export function setCookieConsent(analytics: boolean) {
  const value: CookieConsent = { analytics, at: new Date().toISOString() };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    /* storage blocked: the choice applies to this page view only */
  }
  if (analytics) {
    window.bbLoadAnalytics?.();
  } else {
    window[`ga-disable-${GA_ID}`] = true;
    clearAnalyticsCookies();
  }
  return value;
}

export function openCookieSettings() {
  window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS_EVENT));
}
