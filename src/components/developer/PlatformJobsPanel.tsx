import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Download, Loader2, Send, Pencil, Plus, RefreshCw, Search, Trash2, Upload, Users } from 'lucide-react';
import { api, invalidateCache } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { invalidatePublicHiringCache } from '../../lib/public-hiring';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Textarea } from '../ui/textarea';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { confirmAction } from '../../lib/confirm-dialog';

const BASE = '/developer/platform-jobs';
const PAGE_SIZE = 20;

interface PlatformJob {
  id: string;
  roleTitle: string;
  companyName: string;
  location: string;
  employmentType: string;
  department: string;
  salaryRange: string;
  description: string;
  requirements: string;
  applyEmail: string;
  applyUrl: string;
  applyInstructions: string;
  deadline: string | null;
  sourceName: string;
  sourceUrl: string;
  createdAt: string;
  expiresAt: string;
  applyClicks: number;
  leads?: number;
  expired: boolean;
  missingEmail?: boolean;
}

interface JobLead {
  id: string;
  jobId: string;
  roleTitle: string;
  companyName: string;
  fullName: string;
  email: string;
  phone: string;
  location: string;
  marketingConsent: boolean;
  createdAt: string;
}

interface Summary { total: number; live: number; expired: number; applyClicks: number; leads?: number; missingEmail?: number }

type FormState = Omit<PlatformJob, 'id' | 'createdAt' | 'expiresAt' | 'applyClicks' | 'leads' | 'expired' | 'missingEmail' | 'deadline'> & { deadline: string };

const EMPTY_FORM: FormState = {
  roleTitle: '', companyName: '', location: '', employmentType: 'Full-time', department: '', salaryRange: '',
  description: '', requirements: '', applyEmail: '', applyUrl: '', applyInstructions: '', deadline: '',
  sourceName: '', sourceUrl: '',
};

const IMPORT_EXAMPLE = `[
  {
    "roleTitle": "Accountant",
    "companyName": "Example Ltd",
    "location": "Accra, Ghana",
    "employmentType": "Full-time",
    "description": "What the role involves…",
    "applyEmail": "careers@example.com",
    "deadline": "2027-01-31",
    "sourceName": "Example Ltd careers page",
    "sourceUrl": "https://example.com/careers/accountant"
  }
]`;

type Filter = 'all' | 'live' | 'expired' | 'no-email' | 'with-applicants';
type Sort = 'newest' | 'deadline' | 'clicks' | 'title';

