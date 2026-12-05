import React, { useState, useEffect, startTransition } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { supabase } from '../lib/supabase';
import { Card, CardContent, CardHeader } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Eye, EyeOff, Loader2, AlertCircle, CheckCircle, Smartphone } from 'lucide-react';
import { api } from '../lib/api-client';
import { Alert, AlertDescription, AlertTitle } from './ui/alert';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import logoImage from 'figma:asset/fc8bfa36a5c8bac46710f5cb76c2233c090fc8f2.png';
import { OAuthButtons } from './OAuthButtons';
import { toast } from 'sonner';
import { getRoleDashboardPath } from '../lib/role-utils';

const BLUMEBYTE_COLOR = 'var(--primary)';

function blumeGradientStyle() {
  return { background: 'linear-gradient(135deg, #000000, #1a1a1a)' };
}

function isEmailDeliveryFailure(error: any) {
  return error?.status === 503
    || error?.error === 'email_delivery_failed'
    || (error?.message || '').includes('email_delivery_failed')
    || (error?.message || '').includes('not configured');
}

export function LoginPage() {
  const { user, sessionLoading, loginLoading, loginError, login, clearError } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [logoutReason, setLogoutReason] = useState<string | null>(null);

  // TOTP verification state
  const [totpRequired, setTotpRequired] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [totpLoading, setTotpLoading] = useState(false);
  const [totpError, setTotpError] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [pendingPassword, setPendingPassword] = useState('');
  // Whether the pending 2FA is email-OTP (true) or TOTP authenticator app (false)
  const [is2FAEmail, setIs2FAEmail] = useState(false);
  // Persistent error shown when email OTP delivery fails (so it's not lost if the toast auto-dismisses)
  const [emailOtpUnavailable, setEmailOtpUnavailable] = useState(false);

  useEffect(() => {
    // Check for logout reason in URL
    const params = new URLSearchParams(window.location.search);
    const reason = params.get('reason');
    if (reason) {
      if (reason === 'inactivity') {
        setLogoutReason('You were logged out due to inactivity. Please log in again.');
      } else if (reason === 'session_expired') {
        setLogoutReason('Your session expired. Please log in again.');
      }
      // Clear the URL parameter
      window.history.replaceState({}, '', '/login');
    }
  }, []);

  useEffect(() => {
    if (!sessionLoading && user && !totpRequired) {
      startTransition(() => {
        const destination = getRoleDashboardPath(user.role);
        navigate(destination, { replace: true });
      });
    }
  }, [user, sessionLoading, navigate, totpRequired]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setEmailOtpUnavailable(false);
    try {
      // 2FA is temporarily disabled platform-wide.
      await login(email, password);
    } catch (_) {}
  };

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpLoading(true);
    setTotpError('');
    try {
      if (is2FAEmail) {
        // Email OTP verification
        await api('/auth/2fa/verify-code', {
          method: 'POST',
          body: { email: pendingEmail, code: totpCode },
        });
      } else {
        // TOTP authenticator app verification
        await api('/auth/totp/verify-login', {
          method: 'POST',
          body: { email: pendingEmail, code: totpCode },
        });
      }
      // Code is valid — complete the password login
      const savedPassword = pendingPassword;
      setTotpRequired(false);
      setPendingPassword('');
      await login(pendingEmail, savedPassword);
    } catch (err: any) {
      setTotpError(err.message || 'Invalid code. Please try again.');
    } finally {
      setTotpLoading(false);
    }
  };

  const handleResendEmailCode = async () => {
    try {
      await api('/auth/2fa/send-code', { method: 'POST', body: { email: pendingEmail } });
      toast.success('New verification code sent to your email');
    } catch {
      toast.error('Failed to resend code. Please try again.');
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetLoading(true);
    try {
      await api('/auth/forgot-password', {
        method: 'POST',
        body: { email: resetEmail },
      });
      setResetSuccess(true);
    } catch (error) {
      toast.error('Failed to send reset email. Please try again.');
    } finally {
      setResetLoading(false);
    }
  };

  if (sessionLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={blumeGradientStyle()}>
        <Loader2 className="w-8 h-8 animate-spin text-white" />
      </div>
    );
  }

  // 2FA verification screen (handles both email OTP and TOTP authenticator)
  if (totpRequired) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4" style={blumeGradientStyle()}>
        <div className="w-full max-w-md">
          <Card className="border border-slate-200/80 bg-white shadow-xl shadow-slate-900/5 rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <CardHeader className="text-center pb-2 pt-8">
              <div className="flex justify-center mb-4">
                <img src={logoImage} alt="Blumebyte" className="h-12 hr-auth-logo" />
              </div>
              <div className="flex justify-center mb-2">
                <div className="rounded-full bg-blue-100 p-3">
                  <Smartphone className="h-8 w-8 text-blue-600" />
                </div>
              </div>
              <p className="font-semibold text-gray-900 mt-1">Two-Factor Authentication</p>
              <p className="text-sm text-gray-500">
                {is2FAEmail
                  ? `Enter the 6-digit code sent to ${pendingEmail}`
                  : 'Open your authenticator app and enter the 6-digit code for Blumebyte HR.'}
              </p>
              {is2FAEmail && (
                <p className="text-xs text-amber-600 mt-1">
                  Don't see the email? Check your spam or junk folder.
                </p>
              )}
            </CardHeader>
            <CardContent className="pt-4 pb-8 px-8">
              <form onSubmit={handleTotpSubmit} className="space-y-4">
                {totpError && (
                  <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg">
                    <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
                    <p className="text-sm text-red-700">{totpError}</p>
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="totp-code">{is2FAEmail ? 'Email Verification Code' : 'Authenticator Code'}</Label>
                  <Input
                    id="totp-code"
                    type="text"
                    inputMode="numeric"
                    placeholder="000000"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    maxLength={6}
                    className="text-center text-2xl font-mono tracking-widest"
                    disabled={totpLoading}
                    autoFocus
                    required
                  />
                </div>
                <Button
                  type="submit"
                  className="w-full text-primary-foreground"
                  style={{ backgroundColor: BLUMEBYTE_COLOR }}
                  disabled={totpLoading || totpCode.length !== 6}
                >
                  {totpLoading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                  Verify &amp; Sign In
                </Button>
                {is2FAEmail && (
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={handleResendEmailCode}
                      className="text-xs text-blue-600 hover:text-blue-800 transition-colors"
                    >
                      Resend code
                    </button>
                  </div>
                )}
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => { setTotpRequired(false); setTotpCode(''); setTotpError(''); setPendingPassword(''); setPendingEmail(''); setIs2FAEmail(false); }}
                    className="text-xs text-gray-500 hover:text-black transition-colors"
                  >
                    ← Back to login
                  </button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="min-h-screen grid lg:grid-cols-[minmax(0,1.03fr)_minmax(0,0.97fr)]">
        <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden hr-welcome-banner p-10 xl:p-16 text-white" aria-label="About BlumeByte HR">
          <div className="absolute -top-40 -right-40 h-96 w-96 rounded-full bg-white/5 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-40 -left-40 h-96 w-96 rounded-full bg-white/5 blur-3xl pointer-events-none" />
          <div className="relative flex items-center gap-3">
            <img src={logoImage} alt="" className="h-11 w-11 rounded-xl bg-white p-2 object-contain" />
            <span className="text-xl font-semibold tracking-tight">BlumeByte <span className="font-normal text-neutral-300">HR</span></span>
          </div>
          <div className="relative max-w-xl py-14">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold tracking-wider text-neutral-300 uppercase">Your people, one connected workspace</span>
            <h1 className="mt-8 text-4xl xl:text-5xl font-semibold leading-tight tracking-tight">Less time on admin.<br /><span className="text-neutral-300">More time for people.</span></h1>
            <p className="mt-6 max-w-lg text-base leading-7 text-neutral-300">Manage your workforce, leave, attendance, payroll and performance in one secure HR platform.</p><img className="mt-6 w-full h-44 object-cover rounded-xl" src="https://images.unsplash.com/photo-1556761175-b413da4baf72?auto=format&fit=crop&w=1000&q=80" alt="Team meeting in an office" />
            <div className="mt-10 grid grid-cols-2 gap-3 max-w-lg">
              {['Employee records','Leave & attendance','Payroll & payslips','Performance insights'].map(feature => (
                <div key={feature} className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-slate-100">
                  <CheckCircle className="h-4 w-4 flex-shrink-0 text-neutral-300" aria-hidden="true" />{feature}
                </div>
              ))}
            </div>
          </div>
          <div className="relative border-t border-white/15 pt-6 flex items-center justify-between text-sm text-neutral-300"><span>Simplify HR. Empower your team.</span><span>hr.blumebyte.com</span></div>
        </aside>
        <div className="flex min-h-screen items-center justify-center p-5 sm:p-10 xl:p-16">
          <div className="w-full max-w-[440px]">
        <Card className="shadow-2xl border-0">
          <CardHeader className="text-center pb-2 pt-8">
            <div className="flex justify-center mb-4">
              <img src={logoImage} alt="Blumebyte" className="h-12 hr-auth-logo" />
            </div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white mt-4">Welcome back</h2><p className="text-sm text-muted-foreground mt-2">Sign in to your BlumeByte HR workspace</p>
          </CardHeader>
          <CardContent className="pt-4 pb-8 px-8">
            <form onSubmit={handleSubmit} className="space-y-4">
              {logoutReason && (
                <Alert className="bg-amber-50 border-amber-200">
                  <AlertCircle className="h-4 w-4 text-amber-600" />
                  <AlertDescription className="text-amber-800">
                    {logoutReason}
                  </AlertDescription>
                </Alert>
              )}
              {emailOtpUnavailable && (
                <Alert className="bg-orange-50 border-orange-300">
                  <AlertCircle className="h-4 w-4 text-orange-600" />
                  <AlertTitle className="text-orange-800 font-semibold text-sm">Email 2FA unavailable</AlertTitle>
                  <AlertDescription className="text-orange-700 text-xs mt-1">
                    Your account has email two-factor authentication enabled, but the email delivery service is not configured on this server. Please contact your administrator to either configure email delivery or switch to an authenticator app (TOTP).
                  </AlertDescription>
                </Alert>
              )}
              {loginError && (
                <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg">
                  <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
                  <p className="text-sm text-red-700">{loginError}</p>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setForgotPasswordOpen(true);
                      setResetEmail(email);
                      setResetSuccess(false);
                    }}
                    className="text-xs text-gray-500 hover:text-black transition-colors"
                  >
                    Forgot password?
                  </button>
                </div>
              </div>
              <Button type="submit" className="w-full text-primary-foreground" style={{ backgroundColor: BLUMEBYTE_COLOR }} disabled={loginLoading}>
                {loginLoading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                Sign In
              </Button>
            </form>
            
            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-gray-300"></div>
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-white px-2 text-gray-500">Or continue with</span>
              </div>
            </div>

            <OAuthButtons mode="login" disabled={loginLoading} />
            
            <p className="text-center text-xs text-gray-400 mt-6">
              New to Blumebyte?{' '}
              <button
                type="button"
                onClick={() => {
                  startTransition(() => {
                    navigate('/');
                  });
                }}
                className="text-black hover:underline font-medium"
              >
                Create a company account
              </button>
            </p>
          </CardContent>
        </Card>
          </div>
        </div>
      </div>

      {/* Forgot Password Dialog */}
      <Dialog open={forgotPasswordOpen} onOpenChange={setForgotPasswordOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Forgot Password</DialogTitle>
            <DialogDescription>
              Enter your email to receive a password reset link.
            </DialogDescription>
          </DialogHeader>
          
          {resetSuccess ? (
            <Alert className="bg-green-50 border-green-200">
              <CheckCircle className="h-5 w-5 text-green-600" />
              <AlertTitle className="text-green-800">Check Your Email</AlertTitle>
              <AlertDescription className="text-green-700">
                <div className="space-y-2">
                  <p>If an account with <strong>{resetEmail}</strong> exists, a password reset link has been sent to that address.</p>
                  <p className="text-xs text-green-600">⏰ The link will expire in 1 hour. Please also check your spam folder.</p>
                </div>
              </AlertDescription>
            </Alert>
          ) : (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="resetEmail">Email</Label>
                <Input
                  id="resetEmail"
                  type="email"
                  placeholder="you@company.com"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setForgotPasswordOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" className="text-primary-foreground" style={{ backgroundColor: BLUMEBYTE_COLOR }} disabled={resetLoading}>
                  {resetLoading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                  Send Reset Link
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default LoginPage;
