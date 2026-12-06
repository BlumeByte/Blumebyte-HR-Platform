import { createBrowserRouter, Navigate, Outlet } from 'react-router';
import React, { lazy, Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthProvider } from './lib/auth-context';
import { BrandingProvider } from './lib/branding-context';
import { CurrencyProvider } from './lib/currency-context';
import { DarkModeProvider } from './lib/dark-mode-context';
import { LanguageProvider } from './lib/language-context';
import { Toaster } from './components/ui/sonner';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { ProtectedRoute } from './components/ProtectedRoute';
import { ScrollToTop } from './components/ScrollToTop';
import { ConfirmHost } from './lib/confirm-dialog';
import { RouteTitle } from './components/RouteTitle';

// Import static pages directly (not lazy loaded)
import LandingPage from './pages/LandingPage';
import LoginPage from './components/LoginPage';
import { CUSTOMER_CARE_ROLES } from './lib/role-utils';

// Retry helper for lazy imports: on network failure, bust the cache and retry once.
function lazyWithRetry<T extends React.ComponentType<any>>(factory: () => Promise<{ default: T }>): React.LazyExoticComponent<T> {
  return lazy(() =>
    factory().catch(() =>
      factory().catch(err => {
        console.error('Failed to load module after retry, reloading page:', err);
        window.location.reload();
        return factory();
      })
    )
  );
}

// PERFORMANCE: every page except the landing and login pages loads on demand
const CompanySignup = lazyWithRetry(() => import('./pages/CompanySignup'));
const EmployeePortal = lazyWithRetry(() => import('./pages/EmployeePortal'));
const SubscriptionManagementPage = lazyWithRetry(() => import('./components/SubscriptionPage').then(m => ({ default: m.SubscriptionPage })));
const AuthCallback = lazyWithRetry(() => import('./pages/AuthCallback'));
const OAuthConsent = lazyWithRetry(() => import('./pages/OAuthConsent'));
const PasswordReset = lazyWithRetry(() => import('./pages/PasswordReset'));
const SecurityPolicy = lazyWithRetry(() => import('./pages/SecurityPolicy'));
const PrivacyPolicy = lazyWithRetry(() => import('./pages/PrivacyPolicy'));
const TermsConditions = lazyWithRetry(() => import('./pages/TermsConditions'));
const PlatformOverview = lazyWithRetry(() => import('./pages/PlatformOverview'));
const PricingPage = lazyWithRetry(() => import('./pages/PricingPage'));
const IndustryPage = lazyWithRetry(() => import('./pages/IndustryPage'));
const ResourcesPage = lazyWithRetry(() => import('./pages/ResourcesPage'));
const FeaturesPage = lazyWithRetry(() => import('./pages/FeaturesPage'));
const IntegrationsPage = lazyWithRetry(() => import('./pages/IntegrationsPage'));
const HRDataReportingPage = lazyWithRetry(() => import('./pages/HRDataReportingPage'));
const TimeAttendancePage = lazyWithRetry(() => import('./pages/TimeAttendancePage'));
const PayrollPage = lazyWithRetry(() => import('./pages/PayrollPage'));
const PerformanceManagementPage = lazyWithRetry(() => import('./pages/PerformanceManagementPage'));
const CompensationPage = lazyWithRetry(() => import('./pages/CompensationPage'));
const ApplicantTrackingPage = lazyWithRetry(() => import('./pages/ApplicantTrackingPage'));
const OnboardingPage = lazyWithRetry(() => import('./pages/OnboardingPage'));
const EmployeeExperiencePage = lazyWithRetry(() => import('./pages/EmployeeExperiencePage'));
const HiringsPage = lazyWithRetry(() => import('./pages/HiringsPage'));
const HiringDetailPage = lazyWithRetry(() => import('./pages/HiringDetailPage'));
const DeveloperDashboard = lazyWithRetry(() => import('./pages/DeveloperDashboard'));
const CustomerCareDashboard = lazyWithRetry(() => import('./pages/CareDashboard'));

// PERFORMANCE: Lazy load heavy dashboard components
const SuperAdminDashboard = lazyWithRetry(() => import('./components/SuperAdminDashboard'));
const AdminDashboard = lazyWithRetry(() => import('./components/AdminDashboard'));
const AdminPeopleOperations = lazyWithRetry(() => import('./components/AdminPeopleOperations'));
const ManagerDashboard = lazyWithRetry(() => import('./components/ManagerDashboard'));
const EmployeeDashboard = lazyWithRetry(() => import('./components/EmployeeDashboard'));
const PaymentVerification = lazyWithRetry(() => import('./components/PaymentVerification'));
const LicensePaymentVerification = lazyWithRetry(() => import('./components/LicensePaymentVerification'));

