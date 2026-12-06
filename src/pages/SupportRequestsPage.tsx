import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ArrowLeft, CheckCircle2, LifeBuoy, Loader2, MessageSquare, Plus, Send, Star } from 'lucide-react';
import { api } from '../lib/api-client';
import { useAuth } from '../lib/auth-context';
import { getRoleDashboardPath } from '../lib/role-utils';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { Card, CardContent } from '../components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';

interface SupportTicket {
  id: string;
  subject: string;
  description: string;
  issueType: string;
  priority: string;
  status: string;
  awaiting: string;
  agentName: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string;
  rating: number | null;
}

interface SupportMessage {
  id: string;
  fromSupport: boolean;
  authorName: string;
  comment: string;
  createdAt: string;
}

const ISSUE_TYPES = [
  { value: 'question', label: 'A question about using Blumebyte' },
  { value: 'login', label: 'Signing in or my account' },
  { value: 'bug', label: 'Something is broken' },
  { value: 'data', label: 'Wrong or missing data' },
  { value: 'billing', label: 'Billing or licences' },
  { value: 'feature_request', label: 'An idea or request' },
  { value: 'other', label: 'Something else' },
];

const isClosed = (s: string) => ['resolved', 'closed'].includes(s);

function statusLabel(t: SupportTicket) {
  if (isClosed(t.status)) return { text: 'Resolved', cls: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200' };
  if (t.awaiting === 'customer') return { text: 'Support replied', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200' };
  if (t.status === 'queued') return { text: 'Waiting for an agent', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200' };
  return { text: 'With support', cls: 'bg-gray-100 text-gray-700 dark:bg-slate-800 dark:text-slate-200' };
}

function when(iso: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export default function SupportRequestsPage() {
  const { user, accessToken } = useAuth();
  const [params, setParams] = useSearchParams();
  const openId = params.get('ticket');
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(params.get('new') === '1');

  const load = useCallback(async () => {
    if (!accessToken) return;
    try {
      const data = await api('/my/support-tickets', { token: accessToken });
      setTickets(Array.isArray(data) ? data : []);
    } catch (e: any) {
      toast.error(e.message || 'Could not load your requests');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => { load(); }, [load]);

  const openTicket = (id: string | null) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set('ticket', id); else next.delete('ticket');
      next.delete('new');
      return next;
    });
  };

  const open = tickets.filter((t) => !isClosed(t.status));
  const closed = tickets.filter((t) => isClosed(t.status));

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-8">
      <Link to={getRoleDashboardPath(user?.role)} className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Back to dashboard
      </Link>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <LifeBuoy className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">Support requests</h1>
            <p className="text-sm text-muted-foreground">Ask the Blumebyte support team for help and follow their replies here.</p>
          </div>
        </div>
        <Button onClick={() => setNewOpen(true)}><Plus className="mr-1 h-4 w-4" />New request</Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>
      ) : tickets.length === 0 ? (
        <Card>
          <CardContent className="py-14 text-center">
            <MessageSquare className="mx-auto mb-3 h-10 w-10 text-muted-foreground/60" />
            <p className="font-medium">No support requests yet</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">If something isn't working or you're not sure how to do something, send us a request and an agent will reply here.</p>
            <Button className="mt-5" onClick={() => setNewOpen(true)}><Plus className="mr-1 h-4 w-4" />New request</Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {[{ title: 'Open', list: open }, { title: 'Resolved', list: closed }].map(({ title, list }) => list.length > 0 && (
            <section key={title}>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
              <div className="space-y-2">
                {list.map((t) => {
                  const s = statusLabel(t);
                  return (
                    <button
                      key={t.id}
                      onClick={() => openTicket(t.id)}
                      className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-card p-4 text-left transition hover:border-primary/40 hover:shadow-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{t.subject}</p>
                        <p className="text-xs text-muted-foreground">Updated {when(t.updatedAt || t.createdAt)}</p>
                      </div>
                      <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${s.cls}`}>{s.text}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <NewRequestDialog
        open={newOpen}
        onOpenChange={(v) => { setNewOpen(v); if (!v && params.get('new')) openTicket(openId); }}
        onCreated={(t) => { setTickets((prev) => [t, ...prev]); setNewOpen(false); openTicket(t.id); }}
      />
      <TicketDialog ticketId={openId} onClose={() => openTicket(null)} onChanged={load} />
    </div>
  );
}

function NewRequestDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (t: SupportTicket) => void }) {
  const { accessToken } = useAuth();
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [issueType, setIssueType] = useState('question');
  const [priority, setPriority] = useState('medium');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!subject.trim() || !description.trim()) { toast.error('Add a subject and describe the problem.'); return; }
    setSaving(true);
    try {
      const t = await api('/my/support-tickets', { method: 'POST', token: accessToken, body: { subject, description, issueType, priority } });
      toast.success('Request sent. You\'ll get a notification when support replies.');
      setSubject(''); setDescription(''); setIssueType('question'); setPriority('medium');
      onCreated(t);
    } catch (e: any) {
      toast.error(e.message || 'Could not send your request');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>New support request</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="sr-type">What do you need help with?</Label>
            <Select value={issueType} onValueChange={setIssueType}>
              <SelectTrigger id="sr-type"><SelectValue /></SelectTrigger>
              <SelectContent>{ISSUE_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sr-subject">Subject</Label>
            <Input id="sr-subject" value={subject} maxLength={160} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. I can't approve leave requests" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sr-desc">Describe the problem</Label>
            <Textarea id="sr-desc" rows={6} value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)} placeholder="What were you trying to do, what happened, and any error message you saw." />
            <p className="text-xs text-muted-foreground">Never include passwords. Support can see your company's account to investigate.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sr-priority">How urgent is it?</Label>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger id="sr-priority"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low — when you get a chance</SelectItem>
                <SelectItem value="medium">Normal</SelectItem>
                <SelectItem value="high">High — it's blocking my work</SelectItem>
                <SelectItem value="critical">Critical — the whole company is affected</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}Send request</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TicketDialog({ ticketId, onClose, onChanged }: { ticketId: string | null; onClose: () => void; onChanged: () => void }) {
  const { accessToken } = useAuth();
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [rated, setRated] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!ticketId || !accessToken) return;
    try {
      const data = await api(`/my/support-tickets/${ticketId}`, { token: accessToken });
      setTicket(data.ticket);
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setRated(!!data.ticket?.rating);
    } catch (e: any) {
      toast.error(e.message || 'Could not open this request');
      onClose();
    }
  }, [ticketId, accessToken]);

  useEffect(() => {
    setTicket(null); setMessages([]); setReply(''); setRating(0); setFeedback('');
    if (!ticketId) return;
    load();
    const t = window.setInterval(load, 15000); // pick up new support replies while open
    return () => window.clearInterval(t);
  }, [ticketId, load]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages.length]);

  const send = async () => {
    const text = reply.trim();
    if (!text || !ticketId) return;
    setSending(true);
    try {
      const res = await api(`/my/support-tickets/${ticketId}/reply`, { method: 'POST', token: accessToken, body: { message: text } });
      setMessages((prev) => [...prev, res.message]);
      setReply('');
      onChanged();
    } catch (e: any) {
      toast.error(e.message || 'Could not send');
    } finally {
      setSending(false);
    }
  };

  const rate = async () => {
    if (!rating || !ticketId) return;
    try {
      await api(`/care/tickets/${ticketId}/rating`, { method: 'POST', token: accessToken, body: { rating, feedback } });
      setRated(true);
      toast.success('Thanks for your feedback');
      onChanged();
    } catch (e: any) {
      toast.error(e.message || 'Could not save your rating');
    }
  };

  const closed = ticket ? isClosed(ticket.status) : false;

  return (
    <Dialog open={!!ticketId} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="flex max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle className="pr-6 text-base leading-snug">{ticket?.subject || 'Loading…'}</DialogTitle>
          {ticket && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
              <span className={`rounded-full px-2 py-0.5 font-medium ${statusLabel(ticket).cls}`}>{statusLabel(ticket).text}</span>
              <span>Opened {when(ticket.createdAt)}</span>
              {ticket.agentName && <span>· Agent: {ticket.agentName}</span>}
            </div>
          )}
        </DialogHeader>

        <div className="min-h-[160px] flex-1 space-y-3 overflow-y-auto rounded-lg border bg-muted/30 p-3" style={{ maxHeight: '50vh' }}>
          {!ticket ? (
            <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : messages.map((m) => (
            <div key={m.id} className={`flex ${m.fromSupport ? 'justify-start' : 'justify-end'}`}>
              <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${m.fromSupport ? 'border bg-card' : 'bg-primary text-primary-foreground'}`}>
                <p className="mb-0.5 text-[11px] font-medium opacity-70">{m.fromSupport ? m.authorName : 'You'}</p>
                <p className="whitespace-pre-wrap break-words">{m.comment}</p>
                <p className="mt-1 text-right text-[10px] opacity-60">{when(m.createdAt)}</p>
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>

        {ticket && !closed && (
          <div className="space-y-2">
            <Textarea
              rows={3}
              value={reply}
              maxLength={5000}
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}
              placeholder="Write a reply… (Ctrl+Enter to send)"
            />
            <div className="flex justify-end">
              <Button onClick={send} disabled={sending || !reply.trim()}>{sending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}Send</Button>
            </div>
          </div>
        )}

        {ticket && closed && (
          <div className="rounded-lg border bg-card p-3">
            {rated ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-green-600" />This request is resolved. Thanks for rating the help you received.</p>
            ) : (
              <div className="space-y-2">
                <p className="text-sm font-medium">This request is resolved. How did we do?</p>
                <div className="flex gap-1" role="radiogroup" aria-label="Rating">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => setRating(n)} className="p-1">
                      <Star className={`h-6 w-6 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/40'}`} />
                    </button>
                  ))}
                </div>
                {rating > 0 && (
                  <>
                    <Textarea rows={2} value={feedback} maxLength={1000} onChange={(e) => setFeedback(e.target.value)} placeholder="Anything we could do better? (optional)" />
                    <div className="flex justify-end"><Button size="sm" onClick={rate}>Send rating</Button></div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
