import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { clearAnalyticsCookies, getCookieConsent, OPEN_COOKIE_SETTINGS_EVENT, setCookieConsent } from '../lib/cookie-consent';

/**
 * Asks once (and again after 12 months) whether analytics cookies may be used.
 * "Essential only" and "Accept analytics" carry equal weight, as GDPR guidance
 * expects. Reopened from the "Cookie settings" link in the footer.
 */
const BTN = 'inline-flex flex-1 items-center justify-center rounded-full px-4 py-2 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f0c35a]';
const BTN_PRIMARY = `${BTN} bg-[#1f3d31] text-white hover:bg-[#2a5242] dark:bg-[#6fb383] dark:text-[#10201a] dark:hover:bg-[#82c495]`;
const BTN_SECONDARY = `${BTN} border border-[#1f3d31] text-[#1f3d31] hover:bg-[#1f3d31]/5 dark:border-slate-500 dark:text-slate-100 dark:hover:bg-white/5`;

export function CookieConsentBanner() {
  const [open, setOpen] = useState(false);
  const [customise, setCustomise] = useState(false);
  const [analytics, setAnalytics] = useState(false);

  useEffect(() => {
    const consent = getCookieConsent();
    if (!consent) setOpen(true);
    // Remove analytics cookies left from before consent was given or after it was withdrawn.
    if (!consent?.analytics) clearAnalyticsCookies();
    const reopen = () => {
      setAnalytics(!!getCookieConsent()?.analytics);
      setCustomise(true);
      setOpen(true);
    };
    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen);
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen);
  }, []);

  if (!open) return null;

  const decide = (allow: boolean) => {
    setCookieConsent(allow);
    setOpen(false);
    setCustomise(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="bb-cookie-title"
      className="bb-cookie fixed inset-x-3 bottom-3 z-[10000] sm:inset-x-auto sm:left-5 sm:bottom-5 sm:max-w-[420px]"
    >
      <div className="rounded-2xl border border-[var(--bb-line,#e5e1d6)] bg-white p-5 text-[#1f2a24] shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
        <h2 id="bb-cookie-title" className="text-base font-semibold">Cookies on Blumebyte</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#4a5650] dark:text-slate-300">
          We use essential cookies to keep you signed in and the site secure. With your permission we also use Google Analytics
          to see which pages are useful. We don't use advertising cookies.{' '}
          <Link to="/privacy-policy#cookies" className="underline underline-offset-2">Learn more</Link>
        </p>

        {customise && (
          <div className="mt-4 space-y-3 rounded-xl border border-[var(--bb-line,#e5e1d6)] p-3 text-sm dark:border-slate-700">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium">Essential</p>
                <p className="text-xs text-[#5b6660] dark:text-slate-400">Sign-in, security and your preferences. Always on.</p>
              </div>
              <span className="text-xs font-medium text-[#3d7a4f] dark:text-[#6fb383]">Always on</span>
            </div>
            <label className="flex cursor-pointer items-start justify-between gap-3">
              <span>
                <span className="block font-medium">Analytics</span>
                <span className="block text-xs text-[#5b6660] dark:text-slate-400">Google Analytics, with IP addresses anonymised.</span>
              </span>
              <input
                type="checkbox"
                checked={analytics}
                onChange={e => setAnalytics(e.target.checked)}
                className="mt-1 h-4 w-4 accent-[#3d7a4f]"
              />
            </label>
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          {customise ? (
            <button type="button" className={BTN_PRIMARY} onClick={() => decide(analytics)}>
              Save choices
            </button>
          ) : (
            <>
              <button type="button" className={BTN_SECONDARY} onClick={() => decide(false)}>
                Essential only
              </button>
              <button type="button" className={BTN_PRIMARY} onClick={() => decide(true)}>
                Accept analytics
              </button>
            </>
          )}
        </div>
        {!customise && (
          <button type="button" className="mt-3 text-xs font-medium underline underline-offset-2 text-[#4a5650] dark:text-slate-300" onClick={() => { setAnalytics(false); setCustomise(true); }}>
            Choose for myself
          </button>
        )}
      </div>
    </div>
  );
}