const EmployeeChat = lazyWithRetry(() => import('./components/EmployeeChat').then(m => ({ default: m.EmployeeChat })));
const HRAIAssistant = lazyWithRetry(() => import('./components/HRAIAssistant').then(m => ({ default: m.HRAIAssistant })));
const NotificationsPage = lazyWithRetry(() => import('./components/NotificationsPage').then(m => ({ default: m.NotificationsPage })));
const SupportRequestsPage = lazyWithRetry(() => import('./pages/SupportRequestsPage'));

const LoadingFallback = () => (
  <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-50">
    <div className="flex flex-col items-center gap-3">
      <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      <p className="text-sm text-gray-500">Loading...</p>
    </div>
  </div>
);

function RootLayout() {
  return (
    <BrandingProvider>
      <AuthProvider>
        <CurrencyProvider>
          <LanguageProvider>
            <DarkModeProvider>
              <ScrollToTop />
              <RouteTitle />
              <Toaster richColors position="top-right" />
              <CookieConsentBanner />
              <ConfirmHost />
              <Suspense fallback={null}><EmployeeChat /></Suspense>
              <Suspense fallback={null}><HRAIAssistant /></Suspense>
              <Suspense fallback={<LoadingFallback />}><Outlet /></Suspense>
            </DarkModeProvider>
          </LanguageProvider>
        </CurrencyProvider>
      </AuthProvider>
    </BrandingProvider>
  );
}

const LoginPageWrapper = () => <LoginPage />;
const CompanySignupPage = () => <CompanySignup />;
const EmployeePortalPage = () => <EmployeePortal />;

const SubscriptionPage = () => (
  <ProtectedRoute allowedRoles={['superadmin']}>
    <SubscriptionManagementPage />
  </ProtectedRoute>
);

const PaymentVerifyPage = () => (
  <ProtectedRoute allowedRoles={['superadmin']}>
    <Suspense fallback={<LoadingFallback />}><PaymentVerification /></Suspense>
  </ProtectedRoute>
);

const LicensePaymentVerifyPage = () => (
  <ProtectedRoute allowedRoles={['superadmin']}>
    <Suspense fallback={<LoadingFallback />}><LicensePaymentVerification /></Suspense>
  </ProtectedRoute>
);

const SuperAdminPage = () => (
  <ProtectedRoute allowedRoles={['superadmin']}>
    <Suspense fallback={<LoadingFallback />}><SuperAdminDashboard /></Suspense>
  </ProtectedRoute>
);

const AdminPage = () => (
  <ProtectedRoute allowedRoles={['admin']}>
    <Suspense fallback={<LoadingFallback />}><AdminDashboard /></Suspense>
  </ProtectedRoute>
);

const AdminPeopleOperationsPage = () => (
  <ProtectedRoute allowedRoles={['admin']}>
    <Suspense fallback={<LoadingFallback />}><AdminPeopleOperations /></Suspense>
  </ProtectedRoute>
);

const ManagerPage = () => (
  <ProtectedRoute allowedRoles={['manager']}>
    <Suspense fallback={<LoadingFallback />}><ManagerDashboard /></Suspense>
  </ProtectedRoute>
);

const EmployeePage = () => (
  <ProtectedRoute allowedRoles={['employee']}>
    <Suspense fallback={<LoadingFallback />}><EmployeeDashboard /></Suspense>
  </ProtectedRoute>
);

const SecurityPolicyPage = () => <SecurityPolicy />;
const PrivacyPolicyPage = () => <PrivacyPolicy />;
const TermsConditionsPage = () => <TermsConditions />;
const AuthCallbackPage = () => <AuthCallback />;
const OAuthConsentPage = () => <OAuthConsent />;
const PasswordResetPage = () => <PasswordReset />;
const HRDataReportingPageWrapper = () => <HRDataReportingPage />;
const TimeAttendancePageWrapper = () => <TimeAttendancePage />;
const PayrollPageWrapper = () => <PayrollPage />;
const PerformanceManagementPageWrapper = () => <PerformanceManagementPage />;
const CompensationPageWrapper = () => <CompensationPage />;
const ApplicantTrackingPageWrapper = () => <ApplicantTrackingPage />;
const OnboardingPageWrapper = () => <OnboardingPage />;
const EmployeeExperiencePageWrapper = () => <EmployeeExperiencePage />;
const PlatformOverviewWrapper = () => <PlatformOverview />;
const PricingPageWrapper = () => <PricingPage />;
const FeaturesPageWrapper = () => <FeaturesPage />;
const IntegrationsPageWrapper = () => <IntegrationsPage />;
const IndustryPageWrapper = () => <IndustryPage />;
const ResourcesPageWrapper = () => <ResourcesPage />;
const HiringsPageWrapper = () => <HiringsPage />;
const HiringDetailPageWrapper = () => <HiringDetailPage />;
const DeveloperDashboardWrapper = () => <DeveloperDashboard />;
const CustomerCareDashboardWrapper = () => <CustomerCareDashboard />;

