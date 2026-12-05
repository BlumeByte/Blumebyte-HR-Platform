import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink, Loader2, Pencil, Plus, RefreshCw, Search, Trash2, Upload } from 'lucide-react';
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
  expired: boolean;
}

interface Summary { total: number; live: number; expired: number; applyClicks: number }

type FormState = Omit<PlatformJob, 'id' | 'createdAt' | 'expiresAt' | 'applyClicks' | 'expired' | 'deadline'> & { deadline: string };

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

type Filter = 'all' | 'live' | 'expired';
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

  const [editing, setEditing] = useState<PlatformJob | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ created: number; skipped: number; errors: { row: number; error: string }[] } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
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
      .filter(j => filter === 'all' || (filter === 'live' ? !j.expired : j.expired))
      .filter(j => !q || [j.roleTitle, j.companyName, j.location, j.department].some(v => (v || '').toLowerCase().includes(q)))
      .sort((a, b) => {
        if (sort === 'clicks') return b.applyClicks - a.applyClicks;
        if (sort === 'title') return a.roleTitle.localeCompare(b.roleTitle);
        if (sort === 'deadline') return Date.parse(a.expiresAt) - Date.parse(b.expiresAt);
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
  }, [jobs, search, filter, sort]);

  useEffect(() => { setPage(1); }, [search, filter, sort]);
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const pageRows = visible.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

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
    if (!window.confirm(`Remove "${job.roleTitle}" at ${job.companyName} from the job board?`)) return;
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
    if (!summary.expired) return;
    if (!window.confirm(`Delete all ${summary.expired} expired listings? They are already hidden from the job board.`)) return;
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
        Listings you post here appear on the public job board for employers that don't use Blumebyte. Applicants apply by email
        or on the employer's site, and the board counts their Apply clicks. Listings disappear from the board when their deadline
        passes (or 30 days after posting if there is no deadline).
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'All listings', value: summary.total },
          { label: 'Live on the board', value: summary.live },
          { label: 'Expired (hidden)', value: summary.expired },
          { label: 'Apply clicks', value: summary.applyClicks },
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
        </select>
        <select className="h-9 rounded-md border bg-background px-2 text-sm" value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="Sort listings">
          <option value="newest">Newest</option>
          <option value="deadline">Closing soonest</option>
          <option value="clicks">Most apply clicks</option>
          <option value="title">Title A–Z</option>
        </select>
        <Button variant="outline" size="sm" onClick={load} aria-label="Refresh"><RefreshCw className="h-3.5 w-3.5" /></Button>
        <div className="ml-auto flex flex-wrap gap-2">
          {summary.expired > 0 && (
            <Button variant="outline" size="sm" onClick={cleanup}><Trash2 className="h-3.5 w-3.5 mr-1" />Delete expired</Button>
          )}
          <Button variant="outline" size="sm" onClick={() => { setImportOpen(true); setImportResult(null); }}>
            <Upload className="h-3.5 w-3.5 mr-1" />Import JSON
          </Button>
          <Button size="sm" onClick={openCreate}><Plus className="h-3.5 w-3.5 mr-1" />Post a job</Button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="border rounded-lg overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Role</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Apply via</TableHead>
                <TableHead>Closes</TableHead>
                <TableHead className="text-right">Clicks</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.length === 0 && (
                <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-10">
                  {jobs.length ? 'No listings match.' : 'No listings yet. Post a job or import a JSON file.'}
                </TableCell></TableRow>
              )}
              {pageRows.map(job => (
                <TableRow key={job.id}>
                  <TableCell>
                    <p className="font-medium">{job.roleTitle}</p>
                    <p className="text-xs text-muted-foreground">{job.companyName}</p>
                  </TableCell>
                  <TableCell className="text-sm">{job.location}</TableCell>
                  <TableCell className="text-xs max-w-[220px]">
                    {job.applyEmail && <p className="truncate">{job.applyEmail}</p>}
                    {job.applyUrl && (
                      <a href={job.applyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline text-muted-foreground">
                        Link <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{new Date(job.expiresAt).toLocaleDateString()}</TableCell>
                  <TableCell className="text-right font-medium">{job.applyClicks}</TableCell>
                  <TableCell>
                    {job.expired ? <Badge variant="secondary">Expired</Badge> : <Badge className="bg-emerald-600 text-white">Live</Badge>}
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
            <Field label="Application email"><Input type="email" value={form.applyEmail} onChange={set('applyEmail')} placeholder="careers@company.com" /></Field>
            <Field label="Application link"><Input type="url" value={form.applyUrl} onChange={set('applyUrl')} placeholder="https://" /></Field>
            <Field label="Deadline"><Input type="date" value={form.deadline} onChange={set('deadline')} /></Field>
            <Field label="Source name"><Input value={form.sourceName} onChange={set('sourceName')} placeholder="Company careers page" /></Field>
            <div className="sm:col-span-2"><Field label="Source link"><Input type="url" value={form.sourceUrl} onChange={set('sourceUrl')} placeholder="Where you found the listing" /></Field></div>
            <div className="sm:col-span-2"><Field label="Description *"><Textarea rows={5} value={form.description} onChange={set('description')} /></Field></div>
            <div className="sm:col-span-2"><Field label="Requirements"><Textarea rows={3} value={form.requirements} onChange={set('requirements')} /></Field></div>
            <div className="sm:col-span-2"><Field label="How to apply (optional)"><Textarea rows={2} value={form.applyInstructions} onChange={set('applyInstructions')} placeholder="e.g. Send your CV with the job title in the subject line." /></Field></div>
          </div>
          <datalist id="pj-types">
            {['Full-time', 'Part-time', 'Contract', 'Internship', 'Temporary', 'Volunteer'].map(t => <option key={t} value={t} />)}
          </datalist>
          <p className="text-xs text-muted-foreground">Add an application email, a link, or both. Without a deadline the listing stays up for 30 days.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{editing ? 'Save changes' : 'Post listing'}</Button>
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
