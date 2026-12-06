import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle, Building2, CheckCircle, Database, KeyRound, Loader2, Lock, MessageSquare, Send, Sparkles, UserCheck, UserX,
} from 'lucide-react';
import { api } from '../../lib/api-client';
import { confirmAction } from '../../lib/confirm-dialog';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Textarea } from '../ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';

export interface SavedReply { id: string; title: string; body: string }

const AGENT_ROLES = ['customer_care', 'developer'];

export function timeAgo(iso?: string) {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '';
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function fill(template: string, ctx: any) {
  const first = String(ctx?.requester?.name || '').split(' ')[0] || 'there';
  return template
    .replace(/\{name\}/g, first)
    .replace(/\{email\}/g, ctx?.requester?.email || 'your email address')
    .replace(/\{company\}/g, ctx?.company?.name || 'your company');
}

interface Props {
  ticketId: string | null;
  getToken: () => Promise<string | null>;
  savedReplies: SavedReply[];
  onClose: () => void;
  onChanged: () => void;
  onOpenTenantData: (tenant: { id: string; name?: string }) => void;
}

export function TicketWorkspace({ ticketId, getToken, savedReplies, onClose, onChanged, onOpenTenantData }: Props) {
  const [ticket, setTicket] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [context, setContext] = useState<any>(null);
  const [draft, setDraft] = useState('');
  const [internal, setInternal] = useState(false);
  const [sending, setSending] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!ticketId) return;
    const token = await getToken();
    if (!token) return;
    try {
      const data = await api(`/care/tickets/${ticketId}`, { token });
      setTicket(data);
      setMessages(Array.isArray(data?.comments) ? data.comments : []);
      if (data?.context) setContext(data.context);
    } catch (e: any) {
      toast.error(e.message || 'Could not open ticket');
      onClose();
    }
  }, [ticketId, getToken]);

  useEffect(() => {
    setTicket(null); setMessages([]); setContext(null); setDraft(''); setInternal(false);
    if (!ticketId) return;
    load();
    const t = window.setInterval(load, 10000); // live: pick up customer replies
    return () => window.clearInterval(t);
  }, [ticketId, load]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages.length]);

  const closed = ticket && (['resolved', 'closed'].includes(ticket.status) || ticket.chatClosed === true);

  const send = async () => {
    const text = draft.trim();
    if (!text || !ticketId) return;
    setSending(true);
    try {
      const token = await getToken();
      const res = await api(`/care/tickets/${ticketId}/comment`, { method: 'POST', token, body: { comment: text, internal } });
      setDraft('');
      // Show it straight away; the reload below fills in anything else that changed.
      if (res?.comment?.id) setMessages((prev) => (prev.some((m) => m.id === res.comment.id) ? prev : [...prev, res.comment]));
      toast.success(internal ? 'Internal note added' : 'Reply sent to the customer');
      await load();
      onChanged();
    } catch (e: any) {
      toast.error(e.message || 'Could not send');
    } finally {
      setSending(false);
    }
  };

  const suggest = async () => {
    if (!ticketId) return;
    setSuggesting(true);
    try {
      const token = await getToken();
      const res = await api(`/care/tickets/${ticketId}/suggest-reply`, { method: 'POST', token, body: {} });
      if (res?.suggestion) {
        setInternal(false);
        setDraft(res.suggestion);
        toast.success('Draft added — check it before sending');
      }
    } catch (e: any) {
      toast.error(e.message || 'Could not suggest a reply');
    } finally {
      setSuggesting(false);
    }
  };

  const act = async (kind: 'escalate' | 'resolve') => {
    if (!ticketId) return;
    if (kind === 'resolve' && !(await confirmAction('Mark this ticket as resolved? The customer\'s chat will close and they\'ll be asked to rate the help.', { confirmLabel: 'Resolve' }))) return;
    setBusy(kind);
    try {
      const token = await getToken();
      await api(`/care/tickets/${ticketId}/${kind}`, { method: 'POST', token, body: {} });
      toast.success(kind === 'resolve' ? 'Ticket resolved' : 'Escalated to the developer team');
      await load();
      onChanged();
    } catch (e: any) {
      toast.error(e.message || `Could not ${kind}`);
    } finally {
      setBusy(null);
    }
  };

  const sendReset = async () => {
    const email = context?.requester?.email;
    if (!email) return;
    if (!(await confirmAction(`Email a password reset link to ${email}?`, { confirmLabel: 'Send link' }))) return;
    setBusy('reset');
    try {
      const token = await getToken();
      const res = await api('/care/reset-password', { method: 'POST', token, body: { email } });
      toast.success(res?.message || 'Password reset email sent');
      const tmpl = savedReplies.find((r) => r.id === 'password-reset');
      if (tmpl && !draft.trim()) { setInternal(false); setDraft(fill(tmpl.body, context)); }
    } catch (e: any) {
      toast.error(e.message || 'Could not send the reset email');
    } finally {
      setBusy(null);
    }
  };

  const setUserStatus = async (status: 'active' | 'inactive') => {
    const r = context?.requester;
    const tenantId = ticket?.tenantId;
    if (!r?.id || !tenantId) return;
    const verb = status === 'active' ? 'Reactivate' : 'Suspend';
    if (!(await confirmAction(`${verb} ${r.name || r.email}'s account?${status === 'inactive' ? ' They won\'t be able to sign in until reactivated.' : ''}`, { confirmLabel: verb, destructive: status === 'inactive' }))) return;
    setBusy('status');
    try {
      const token = await getToken();
      await api(`/care/tenant/${tenantId}/users/${r.id}`, { method: 'PUT', token, body: { status } });
      toast.success(`${r.name || r.email} is now ${status === 'active' ? 'active' : 'suspended'}`);
      setContext((prev: any) => ({ ...prev, requester: { ...prev.requester, status } }));
    } catch (e: any) {
      toast.error(e.message || 'Could not update the account');
    } finally {
      setBusy(null);
    }
  };

  const requester = context?.requester;
  const company = context?.company;
  const sub = context?.subscription;

  return (
    <Dialog open={!!ticketId} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="flex max-w-5xl flex-col gap-3 sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="pr-6 text-base leading-snug">
            <span className="mb-0.5 block text-xs font-normal text-muted-foreground">{ticket?.tenantName || company?.name || ''}</span>
            {ticket?.subject || 'Loading…'}
          </DialogTitle>
          {ticket && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {ticket.issueType && <Badge variant="outline">{String(ticket.issueType).replace(/_/g, ' ')}</Badge>}
              <Badge variant={['critical', 'high'].includes(ticket.priority) ? 'destructive' : 'secondary'}>{ticket.priority || 'medium'}</Badge>
              <Badge variant={ticket.status === 'resolved' ? 'default' : ticket.status === 'escalated' ? 'destructive' : 'secondary'}>{ticket.status}</Badge>
              {ticket.awaiting === 'agent' && !closed && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Needs your reply</Badge>}
              <span className="text-xs text-muted-foreground">Opened {timeAgo(ticket.createdAt)}</span>
            </div>
          )}
        </DialogHeader>

        <div className="grid min-h-0 gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
          {/* Conversation */}
          <div className="flex min-w-0 flex-col gap-3">
            <div className="min-h-[180px] space-y-2.5 overflow-y-auto rounded-lg border bg-muted/30 p-3" style={{ maxHeight: '46vh' }}>
              {!ticket ? (
                <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
              ) : messages.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">No messages yet.</p>
              ) : messages.map((m) => {
                const mine = AGENT_ROLES.includes(m.authorRole);
                if (m.internal) {
                  return (
                    <div key={m.id} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                      <p className="mb-0.5 flex items-center gap-1 text-[11px] font-medium opacity-80"><Lock className="h-3 w-3" />Internal note · {m.authorName || m.authorEmail} · {timeAgo(m.createdAt)}</p>
                      <p className="whitespace-pre-wrap break-words">{m.comment}</p>
                    </div>
                  );
                }
                return (
                  <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${mine ? 'bg-primary text-primary-foreground' : 'border bg-card'}`}>
                      <p className="mb-0.5 text-[11px] font-medium opacity-70">{mine ? (m.authorName || 'Support') : (m.authorName || m.authorEmail || 'Customer')}</p>
                      <p className="whitespace-pre-wrap break-words">{m.comment}</p>
                      <p className="mt-0.5 text-right text-[10px] opacity-60">{m.createdAt ? new Date(m.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : ''}</p>
                    </div>
                  </div>
                );
              })}
              <div ref={endRef} />
            </div>

            {ticket && (
              <div className={`space-y-2 rounded-lg border p-2.5 ${internal ? 'border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/30' : ''}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-md border p-0.5 text-xs" role="tablist" aria-label="Message type">
                    <button type="button" role="tab" aria-selected={!internal} disabled={!!closed} onClick={() => setInternal(false)} className={`rounded px-2.5 py-1 ${!internal ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>Reply to customer</button>
                    <button type="button" role="tab" aria-selected={internal} onClick={() => setInternal(true)} className={`rounded px-2.5 py-1 ${internal ? 'bg-amber-500 text-white' : 'text-muted-foreground'}`}>Internal note</button>
                  </div>
                  {savedReplies.length > 0 && !internal && (
                    <Select value="" onValueChange={(id) => { const r = savedReplies.find((x) => x.id === id); if (r) setDraft((d) => (d.trim() ? `${d.trim()}\n\n` : '') + fill(r.body, context)); }}>
                      <SelectTrigger className="h-8 w-[170px] text-xs"><SelectValue placeholder="Insert saved reply" /></SelectTrigger>
                      <SelectContent>{savedReplies.map((r) => <SelectItem key={r.id} value={r.id}>{r.title}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                  {!internal && !closed && (
                    <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={suggest} disabled={suggesting}>
                      {suggesting ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1 h-3.5 w-3.5" />}Suggest reply
                    </Button>
                  )}
                </div>
                {closed && !internal ? (
                  <p className="px-1 py-2 text-sm text-muted-foreground">This ticket is resolved, so the customer's chat is closed. You can still add internal notes.</p>
                ) : (
                  <>
                    <Textarea
                      rows={4}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}
                      placeholder={internal ? 'Note for the support team — the customer won\'t see this' : 'Write a reply to the customer… (Ctrl+Enter to send)'}
                      className="bg-background text-sm"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">{internal ? 'Only support agents and developers see internal notes.' : 'The customer gets this in their chat, notifications and email.'}</p>
                      <Button size="sm" onClick={send} disabled={sending || !draft.trim()} className={internal ? 'bg-amber-500 text-white hover:bg-amber-600' : ''}>
                        {sending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}{internal ? 'Add note' : 'Send reply'}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Customer context + fixes */}
          <aside className="space-y-3 text-sm">
            <section className="rounded-lg border p-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Customer</h3>
              {!context ? (
                <p className="text-muted-foreground">{ticket ? 'No account details found.' : 'Loading…'}</p>
              ) : requester ? (
                <div className="space-y-1">
                  <p className="font-medium">{requester.name || requester.email}</p>
                  <p className="break-all text-xs text-muted-foreground">{requester.email}</p>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {requester.role && <Badge variant="outline">{requester.role}</Badge>}
                    {requester.status && <Badge variant={requester.status === 'active' ? 'default' : 'secondary'}>{requester.status}</Badge>}
                    {requester.mustChangePassword && <Badge variant="secondary">must change password</Badge>}
                  </div>
                  {(requester.jobTitle || requester.department) && <p className="text-xs text-muted-foreground">{[requester.jobTitle, requester.department].filter(Boolean).join(' · ')}</p>}
                  {requester.lastLoginAt && <p className="text-xs text-muted-foreground">Last sign-in {timeAgo(requester.lastLoginAt)}</p>}
                  <div className="grid gap-1.5 pt-2">
                    <Button size="sm" variant="outline" className="justify-start" onClick={sendReset} disabled={busy === 'reset'}>
                      {busy === 'reset' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <KeyRound className="mr-1.5 h-3.5 w-3.5" />}Email password reset
                    </Button>
                    {requester.id && requester.status && (requester.status === 'active' ? (
                      <Button size="sm" variant="outline" className="justify-start text-red-600 hover:text-red-700" onClick={() => setUserStatus('inactive')} disabled={busy === 'status'}>
                        <UserX className="mr-1.5 h-3.5 w-3.5" />Suspend account
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" className="justify-start text-green-700" onClick={() => setUserStatus('active')} disabled={busy === 'status'}>
                        <UserCheck className="mr-1.5 h-3.5 w-3.5" />Reactivate account
                      </Button>
                    ))}
                  </div>
                </div>
              ) : <p className="text-muted-foreground">Requester not found in this company.</p>}
            </section>

            {company && (
              <section className="rounded-lg border p-3">
                <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Building2 className="h-3.5 w-3.5" />Company</h3>
                <p className="font-medium">{company.name}</p>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                  <dt className="text-muted-foreground">Status</dt><dd>{company.status}</dd>
                  {company.industry && (<><dt className="text-muted-foreground">Industry</dt><dd>{company.industry}</dd></>)}
                  <dt className="text-muted-foreground">Users</dt><dd>{context.users?.active ?? 0} active of {context.users?.total ?? 0}</dd>
                  {sub && (<>
                    {sub.plan && (<><dt className="text-muted-foreground">Plan</dt><dd>{sub.plan}</dd></>)}
                    {sub.status && (<><dt className="text-muted-foreground">Billing</dt><dd>{sub.status}</dd></>)}
                    {sub.purchasedLicenses != null && (<><dt className="text-muted-foreground">Licences</dt><dd>{sub.usedLicenses ?? '?'} used of {sub.purchasedLicenses}</dd></>)}
                    {sub.endsAt && (<><dt className="text-muted-foreground">Renews</dt><dd>{new Date(sub.endsAt).toLocaleDateString()}</dd></>)}
                  </>)}
                </dl>
                {sub?.purchasedLicenses != null && sub.usedLicenses != null && sub.usedLicenses >= sub.purchasedLicenses && (
                  <p className="mt-2 flex items-start gap-1 text-xs text-amber-700"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />All licences are in use — new employees can't be added.</p>
                )}
                <Button size="sm" variant="outline" className="mt-2 w-full justify-start" onClick={() => onOpenTenantData({ id: company.id, name: company.name })}>
                  <Database className="mr-1.5 h-3.5 w-3.5" />Open company data
                </Button>
              </section>
            )}

            {context?.recentTickets?.length > 0 && (
              <section className="rounded-lg border p-3">
                <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><MessageSquare className="h-3.5 w-3.5" />Earlier tickets</h3>
                <ul className="space-y-1 text-xs">
                  {context.recentTickets.map((t: any) => (
                    <li key={t.id} className="flex justify-between gap-2"><span className="truncate">{t.subject || t.id}</span><span className="shrink-0 text-muted-foreground">{t.status}</span></li>
                  ))}
                </ul>
              </section>
            )}

            {ticket && !closed && (
              <div className="grid gap-1.5">
                {ticket.status !== 'escalated' && (
                  <Button size="sm" variant="outline" className="justify-start text-orange-600" onClick={() => act('escalate')} disabled={!!busy}>
                    <AlertTriangle className="mr-1.5 h-3.5 w-3.5" />Escalate to developers
                  </Button>
                )}
                <Button size="sm" className="justify-start bg-green-600 text-white hover:bg-green-700" onClick={() => act('resolve')} disabled={!!busy}>
                  <CheckCircle className="mr-1.5 h-3.5 w-3.5" />Mark resolved
                </Button>
              </div>
            )}
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  );
}