const DeveloperPage = () => (
  <ProtectedRoute allowedRoles={['developer']}><DeveloperDashboardWrapper /></ProtectedRoute>
);

const CustomerCarePage = () => (
  <ProtectedRoute allowedRoles={[...CUSTOMER_CARE_ROLES, 'developer']}><CustomerCareDashboardWrapper /></ProtectedRoute>
);

const NotificationsPageWrapper = () => (
  <ProtectedRoute allowedRoles={['superadmin', 'admin', 'manager', 'employee']}>
    <Suspense fallback={<LoadingFallback />}><NotificationsPage /></Suspense>
  </ProtectedRoute>
);

const SupportRequestsPageWrapper = () => (
  <ProtectedRoute allowedRoles={['superadmin', 'admin', 'manager', 'employee']}>
    <Suspense fallback={<LoadingFallback />}><SupportRequestsPage /></Suspense>
  </ProtectedRoute>
);

const NotFoundPage = lazyWithRetry(() => import('./pages/NotFoundPage'));

export const router = createBrowserRouter([
  {
    Component: RootLayout,
    children: [
      { path: '/', element: <LandingPage /> },
      { path: '/login', Component: LoginPageWrapper },
      { path: '/company-signup', Component: CompanySignupPage },
      { path: '/subscription', Component: SubscriptionPage },
      { path: '/payment-verify', Component: PaymentVerifyPage },
      { path: '/payment-verify-license', Component: LicensePaymentVerifyPage },
      { path: '/superadmin', Component: SuperAdminPage },
      { path: '/admin', Component: AdminPage },
      { path: '/admin/people-operations', Component: AdminPeopleOperationsPage },
      { path: '/manager', Component: ManagerPage },
      { path: '/employee', Component: EmployeePage },
      { path: '/employee-portal', Component: EmployeePortalPage },
      { path: '/two-factor-verification', element: <Navigate to="/login" replace /> },
      { path: '/auth/callback', Component: AuthCallbackPage },
      { path: '/auth-callback', Component: AuthCallbackPage },
      { path: '/oauth/consent', Component: OAuthConsentPage },
      { path: '/password-reset', Component: PasswordResetPage },
      { path: '/security-policy', Component: SecurityPolicyPage },
      { path: '/privacy-policy', Component: PrivacyPolicyPage },
      { path: '/terms-conditions', Component: TermsConditionsPage },
      { path: '/pricing', Component: PricingPageWrapper },
      { path: '/platform-overview', Component: PlatformOverviewWrapper },
      { path: '/features', Component: FeaturesPageWrapper },
      { path: '/integrations', Component: IntegrationsPageWrapper },
      { path: '/industry/:industry', Component: IndustryPageWrapper },
      { path: '/resources', Component: ResourcesPageWrapper },
      { path: '/notifications', Component: NotificationsPageWrapper },
      { path: '/support-requests', Component: SupportRequestsPageWrapper },
      { path: '/hr-data-reporting', Component: HRDataReportingPageWrapper },
      { path: '/time-attendance', Component: TimeAttendancePageWrapper },
      { path: '/payroll', Component: PayrollPageWrapper },
      { path: '/performance-management', Component: PerformanceManagementPageWrapper },
      { path: '/compensation', Component: CompensationPageWrapper },
      { path: '/applicant-tracking', Component: ApplicantTrackingPageWrapper },
      { path: '/onboarding', Component: OnboardingPageWrapper },
      { path: '/employee-experience', Component: EmployeeExperiencePageWrapper },
      { path: '/hirings', Component: HiringsPageWrapper },
      { path: '/hirings/:jobId', Component: HiringDetailPageWrapper },
      { path: '/care-dashboard', element: <Navigate to="/support" replace /> },
      { path: '/care', element: <Navigate to="/support" replace /> },
      { path: '/developer', Component: DeveloperPage },
      { path: '/customer_care', element: <Navigate to="/support" replace /> },
      { path: '/support', Component: CustomerCarePage },
      { path: '/customer-care', element: <Navigate to="/support" replace /> },
      { path: '*', Component: NotFoundPage },
    ],
  },
]);
