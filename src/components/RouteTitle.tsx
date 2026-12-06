import { useEffect } from 'react';
import { useLocation } from 'react-router';

// Browser-tab titles for app pages. Marketing pages set their own through
// MarketingShell, so only these paths are handled here.
const BASE = 'Blumebyte HR';
const PAGES: Record<string, string> = {
  '/login': 'Sign in',
  '/company-signup': 'Create your company account',
  '/subscription': 'Subscription',
  '/notifications': 'Notifications',
  '/support-requests': 'Support requests',
  '/password-reset': 'Reset password',
  '/employee-portal': 'Employee portal',
  '/hirings': 'Jobs',
};
const DASHBOARDS: Record<string, string> = {
  '/superadmin': 'Super Admin',
  '/admin': 'Admin',
  '/admin/people-operations': 'People operations',
  '/manager': 'Manager',
  '/employee': 'My workspace',
  '/developer': 'Developer',
  '/care-dashboard': 'Customer care',
  '/care': 'Customer care',
  '/customer-care': 'Customer care',
  '/customer_care': 'Customer care',
  '/support': 'Customer care',
};

const ACRONYMS: Record<string, string> = { hr: 'HR', okrs: 'OKRs', ai: 'AI', '1on1': '1:1', usermanagement: 'User management' };
const pretty = (id: string) => {
  const words = id.replace(/[-_]+/g, ' ').trim().split(' ').map(w => ACRONYMS[w.toLowerCase()] || w).join(' ');
  return words ? words[0].toUpperCase() + words.slice(1) : '';
};

export function RouteTitle() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    const path = pathname.replace(/\/+$/, '') || '/';
    if (PAGES[path]) {
      document.title = `${PAGES[path]} · ${BASE}`;
      return;
    }
    const area = DASHBOARDS[path];
    if (area) {
      const tab = new URLSearchParams(search).get('tab');
      document.title = [tab ? pretty(tab) : 'Dashboard', area, BASE].join(' · ');
    }
  }, [pathname, search]);
  return null;
}
