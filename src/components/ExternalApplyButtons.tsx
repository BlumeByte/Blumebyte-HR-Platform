import React, { useState } from 'react';
import { Link } from 'react-router';
import { Check, Copy, Loader2, Mail, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import {
  buildApplyMailto,
  getUnlockedJobContact,
  loadApplicantProfile,
  unlockJobContact,
  type PublicHiring,
  type UnlockedJobContact,
} from '../lib/public-hiring';

/**
 * Apply flow for jobs shared by the Blumebyte team. Applicants stay on the
 * site: they fill in a short form, and then see the employer's application
 * email and instructions so they can send their CV.
 */

// The dialog is portalled outside `.bb-site`, so it carries its own button styles.
const BTN = 'inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f0c35a] disabled:opacity-60 disabled:cursor-not-allowed';
const BTN_PRIMARY = `${BTN} bg-[#1f3d31] text-white hover:bg-[#2a5242] dark:bg-[#6fb383] dark:text-[#10201a] dark:hover:bg-[#82c495]`;
const BTN_SECONDARY = `${BTN} border border-[#1f3d31] text-[#1f3d31] hover:bg-[#1f3d31]/5 dark:border-slate-500 dark:text-slate-100 dark:hover:bg-white/5`;
const INPUT = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#3d7a4f] focus:outline-none focus:ring-2 focus:ring-[#3d7a4f]/25 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';

export const JOB_ALERTS_CONSENT_TEXT =
  'I agree that Blumebyte may email, call or text me about job openings, career tips and offers from Blumebyte and its partners. I can unsubscribe at any time.';

export function ExternalApplyButtons({ job, size = 'sm', className = '', single = false }: { job: PublicHiring; size?: 'sm' | 'lg'; className?: string; single?: boolean }) {
  const [open, setOpen] = useState(false);
  const unlocked = getUnlockedJobContact(job.id);
  const btn = size === 'sm' ? 'bb-btn-sm flex-1' : '';
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      <button type="button" onClick={() => setOpen(true)} className={`bb-btn bb-btn-primary ${btn}`}>
        <Mail className="h-4 w-4" aria-hidden="true" />
        {unlocked ? (single ? 'How to apply' : 'Show application email') : single ? 'Apply' : 'Apply for this job'}
      </button>
      <ApplyDialog job={job} open={open} onOpenChange={setOpen} />
    </div>
  );
}

function ApplyDialog({ job, open, onOpenChange }: { job: PublicHiring; open: boolean; onOpenChange: (open: boolean) => void }) {
  const saved = loadApplicantProfile();
  const [contact, setContact] = useState<UnlockedJobContact | null>(() => getUnlockedJobContact(job.id));
  const [fullName, setFullName] = useState(saved.fullName || '');
  const [email, setEmail] = useState(saved.email || '');
  const [phone, setPhone] = useState(saved.phone || '');
  const [location, setLocation] = useState(saved.location || '');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!termsAccepted || !marketingConsent) {
      setError('Please tick both boxes to see the application email.');
      return;
    }
    setBusy(true);
    try {
      const result = await unlockJobContact(job.id, {
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        location: location.trim(),
        termsAccepted,
        marketingConsent,
        consentText: JOB_ALERTS_CONSENT_TEXT,
      });
      setContact(result);
    } catch (e: any) {
      setError(e?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!contact) return;
    try {
      await navigator.clipboard.writeText(contact.applyEmail);
      setCopied(true);
      toast.success('Email copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Could not copy. Select the email and copy it manually.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{contact ? 'Send your application' : 'Apply for this job'}</DialogTitle>
          <DialogDescription>
            {job.roleTitle}
            {job.companyName ? ` · ${job.companyName}` : ''}
          </DialogDescription>
        </DialogHeader>

        {contact ? (
          <div className="space-y-4 text-sm">
            <p className="text-slate-600 dark:text-slate-300">
              This employer takes applications by email. Send your CV and a short cover letter to:
            </p>
            <div className="flex items-center gap-2 rounded-xl border border-[#3d7a4f]/40 bg-[#3d7a4f]/5 p-3">
              <span className="min-w-0 flex-1 break-all font-semibold text-slate-900 dark:text-slate-100" translate="no">{contact.applyEmail}</span>
              <button type="button" onClick={copy} className="shrink-0 rounded-lg p-2 text-[#1f3d31] hover:bg-[#1f3d31]/10 dark:text-[#6fb383]" aria-label="Copy email address">
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            {contact.applyInstructions && (
              <div>
                <p className="mb-1 font-medium text-slate-900 dark:text-slate-100">Employer's instructions</p>
                <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 leading-relaxed text-slate-700 dark:bg-slate-800 dark:text-slate-300">{contact.applyInstructions}</p>
              </div>
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Put the job title in the subject line. Never pay anyone to apply for a job or to get an interview.
            </p>
            <div className="flex flex-wrap gap-2">
              <a href={buildApplyMailto({ applyEmail: contact.applyEmail, roleTitle: job.roleTitle })} className={`${BTN_PRIMARY} flex-1`}>
                <Mail className="h-4 w-4" /> Open my email app
              </a>
              <button type="button" onClick={() => onOpenChange(false)} className={`${BTN_SECONDARY} flex-1`}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3 text-sm" noValidate>
            <p className="text-slate-600 dark:text-slate-300">
              Fill in your details to see the employer's application email and instructions.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 sm:col-span-2">
                <span className="font-medium text-slate-800 dark:text-slate-200">Full name *</span>
                <input className={INPUT} value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" required />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-800 dark:text-slate-200">Email *</span>
                <input className={INPUT} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-800 dark:text-slate-200">Phone</span>
                <input className={INPUT} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="Optional" />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="font-medium text-slate-800 dark:text-slate-200">Town or city</span>
                <input className={INPUT} value={location} onChange={(e) => setLocation(e.target.value)} autoComplete="address-level2" placeholder="Optional" />
              </label>
            </div>
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#3d7a4f]" checked={marketingConsent} onChange={(e) => setMarketingConsent(e.target.checked)} />
              <span className="text-slate-700 dark:text-slate-300">{JOB_ALERTS_CONSENT_TEXT}</span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#3d7a4f]" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} />
              <span className="text-slate-700 dark:text-slate-300">
                I accept the{' '}
                <Link to="/terms-conditions" target="_blank" className="underline underline-offset-2">Terms</Link> and{' '}
                <Link to="/privacy-policy" target="_blank" className="underline underline-offset-2">Privacy Policy</Link>.
              </span>
            </label>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-2.5 text-red-700 dark:bg-red-950/40 dark:text-red-300">{error}</p>}
            <button type="submit" disabled={busy} className={`${BTN_PRIMARY} w-full`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              {busy ? 'Please wait…' : 'Show application email'}
            </button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function SharedJobNote({ job }: { job: PublicHiring }) {
  return (
    <p className="text-xs bb-muted">
      Shared by Blumebyte{job.sourceName ? ` · via ${job.sourceName}` : ''}. Never pay anyone to apply for a job.
    </p>
  );
}
