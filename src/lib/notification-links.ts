/**
 * Where a notification should take the user when clicked, per role.
 * Returns a path such as "/admin?tab=leave", or null when there is no
 * better page than the notifications list.
 */

type Role = 'superadmin' | 'admin' | 'manager' | 'employee' | string;

const DASHBOARD: Record<string, string> = {
  superadmin: '/superadmin',
  admin: '/admin',
  manager: '/manager',
  employee: '/employee',
  developer: '/developer',
};

// Tab ids per role for each kind of destination (undefined = no such page for that role).
const TABS: Record<string, Partial<Record<string, string>>> = {
  messages: { superadmin: 'messages', admin: 'messages', manager: 'messages', employee: 'messages' },
  hiring: { superadmin: 'recruitment', admin: 'hiring', manager: 'team' },
  users: { superadmin: 'usermanagement', admin: 'employees', manager: 'team' },
  leave: { superadmin: 'leave-management', admin: 'leave', manager: 'workflows', employee: 'leave' },
  tasks: { superadmin: 'tasks', admin: 'tasks', manager: 'tasks', employee: 'tasks' },
  meetings: { superadmin: 'meetings-1on1', admin: 'meetings', manager: 'meetings', employee: 'meetings' },
  training: { superadmin: 'onboarding-training', admin: 'training', manager: 'training', employee: 'training' },
  onboarding: { superadmin: 'onboarding-training', admin: 'hiring', employee: 'onboarding' },
  profileRequests: { superadmin: 'profile-requests', admin: 'profile-requests', manager: 'profile', employee: 'my-profile' },
  money: { superadmin: 'overtime-expenses', admin: 'overtime-expenses', manager: 'overtime-expenses', employee: 'overtime-expenses' },
  payroll: { superadmin: 'payroll', admin: 'reports', employee: 'self-service' },
  performance: { superadmin: 'performance-reviews', admin: 'performance-reviews', manager: 'performance', employee: 'reviews' },
  feedback: { superadmin: 'feedback-360', admin: 'feedback-360', manager: 'feedback', employee: 'reviews' },
  approvals: { superadmin: 'workflows-approvals', admin: 'pending-approvals', manager: 'workflows' },
  billing: { superadmin: 'billings-subscriptions', admin: 'settings' },
  announcements: { superadmin: 'messages', admin: 'announcements', manager: 'announcements', employee: 'announcements' },
};

function destinationFor(type: string, title: string): keyof typeof TABS | null {
  const t = `${type} ${title}`.toLowerCase();
  if (/message|chat/.test(type)) return 'messages';
  if (/deletion|user-removed|new-user|user_create|user_update/.test(type)) return 'users';
  if (/job-application|hire|hiring|application-rejected|global_application|recruit/.test(t)) return 'hiring';
  if (/leave|time off|time-off/.test(t)) return 'leave';
  if (/overtime|expense|finance/.test(t)) return 'money';
  if (/payroll|payslip/.test(t)) return 'payroll';
  if (/task/.test(t)) return 'tasks';
  if (/meeting|1:1|one-on-one/.test(t)) return 'meetings';
  if (/onboarding/.test(t)) return 'onboarding';
  if (/training|course/.test(t)) return 'training';
  if (/profile/.test(t)) return 'profileRequests';
  if (/performance|review/.test(t)) return 'performance';
  if (/feedback/.test(t)) return 'feedback';
  if (/approval|workflow/.test(t)) return 'approvals';
  if (/subscription|license|licence|billing|payment/.test(t)) return 'billing';
  if (/announcement|broadcast/.test(t)) return 'announcements';
  return null;
}

export function notificationLink(n: { type?: string; title?: string; link?: string; actionUrl?: string }, role?: Role | null): string | null {
  const explicit = n.link || n.actionUrl;
  if (explicit && explicit.startsWith('/')) return explicit;
  const base = role ? DASHBOARD[role] : undefined;
  if (!base) return null;
  const dest = destinationFor(String(n.type || ''), String(n.title || ''));
  const tab = dest ? TABS[dest][role as string] : undefined;
  return tab ? `${base}?tab=${encodeURIComponent(tab)}` : base;
}