export function PlatformJobsPanel() {
  const { getToken } = useAuth();
  const [jobs, setJobs] = useState<PlatformJob[]>([]);
  const [summary, setSummary] = useState<Summary>({ total: 0, live: 0, expired: 0, applyClicks: 0 });
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [page, setPage] = useState(1);
  const [companyFilter, setCompanyFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState({ location: '', employmentType: '', department: '', salaryRange: '', deadline: '', sourceName: '', companyName: '' });
  const [bulkBusy, setBulkBusy] = useState(false);

  const [editing, setEditing] = useState<PlatformJob | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ created: number; skipped: number; errors: { row: number; error: string }[] } | null>(null);

  const [leadsOpen, setLeadsOpen] = useState(false);
  const [leads, setLeads] = useState<JobLead[] | null>(null);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [mailSubject, setMailSubject] = useState('');
  const [mailBody, setMailBody] = useState('');
  const [sending, setSending] = useState<'test' | 'all' | null>(null);

  const subscribedCount = useMemo(() => {
    if (!leads) return 0;
    return new Set(leads.filter(l => l.marketingConsent).map(l => l.email.toLowerCase())).size;
  }, [leads]);

  const sendMail = async (test: boolean) => {
    if (!mailSubject.trim() || mailBody.trim().length < 10) {
      toast.error('Add a subject and a message first.');
      return;
    }
    if (!test && !await confirmAction(`Send "${mailSubject.trim()}" to ${subscribedCount} subscribed applicant${subscribedCount === 1 ? '' : 's'}? This can't be undone.`)) return;
    setSending(test ? 'test' : 'all');
    try {
      const token = await getToken();
      const res = await api(`${BASE}/leads/send`, { method: 'POST', body: { subject: mailSubject.trim(), message: mailBody.trim(), test }, token });
      if (test) toast.success('Test email sent to your address');
      else {
        toast.success(`Sent to ${res?.sent ?? 0} applicant${res?.sent === 1 ? '' : 's'}${res?.failed ? ` (${res.failed} failed)` : ''}`);
        setComposeOpen(false);
      }
    } catch (e: any) {
      toast.error(e?.message || 'Could not send the email');
    } finally {
      setSending(null);
    }
  };

  const openLeads = async () => {
    setLeadsOpen(true);
    setLeadsLoading(true);
    try {
      const token = await getToken();
      invalidateCache(`${BASE}/leads`, token);
      const data = await api(`${BASE}/leads`, { token });
      setLeads(Array.isArray(data?.leads) ? data.leads : []);
    } catch (e: any) {
      toast.error('Could not load applicants: ' + (e?.message || ''));
      setLeads([]);
    } finally {
      setLeadsLoading(false);
    }
  };

  const exportLeads = () => {
    if (!leads?.length) return;
    const cols: (keyof JobLead)[] = ['createdAt', 'fullName', 'email', 'phone', 'location', 'roleTitle', 'companyName', 'marketingConsent'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [cols.join(','), ...leads.map(l => cols.map(c => esc(l[c])).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `blumebyte-job-applicants-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const load = useCallback(async () => {
        try {
      const token = await getToken();
      invalidateCache(BASE, token);
      const data = await api(BASE, { token });
      setJobs(Array.isArray(data?.jobs) ? data.jobs : []);
      if (data?.summary) setSummary(data.summary);
      setUnavailable(false);
    } catch (e: any) {
      if (e?.status === 404 || String(e?.message || '').toLowerCase().includes('route not found')) setUnavailable(true);
      else toast.error('Could not load job listings: ' + (e?.message || ''));
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => { load(); }, [load]);

  const afterChange = async () => {
    invalidatePublicHiringCache();
    await load();
  };

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs
      .filter(j => {
        if (filter === 'live') return !j.expired && !j.missingEmail;
        if (filter === 'expired') return j.expired;
        if (filter === 'no-email') return !!j.missingEmail;
        if (filter === 'with-applicants') return (j.leads ?? j.applyClicks) > 0;
        return true;
      })
      .filter(j => !companyFilter || j.companyName === companyFilter)
      .filter(j => !typeFilter || (j.employmentType || '').toLowerCase() === typeFilter.toLowerCase())
      .filter(j => !q || [j.roleTitle, j.companyName, j.location, j.department].some(v => (v || '').toLowerCase().includes(q)))
      .sort((a, b) => {
        if (sort === 'clicks') return (b.leads ?? b.applyClicks) - (a.leads ?? a.applyClicks);
        if (sort === 'title') return a.roleTitle.localeCompare(b.roleTitle);
        if (sort === 'deadline') return Date.parse(a.expiresAt) - Date.parse(b.expiresAt);
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
  }, [jobs, search, filter, sort, companyFilter, typeFilter]);

  const companies = useMemo(() => Array.from(new Set(jobs.map(j => j.companyName).filter(Boolean))).sort((a, b) => a.localeCompare(b)), [jobs]);
  const types = useMemo(() => Array.from(new Set(jobs.map(j => j.employmentType).filter(Boolean))).sort(), [jobs]);

  useEffect(() => { setPage(1); }, [search, filter, sort, companyFilter, typeFilter]);
  // Drop selections that are no longer in the list (deleted or reloaded).
  useEffect(() => {
    setSelected(prev => {
      const ids = new Set(jobs.map(j => j.id));
      const next = new Set([...prev].filter(id => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [jobs]);
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const pageRows = visible.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const toggleOne = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const pageAllSelected = pageRows.length > 0 && pageRows.every(j => selected.has(j.id));
  const togglePage = () => setSelected(prev => {
    const next = new Set(prev);
    if (pageAllSelected) pageRows.forEach(j => next.delete(j.id));
    else pageRows.forEach(j => next.add(j.id));
    return next;
  });
  const selectAllMatching = () => setSelected(new Set(visible.map(j => j.id)));

  const bulkDelete = async () => {
    const ids = [...selected];
    if (!ids.length) return;
    if (!await confirmAction(`Delete ${ids.length} selected listing${ids.length === 1 ? '' : 's'} from the job board? This can't be undone.`)) return;
    setBulkBusy(true);
    try {
      const token = await getToken();
      const res = await api(`${BASE}/bulk`, { method: 'POST', body: { action: 'delete', ids }, token });
      toast.success(`Deleted ${res?.deleted ?? ids.length} listings`);
      setSelected(new Set());
      await afterChange();
    } catch (e: any) {
      toast.error(e?.message || 'Bulk delete failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const bulkUpdate = async () => {
    const ids = [...selected];
    const changes = Object.fromEntries(Object.entries(bulkForm).filter(([, v]) => v.trim()));
    if (!Object.keys(changes).length) {
      toast.error('Fill in at least one field to change.');
      return;
    }
    setBulkBusy(true);
    try {
      const token = await getToken();
      const res = await api(`${BASE}/bulk`, { method: 'POST', body: { action: 'update', ids, changes }, token });
      toast.success(`Updated ${res?.updated ?? 0} listings${res?.errors?.length ? ` (${res.errors.length} skipped)` : ''}`);
      if (res?.errors?.length) toast.error(res.errors.slice(0, 3).join(' · '));
      setBulkOpen(false);
      setBulkForm({ location: '', employmentType: '', department: '', salaryRange: '', deadline: '', sourceName: '', companyName: '' });
      await afterChange();
    } catch (e: any) {
      toast.error(e?.message || 'Bulk edit failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const openCreate = () => { setEditing(null); setForm(EMPTY_FORM); setFormOpen(true); };
  const openEdit = (job: PlatformJob) => {
    setEditing(job);
    setForm({ ...EMPTY_FORM, ...job, deadline: job.deadline || '' });
    setFormOpen(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const token = await getToken();
      const body = { ...form, deadline: form.deadline || null };
      if (editing) await api(`${BASE}/${editing.id}`, { method: 'PUT', body, token });
      else await api(BASE, { method: 'POST', body, token });
      toast.success(editing ? 'Listing updated' : 'Listing posted to the job board');
      setFormOpen(false);
      await afterChange();
    } catch (e: any) {
      toast.error(e?.message || 'Could not save the listing');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (job: PlatformJob) => {
    if (!await confirmAction(`Remove "${job.roleTitle}" at ${job.companyName} from the job board?`)) return;
    try {
      const token = await getToken();
      await api(`${BASE}/${job.id}`, { method: 'DELETE', token });
      toast.success('Listing removed');
      await afterChange();
    } catch (e: any) {
      toast.error(e?.message || 'Could not remove the listing');
    }
  };

  const cleanup = async () => {
    const count = summary.expired + (summary.missingEmail || 0);
    if (!count) return;
    if (!await confirmAction(`Delete ${count} listings that are expired or have no application email? They are already hidden from the job board.`)) return;
    try {
      const token = await getToken();
      const res = await api(`${BASE}/cleanup-expired`, { method: 'POST', body: {}, token });
      toast.success(`Removed ${res?.removed ?? 0} expired listings`);
      await afterChange();
    } catch (e: any) {
      toast.error(e?.message || 'Cleanup failed');
    }
  };

  const loadImportFile = async (file: File | undefined) => {
    if (!file) return;
    setImportText(await file.text());
    setImportResult(null);
  };

  const runImport = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(importText);
    } catch {
      toast.error('That is not valid JSON.');
      return;
    }
    setImporting(true);
    try {
      const token = await getToken();
      const res = await api(`${BASE}/import`, { method: 'POST', body: parsed as any, token });
      setImportResult(res);
      toast.success(`Imported ${res?.created ?? 0} listings`);
      await afterChange();
    } catch (e: any) {
      toast.error(e?.message || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [key]: e.target.value }));

  if (unavailable) {
    return (
      <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
        The job listings service is not live yet. Deploy the latest edge function (<code>npm run deploy:functions</code>) and reload.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground max-w-3xl">
        Listings you post here appear on the public job board for employers that don't use Blumebyte. Every listing needs an
        application email. Applicants stay on Blumebyte: they fill in a short form (name, email, phone, consent to job alerts)
        and then see the employer's email. Their details are saved under Applicants. Listings disappear from the board when their
        deadline passes (or 30 days after posting if there is no deadline).
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'All listings', value: summary.total },
          { label: 'Live on the board', value: summary.live },
          { label: 'Expired (hidden)', value: summary.expired },
          { label: 'Applicants (form filled)', value: summary.leads ?? summary.applyClicks },
        ].map(s => (
          <div key={s.label} className="rounded-lg border bg-card p-4">
            <p className="text-xs text-muted-foreground">{s.label}</p>
            <p className="text-2xl font-semibold mt-1">{s.value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search title, company, location…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select className="h-9 rounded-md border bg-background px-2 text-sm" value={filter} onChange={e => setFilter(e.target.value as Filter)} aria-label="Filter listings">
          <option value="all">All</option>
          <option value="live">Live</option>
          <option value="expired">Expired</option>
          <option value="no-email">No email (hidden)</option>
          <option value="with-applicants">With applicants</option>
        </select>
        <select className="h-9 max-w-[180px] rounded-md border bg-background px-2 text-sm" value={companyFilter} onChange={e => setCompanyFilter(e.target.value)} aria-label="Filter by company">
          <option value="">All companies</option>
          {companies.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="h-9 rounded-md border bg-background px-2 text-sm" value={typeFilter} onChange={e => setTypeFilter(e.target.value)} aria-label="Filter by employment type">
          <option value="">All types</option>
          {types.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="h-9 rounded-md border bg-background px-2 text-sm" value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="Sort listings">
          <option value="newest">Newest</option>
          <option value="deadline">Closing soonest</option>
          <option value="clicks">Most applicants</option>
          <option value="title">Title A–Z</option>
        </select>
        <Button variant="outline" size="sm" onClick={load} aria-label="Refresh"><RefreshCw className="h-3.5 w-3.5" /></Button>
        <div className="ml-auto flex flex-wrap gap-2">
          {(summary.expired > 0 || (summary.missingEmail || 0) > 0) && (
            <Button variant="outline" size="sm" onClick={cleanup}><Trash2 className="h-3.5 w-3.5 mr-1" />Delete expired / no email</Button>
          )}
          <Button variant="outline" size="sm" onClick={openLeads}><Users className="h-3.5 w-3.5 mr-1" />Applicants</Button>
          <Button variant="outline" size="sm" onClick={() => { setImportOpen(true); setImportResult(null); }}>
            <Upload className="h-3.5 w-3.5 mr-1" />Import JSON
          </Button>
          <Button size="sm" onClick={openCreate}><Plus className="h-3.5 w-3.5 mr-1" />Post a job</Button>
        </div>
      </div>

      {selected.size > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 shadow-sm">
          <span className="text-sm font-medium">{selected.size} selected</span>
          {selected.size < visible.length && (
            <button type="button" className="text-sm underline text-muted-foreground" onClick={selectAllMatching}>Select all {visible.length} matching</button>
          )}
          <button type="button" className="text-sm underline text-muted-foreground" onClick={() => setSelected(new Set())}>Clear</button>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setBulkOpen(true)} disabled={bulkBusy}><Pencil className="h-3.5 w-3.5 mr-1" />Edit selected</Button>
            <Button variant="outline" size="sm" onClick={bulkDelete} disabled={bulkBusy} className="text-red-600 hover:text-red-700">
              {bulkBusy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Trash2 className="h-3.5 w-3.5 mr-1" />}Delete selected
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="border rounded-lg overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <input type="checkbox" className="h-4 w-4 accent-[#3d7a4f]" checked={pageAllSelected} onChange={togglePage} aria-label="Select all on this page" />
                </TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Apply via</TableHead>
                <TableHead>Closes</TableHead>
                <TableHead className="text-right">Applicants</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.length === 0 && (
                <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-10">
                  {jobs.length ? 'No listings match.' : 'No listings yet. Post a job or import a JSON file.'}
                </TableCell></TableRow>
              )}
              {pageRows.map(job => (
                <TableRow key={job.id} data-state={selected.has(job.id) ? 'selected' : undefined}>
                  <TableCell>
                    <input type="checkbox" className="h-4 w-4 accent-[#3d7a4f]" checked={selected.has(job.id)} onChange={() => toggleOne(job.id)} aria-label={`Select ${job.roleTitle}`} />
                  </TableCell>
                  <TableCell>
                    <p className="font-medium line-clamp-2">{job.roleTitle}</p>
                    <p className="text-xs text-muted-foreground">{job.companyName}</p>
                  </TableCell>
                  <TableCell className="text-xs max-w-[180px]"><span className="line-clamp-2">{job.location}</span></TableCell>
                  <TableCell className="text-xs max-w-[200px]">
                    {job.applyEmail ? <p className="truncate" title={job.applyEmail}>{job.applyEmail}</p> : <p className="text-red-600 whitespace-nowrap">No email</p>}
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{new Date(job.expiresAt).toLocaleDateString()}</TableCell>
                  <TableCell className="text-right font-medium">{job.leads ?? job.applyClicks}</TableCell>
                  <TableCell>
                    {job.expired ? <Badge variant="secondary">Expired</Badge> : job.missingEmail ? <Badge variant="secondary">Hidden</Badge> : <Badge className="bg-emerald-600 text-white">Live</Badge>}
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(job)} aria-label={`Edit ${job.roleTitle}`}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button variant="ghost" size="sm" onClick={() => remove(job)} aria-label={`Remove ${job.roleTitle}`}><Trash2 className="h-3.5 w-3.5 text-red-600" /></Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {pageCount > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">Page {current} of {pageCount}</span>
          <Button variant="outline" size="sm" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</Button>
          <Button variant="outline" size="sm" disabled={current === pageCount} onClick={() => setPage(current + 1)}>Next</Button>
        </div>
      )}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? 'Edit listing' : 'Post a job'}</DialogTitle></DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Job title *"><Input value={form.roleTitle} onChange={set('roleTitle')} /></Field>
            <Field label="Company *"><Input value={form.companyName} onChange={set('companyName')} /></Field>
            <Field label="Location"><Input value={form.location} onChange={set('location')} placeholder="Accra, Ghana / Remote" /></Field>
            <Field label="Employment type"><Input value={form.employmentType} onChange={set('employmentType')} list="pj-types" /></Field>
            <Field label="Department"><Input value={form.department} onChange={set('department')} /></Field>
            <Field label="Salary"><Input value={form.salaryRange} onChange={set('salaryRange')} /></Field>
            <Field label="Application email *"><Input type="email" value={form.applyEmail} onChange={set('applyEmail')} placeholder="careers@company.com" /></Field>
            <Field label="Deadline"><Input type="date" value={form.deadline} onChange={set('deadline')} /></Field>
            <Field label="Source name"><Input value={form.sourceName} onChange={set('sourceName')} placeholder="Company careers page" /></Field>
            <div className="sm:col-span-2"><Field label="Source link (only you see this)"><Input type="url" value={form.sourceUrl} onChange={set('sourceUrl')} placeholder="Where you found the listing" /></Field></div>
            <div className="sm:col-span-2"><Field label="Description *"><Textarea rows={5} value={form.description} onChange={set('description')} /></Field></div>
            <div className="sm:col-span-2"><Field label="Requirements"><Textarea rows={3} value={form.requirements} onChange={set('requirements')} /></Field></div>
            <div className="sm:col-span-2"><Field label="How to apply (shown after the applicant fills in the form)"><Textarea rows={2} value={form.applyInstructions} onChange={set('applyInstructions')} placeholder="e.g. Send your CV with the job title in the subject line." /></Field></div>
          </div>
          <datalist id="pj-types">
            {['Full-time', 'Part-time', 'Contract', 'Internship', 'Temporary', 'Volunteer'].map(t => <option key={t} value={t} />)}
          </datalist>
          <p className="text-xs text-muted-foreground">Don't put the email or phone numbers in the description: they are shown only after the applicant fills in the form. Without a deadline the listing stays up for 30 days.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{editing ? 'Save changes' : 'Post listing'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Edit {selected.size} listing{selected.size === 1 ? '' : 's'}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Only the fields you fill in are changed. Leave a field blank to keep each listing's current value.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Company"><Input value={bulkForm.companyName} onChange={e => setBulkForm(f => ({ ...f, companyName: e.target.value }))} /></Field>
            <Field label="Location"><Input value={bulkForm.location} onChange={e => setBulkForm(f => ({ ...f, location: e.target.value }))} placeholder="Accra, Ghana" /></Field>
            <Field label="Employment type"><Input value={bulkForm.employmentType} onChange={e => setBulkForm(f => ({ ...f, employmentType: e.target.value }))} list="pj-types" /></Field>
            <Field label="Department"><Input value={bulkForm.department} onChange={e => setBulkForm(f => ({ ...f, department: e.target.value }))} /></Field>
            <Field label="Salary"><Input value={bulkForm.salaryRange} onChange={e => setBulkForm(f => ({ ...f, salaryRange: e.target.value }))} /></Field>
            <Field label="Deadline"><Input type="date" value={bulkForm.deadline} onChange={e => setBulkForm(f => ({ ...f, deadline: e.target.value }))} /></Field>
            <div className="sm:col-span-2"><Field label="Source name"><Input value={bulkForm.sourceName} onChange={e => setBulkForm(f => ({ ...f, sourceName: e.target.value }))} /></Field></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkOpen(false)}>Cancel</Button>
            <Button onClick={bulkUpdate} disabled={bulkBusy}>{bulkBusy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Apply to {selected.size}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={leadsOpen} onOpenChange={setLeadsOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Applicants</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            People who filled in the apply form on a shared job and agreed to receive job alerts and offers. Email them from here,
            or download the CSV for Google Sheets or your email marketing tool.
          </p>
          {leadsLoading ? (
            <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : !leads?.length ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No applicants yet.</p>
          ) : (
            <div className="border rounded-lg overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Contact</TableHead>
                    <TableHead>Job</TableHead>
                    <TableHead>Date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {leads.slice(0, 300).map(l => (
                    <TableRow key={l.id}>
                      <TableCell className="font-medium">{l.fullName}{l.location && <p className="text-xs font-normal text-muted-foreground">{l.location}</p>}</TableCell>
                      <TableCell className="text-xs"><p>{l.email}</p>{l.phone && <p className="text-muted-foreground">{l.phone}</p>}{!l.marketingConsent && <p className="text-amber-600">Unsubscribed</p>}</TableCell>
                      <TableCell className="text-xs"><p>{l.roleTitle}</p><p className="text-muted-foreground">{l.companyName}</p></TableCell>
                      <TableCell className="text-xs whitespace-nowrap">{new Date(l.createdAt).toLocaleDateString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {(leads?.length || 0) > 300 && <p className="text-xs text-muted-foreground">Showing the latest 300. The CSV has all {leads!.length}.</p>}
          {composeOpen && (
            <div className="rounded-lg border p-4 space-y-3">
              <p className="text-sm font-medium">Email {subscribedCount} subscribed applicant{subscribedCount === 1 ? '' : 's'}</p>
              <p className="text-xs text-muted-foreground">
                Each person gets their own copy (no one sees the other addresses), with your message, their first name and an unsubscribe link.
                People who unsubscribed are skipped. Leave a blank line between paragraphs; links starting with https:// become clickable.
              </p>
              <Field label="Subject"><Input value={mailSubject} onChange={e => setMailSubject(e.target.value)} maxLength={160} placeholder="New jobs in Accra this week" /></Field>
              <Field label="Message"><Textarea rows={8} value={mailBody} onChange={e => setMailBody(e.target.value)} placeholder={`Here are this week’s new openings on Blumebyte:\n\nhttps://hr.blumebyte.com/hirings?tab=more`} /></Field>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={() => sendMail(true)} disabled={!!sending}>
                  {sending === 'test' && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Send a test to me
                </Button>
                <Button onClick={() => sendMail(false)} disabled={!!sending || !subscribedCount}>
                  {sending === 'all' ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Send className="h-4 w-4 mr-1" />}Send to {subscribedCount}
                </Button>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLeadsOpen(false)}>Close</Button>
            <Button variant="outline" onClick={() => setComposeOpen(o => !o)} disabled={!subscribedCount}><Send className="h-4 w-4 mr-1" />Email applicants</Button>
            <Button onClick={exportLeads} disabled={!leads?.length}><Download className="h-4 w-4 mr-1" />Download CSV</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Import listings</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            Upload or paste a JSON array (up to 200 listings). Duplicates of live listings and listings whose deadline has passed are skipped.
          </p>
          <Input type="file" accept="application/json,.json" onChange={e => loadImportFile(e.target.files?.[0])} />
          <Textarea rows={12} className="font-mono text-xs" value={importText} onChange={e => { setImportText(e.target.value); setImportResult(null); }} placeholder={IMPORT_EXAMPLE} />
          {importResult && (
            <div className="rounded-md border p-3 text-sm space-y-1">
              <p><strong>{importResult.created}</strong> imported, <strong>{importResult.skipped}</strong> duplicates skipped, <strong>{importResult.errors.length}</strong> rejected.</p>
              {importResult.errors.slice(0, 10).map(e => <p key={e.row} className="text-xs text-red-600">Row {e.row}: {e.error}</p>)}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportOpen(false)}>Close</Button>
            <Button onClick={runImport} disabled={importing || !importText.trim()}>{importing && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}Import</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}
