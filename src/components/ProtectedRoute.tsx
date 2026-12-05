import React from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { Loader2 } from 'lucide-react';
import { ForcePasswordChange } from './ForcePasswordChange';
import { getRoleDashboardPath, normalizeRole } from '../lib/role-utils';
import { SubscriptionEnforcement } from './SubscriptionEnforcement';

export function ProtectedRoute({ allowedRoles, children }: { allowedRoles: string[]; children: React.ReactNode }) {
  const { user, sessionLoading } = useAuth();
  const location = useLocation();
  const normalizedRole = normalizeRole(user?.role);

  // Show the spinner while the session loads, and while the role is still a guess
  // that would bounce the user away (and drop their ?tab=) before the profile arrives.
  const waitingForRole = !!user?.provisional && !allowedRoles.includes(normalizedRole);
  if (sessionLoading || waitingForRole) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-50">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
          <p className="text-sm text-gray-500">Loading session...</p>
        </div>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  if (!allowedRoles.includes(normalizedRole)) {
    return <Navigate to={getRoleDashboardPath(normalizedRole)} replace />;
  }

  // Force password change on first login (admin-created accounts)
  if (user.mustChangePassword) {
    return <ForcePasswordChange />;
  }

  const subscriptionProtectedRoles = ['superadmin', 'admin', 'manager', 'employee'];
  const subscriptionExemptPaths = new Set(['/subscription', '/payment-verify', '/payment-verify-license']);
  const shouldEnforceSubscription =
    subscriptionProtectedRoles.includes(normalizedRole) &&
    !subscriptionExemptPaths.has(location.pathname);

  if (shouldEnforceSubscription) {
    return <SubscriptionEnforcement>{children}</SubscriptionEnforcement>;
  }

  return <>{children}</>;
}
