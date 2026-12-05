import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { AlertCircle, Briefcase, Calendar, ChevronLeft, ChevronRight, Clock3, DollarSign, Eye, MapPin, RefreshCw, Search } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { PublicFooter, PublicNavbar } from '../components/PublicNavFooter';
import { PublicHiringApplyDialog } from '../components/PublicHiringApplyDialog';
import { ExternalApplyButtons, SharedJobNote } from '../components/ExternalApplyButtons';
import { supabase } from '../lib/supabase';
import {
  ALL_ROUTES_EXHAUSTED_PREFIX,
  fetchPublicHiringCatalog,
  getEmptyPublicHiringFilters,
  invalidatePublicHiringCache,
  isExternalApplyJob,
  loadAppliedPublicHiringIds,
  type PublicHiring,
  type PublicHiringCatalog,
} from '../lib/public-hiring';

const PAGE_SIZE = 12;

type JobTab = 'company' | 'more';

type SortKey = 'relevance' | 'newest' | 'deadline' | 'title' | 'company';
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'relevance', label: 'Best match' },
  { value: 'newest', label: 'Newest first' },
  { value: 'deadline', label: 'Closing soonest' },
  { value: 'title', label: 'Job title A–Z' },
  { value: 'company', label: 'Company A–Z' },
];

function deadlineTime(job: PublicHiring): number {
  const raw = job.deadline || job.expiresAt || '';
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
}

/** Page numbers with ellipses, e.g. 1 … 4 5 6 … 12 */
function pageList(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | '…')[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push('…');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push('…');
  pages.push(total);
  return pages;
}

const SEARCH_SCORE_EXACT = 250;
const SEARCH_SCORE_PREFIX = 180;
const SEARCH_SCORE_CONTAINS = 120;
const SEARCH_SCORE_WORD_EXACT = 120;
const SEARCH_SCORE_WORD_PREFIX = 80;
const SEARCH_SCORE_WORD_CONTAINS = 40;

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeSearchTerm(value: unknown): string {
  return asString(value).toLowerCase().trim();
}

function getSearchScore(job: PublicHiring, query: string): number {
  const normalizedQuery = normalizeSearchTerm(query);
  if (!normalizedQuery) return 0;

  const role = normalizeSearchTerm(job.roleTitle);
  const company = normalizeSearchTerm(job.companyName);
  const department = normalizeSearchTerm(job.department);
  const location = normalizeSearchTerm(job.location);
  const type = normalizeSearchTerm(job.employmentType);
  const fields = [role, company, department, location, type].filter(Boolean);
  const words = normalizedQuery.split(/\s+/).filter(Boolean);

  let score = 0;
  for (const field of fields) {
    if (field === normalizedQuery) score += SEARCH_SCORE_EXACT;
    if (field.startsWith(normalizedQuery)) score += SEARCH_SCORE_PREFIX;
    if (field.includes(normalizedQuery)) score += SEARCH_SCORE_CONTAINS;
    for (const word of words) {
      if (!word) continue;
      if (field === word) score += SEARCH_SCORE_WORD_EXACT;
      else if (field.startsWith(word)) score += SEARCH_SCORE_WORD_PREFIX;
      else if (field.includes(word)) score += SEARCH_SCORE_WORD_CONTAINS;
    }
  }

  return score;
}

function JobCardSkeleton() {
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 animate-pulse">
      <div className="flex items-start gap-3 mb-4">
        <div className="w-10 h-10 bg-gray-200 rounded-lg" />
        <div className="flex-1">
          <div className="h-4 bg-gray-200 rounded w-3/4 mb-2" />
          <div className="h-3 bg-gray-100 rounded w-1/2" />
        </div>
      </div>
      <div className="h-3 bg-gray-100 rounded w-full mb-2" />
      <div className="h-3 bg-gray-100 rounded w-5/6 mb-4" />
      <div className="flex gap-2">
        <div className="h-6 bg-gray-100 rounded-full w-20" />
        <div className="h-6 bg-gray-100 rounded-full w-16" />
      </div>
    </div>
  );
}

function JobCard({
  job,
  applied,
  onDetails,
  onApply,
}: {
  job: PublicHiring;
  applied: boolean;
  onDetails: () => void;
  onApply: () => void;
}) {
  const status = job.status || 'open';
  const external = isExternalApplyJob(job);
  return (
    <div className="bb-card bb-job-card p-5 flex flex-col gap-4 cursor-pointer transition-shadow hover:shadow-lg" onClick={onDetails}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold text-gray-950 dark:text-slate-50 text-base truncate" title={job.roleTitle || 'Untitled Role'}>
            {job.roleTitle || 'Untitled Role'}
          </h3>
          <p className="text-sm text-gray-600 dark:text-slate-400 truncate mt-1" title={job.companyName || 'Hiring Organization'}>
            {job.companyName || 'Hiring Organization'}
          </p>
        </div>
        <span className="inline-flex items-center rounded-full bg-emerald-100 text-emerald-700 text-xs font-medium px-2.5 py-1 capitalize">{status}</span>
      </div>

      <div className="space-y-1 text-sm text-gray-700 dark:text-slate-300">
        <p className="flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 text-gray-500 dark:text-slate-400" />
          <span>{job.location || 'Location not specified'}</span>
          {job.employmentType && (
            <>
              <Clock3 className="h-3.5 w-3.5 text-gray-500 dark:text-slate-400 ml-2" />
              <span>{job.employmentType}</span>
            </>
          )}
        </p>
        {job.deadline && (
          <p className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-gray-500 dark:text-slate-400" />
            <span>Deadline: {new Date(job.deadline).toLocaleDateString()}</span>
          </p>
        )}
        {!!job.salaryRange && (
          <p className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
            <DollarSign className="h-3.5 w-3.5" />
            <span>{job.salaryRange}</span>
          </p>
        )}
      </div>

      <p className="text-sm text-gray-700 dark:text-slate-300 line-clamp-2">{job.description || ''}</p>
      <div className="text-xs text-gray-500 dark:text-slate-400 pt-2 border-t border-gray-200 dark:border-slate-700/60 space-y-1">
        <p className="text-xs">Posted {new Date(job.createdAt).toLocaleDateString()}</p>
        {external && <SharedJobNote job={job} />}
      </div>

      <div className="flex gap-2 mt-auto" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="bb-btn bb-btn-secondary bb-btn-sm flex-1" onClick={onDetails}>
          <Eye className="h-4 w-4" />
          Details
        </button>
        {external ? (
          <ExternalApplyButtons job={job} single className="flex-1 [&>button]:w-full" />
        ) : (
          <button type="button" disabled={applied} className="bb-btn bb-btn-primary bb-btn-sm flex-1 disabled:opacity-60 disabled:cursor-not-allowed" onClick={onApply}>
            {applied ? 'Applied' : 'Apply'}
          </button>
        )}
      </div>
    </div>
  );
}

export default function HiringsPage() {
  const navigate = useNavigate();
  const mountedRef = useRef(true);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [catalog, setCatalog] = useState<PublicHiringCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterLocation, setFilterLocation] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterDepartment, setFilterDepartment] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('relevance');
  const [page, setPage] = useState(1);
  const listTopRef = useRef<HTMLDivElement | null>(null);
  const [applyJob, setApplyJob] = useState<PublicHiring | null>(null);
  const [appliedJobIds, setAppliedJobIds] = useState<string[]>([]);

  useEffect(() => {
    setAppliedJobIds(loadAppliedPublicHiringIds());
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchJobs = useCallback(async (isRetry = false) => {
    if (!mountedRef.current) return;
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }

    setLoading(true);
    if (!isRetry) setError(null);
    let retryScheduled = false;

    try {
      const nextCatalog = await fetchPublicHiringCatalog();
      if (!mountedRef.current) return;
      setCatalog(nextCatalog);
      setError(null);
    } catch (err: any) {
      if (!mountedRef.current) return;
      console.error('Failed to load public jobs:', err?.message);
      // If all endpoints were exhausted (every alias returned 404/route-not-found),
      // retrying won't help — skip the 3-second retry and go straight to error state.
      const allRoutesExhausted =
        typeof err?.message === 'string' && err.message.startsWith(ALL_ROUTES_EXHAUSTED_PREFIX);
      if (!isRetry && !allRoutesExhausted) {
        // Keep the loading state while the retry is pending so the page never
        // briefly claims there are "no openings" when it simply failed to load.
        retryScheduled = true;
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          invalidatePublicHiringCache();
          fetchJobs(true);
        }, 3000);
      } else {
        setError(err?.offline
          ? 'Job openings are temporarily unavailable because we cannot reach the Blumebyte server. Please check back shortly.'
          : 'Unable to load job openings. Please try again later.');
      }
    } finally {
      if (mountedRef.current && !retryScheduled) setLoading(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  useEffect(() => {
    fetchJobs();
  }, [fetchJobs]);

  useEffect(() => {
    const intervalId = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      invalidatePublicHiringCache();
      fetchJobs();
    }, 60000);

    return () => clearInterval(intervalId);
  }, [fetchJobs]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      invalidatePublicHiringCache();
      fetchJobs();
    };

    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [fetchJobs]);

  useEffect(() => {
    const refetch = () => {
      invalidatePublicHiringCache();
      fetchJobs();
    };

    const channel = supabase
      .channel('realtime:job-posting')
      .on('broadcast', { event: 'INSERT' }, refetch)
      .on('broadcast', { event: 'UPDATE' }, refetch)
      .on('broadcast', { event: 'DELETE' }, refetch)
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchJobs]);

  const allJobs = catalog?.jobs ?? [];
  // Jobs from companies with a Blumebyte account come first; jobs the team shares
  // for other employers sit in their own tab.
  const companyJobs = useMemo(() => allJobs.filter((job) => !isExternalApplyJob(job)), [allJobs]);
  const sharedJobs = useMemo(() => allJobs.filter((job) => isExternalApplyJob(job)), [allJobs]);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const autoShared = !tabParam && !!catalog && companyJobs.length === 0 && sharedJobs.length > 0;
  const tab: JobTab = tabParam === 'more' || autoShared ? 'more' : 'company';
  const setTab = (next: JobTab) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };
  const jobs = tab === 'company' ? companyJobs : sharedJobs;
  const filters = catalog?.filters ?? getEmptyPublicHiringFilters();
  const summary = catalog?.summary ?? { totalJobs: jobs.length, totalCompanies: 0 };

  const normalizedSearch = normalizeSearchTerm(search);
  const typedLocation = normalizeSearchTerm(filterLocation);
  const typedType = normalizeSearchTerm(filterType);
  const typedDepartment = normalizeSearchTerm(filterDepartment);

  const filtered = useMemo(
    () =>
      jobs
        .filter((job) => {
          const location = normalizeSearchTerm(job.location);
          const employmentType = normalizeSearchTerm(job.employmentType);
          const department = normalizeSearchTerm(job.department);
          const matchSearch = !normalizedSearch || getSearchScore(job, normalizedSearch) > 0;
          const matchLocation = !typedLocation || location.includes(typedLocation);
          const matchType = !typedType || employmentType.includes(typedType);
          const matchDepartment = !typedDepartment || department.includes(typedDepartment);
          return matchSearch && matchLocation && matchType && matchDepartment;
        })
        .sort((a, b) => {
          const timeDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          if (sortBy === 'newest') return timeDiff;
          if (sortBy === 'deadline') return deadlineTime(a) - deadlineTime(b) || timeDiff;
          if (sortBy === 'title') return asString(a.roleTitle).localeCompare(asString(b.roleTitle));
          if (sortBy === 'company') return asString(a.companyName).localeCompare(asString(b.companyName)) || timeDiff;
          if (!normalizedSearch) return timeDiff;
          const scoreDiff = getSearchScore(b, normalizedSearch) - getSearchScore(a, normalizedSearch);
          if (scoreDiff !== 0) return scoreDiff;
          if (timeDiff !== 0) return timeDiff;
          return asString(a.roleTitle).localeCompare(asString(b.roleTitle));
        }),
    [jobs, normalizedSearch, typedDepartment, typedLocation, typedType, sortBy],
  );

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageJobs = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // Back to page 1 whenever the result set changes shape.
  useEffect(() => {
    setPage(1);
  }, [normalizedSearch, typedDepartment, typedLocation, typedType, sortBy, tab]);

  const goToPage = (next: number) => {
    setPage(Math.min(Math.max(1, next), pageCount));
    listTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const clearAllFilters = () => {
    setSearch('');
    setFilterLocation('');
    setFilterType('');
    setFilterDepartment('');
  };

  return (
    <div className="min-h-screen bb-site public-page-bg flex flex-col">
      <PublicNavbar />

      <section className="bb-tone-forest py-16 md:py-20 px-4">
        <div className="max-w-4xl mx-auto text-center space-y-4">
          <p className="bb-eyebrow">Job openings</p>
          <h1 className="bb-display text-4xl md:text-5xl leading-tight">Find your next role.</h1>
          <p className="text-lg opacity-85">
            {summary.totalCompanies > 0
              ? `${summary.totalJobs} open ${summary.totalJobs === 1 ? 'role' : 'roles'} from ${summary.totalCompanies} ${summary.totalCompanies === 1 ? 'company' : 'companies'}`
              : 'Open roles from companies hiring now'}
          </p>
          <div className="relative max-w-xl mx-auto mt-6">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by job title, company, department, or location..."
              aria-label="Search jobs by title, company, department, or location"
              className="w-full pl-10 pr-4 py-3.5 rounded-full bg-white text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-[var(--bb-sun)] text-sm"
            />
          </div>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 w-full">
        <div role="tablist" aria-label="Job lists" className="bb-tabstrip flex gap-1 border-b border-gray-200 dark:border-slate-700">
          {([
            ['company', 'Hiring on Blumebyte', companyJobs.length],
            ['more', 'More job offers', sharedJobs.length],
          ] as [JobTab, string, number][]).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${tab === id ? 'border-[var(--bb-forest)] text-[var(--bb-forest)] dark:border-[#6fb383] dark:text-[#6fb383]' : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-slate-400 dark:hover:text-slate-200'}`}
            >
              {label}
              {catalog && (
                <span className={`rounded-full px-2 py-0.5 text-xs ${tab === id ? 'bg-[var(--bb-forest)] text-white dark:bg-[#6fb383] dark:text-[#10201a]' : 'bg-gray-100 text-gray-600 dark:bg-slate-800 dark:text-slate-300'}`}>{count}</span>
              )}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm text-gray-600 dark:text-slate-400">
          {tab === 'company'
            ? 'Roles posted by companies that hire with Blumebyte. Apply here and the employer receives your application directly.'
            : 'Openings from other employers, shared by the Blumebyte team. Click Apply, fill in a short form, and we’ll show you the employer’s email to send your CV to.'}
        </p>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex flex-wrap gap-3 items-center">
          <Input
            value={filterLocation}
            onChange={(event) => setFilterLocation(event.target.value)}
            placeholder="Type location filter"
            className="w-44 bg-white"
            list="public-hiring-locations"
            aria-label="Filter jobs by location"
            aria-describedby="public-hiring-filter-help"
          />
          <Input
            value={filterType}
            onChange={(event) => setFilterType(event.target.value)}
            placeholder="Type job type filter"
            className="w-44 bg-white"
            list="public-hiring-types"
            aria-label="Filter jobs by employment type"
            aria-describedby="public-hiring-filter-help"
          />
          <Input
            value={filterDepartment}
            onChange={(event) => setFilterDepartment(event.target.value)}
            placeholder="Type department filter"
            className="w-52 bg-white"
            list="public-hiring-departments"
            aria-label="Filter jobs by department"
            aria-describedby="public-hiring-filter-help"
          />

          <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-slate-300">
            <span className="whitespace-nowrap">Sort by</span>
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as SortKey)}
              className="h-9 rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-sm"
              aria-label="Sort jobs"
            >
              {SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>

          {(search || filterLocation || filterType || filterDepartment) && (
            <Button variant="ghost" size="sm" onClick={clearAllFilters}>
              Clear Filters
            </Button>
          )}

          {!loading && !error && catalog && (
            <span className="ml-auto text-sm text-gray-500">
              {filtered.length > PAGE_SIZE
                ? `Showing ${(currentPage - 1) * PAGE_SIZE + 1}–${Math.min(currentPage * PAGE_SIZE, filtered.length)} of ${filtered.length} jobs`
                : `${filtered.length} ${filtered.length === 1 ? 'job' : 'jobs'} found`}
            </span>
          )}
        </div>
        <p id="public-hiring-filter-help" className="sr-only">
          Select one of the suggested values or type your own filter text.
        </p>

        <datalist id="public-hiring-locations">
          {filters.locations.map((location) => <option key={location} value={location} />)}
        </datalist>
        <datalist id="public-hiring-types">
          {filters.employmentTypes.map((employmentType) => <option key={employmentType} value={employmentType} />)}
        </datalist>
        <datalist id="public-hiring-departments">
          {filters.departments.map((department) => <option key={department} value={department} />)}
        </datalist>
      </div>

      <div ref={listTopRef} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-20 flex-1 w-full scroll-mt-24">
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {Array.from({ length: 6 }).map((_, index) => <JobCardSkeleton key={index} />)}
          </div>
        ) : error ? (
          <div className="text-center py-20 space-y-4">
            <AlertCircle className="h-12 w-12 text-gray-300 mx-auto" />
            <p className="text-gray-600">{error}</p>
            <Button
              variant="outline"
              onClick={() => {
                invalidatePublicHiringCache();
                fetchJobs(true);
              }}
            >
              <RefreshCw className="h-4 w-4 mr-2" /> Retry
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-20 space-y-3">
            <Briefcase className="h-12 w-12 text-gray-300 mx-auto" />
            <h3 className="text-xl font-semibold text-gray-600">No Job Openings</h3>
            <p className="text-sm text-gray-400">
              {jobs.length > 0
                ? 'No jobs match your current filters. Try adjusting your search criteria.'
                : tab === 'company'
                  ? 'No Blumebyte companies are hiring right now. Check back soon.'
                  : 'No other job offers right now. Check back soon.'}
            </p>
            {jobs.length > 0 && (
              <Button variant="outline" size="sm" onClick={clearAllFilters}>
                Clear Filters
              </Button>
            )}
            {jobs.length === 0 && tab === 'company' && sharedJobs.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => setTab('more')}>
                See {sharedJobs.length} more job offers
              </Button>
            )}
          </div>
        ) : (
          <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {pageJobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                applied={appliedJobIds.includes(job.id)}
                onDetails={() => navigate(`/hirings/${job.id}`)}
                onApply={() => {
                  if (!appliedJobIds.includes(job.id) && !isExternalApplyJob(job)) setApplyJob(job);
                }}
              />
            ))}
          </div>
          {pageCount > 1 && (
            <nav aria-label="Job pages" className="mt-10 flex flex-wrap items-center justify-center gap-1.5">
              <button type="button" className="bb-btn bb-btn-secondary bb-btn-sm" disabled={currentPage === 1} onClick={() => goToPage(currentPage - 1)}>
                <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Previous
              </button>
              {pageList(currentPage, pageCount).map((p, i) =>
                p === '…' ? (
                  <span key={`gap${i}`} className="px-2 text-gray-400">…</span>
                ) : (
                  <button
                    key={p}
                    type="button"
                    aria-current={p === currentPage ? 'page' : undefined}
                    onClick={() => goToPage(p)}
                    className={`h-9 min-w-9 rounded-md px-3 text-sm font-medium border transition-colors ${p === currentPage ? 'bg-[var(--bb-forest)] border-[var(--bb-forest)] text-white' : 'border-gray-200 dark:border-slate-700 hover:border-[var(--bb-leaf)]'}`}
                  >
                    {p}
                  </button>
                ),
              )}
              <button type="button" className="bb-btn bb-btn-secondary bb-btn-sm" disabled={currentPage === pageCount} onClick={() => goToPage(currentPage + 1)}>
                Next <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </nav>
          )}
          </>
        )}
      </div>

      <PublicHiringApplyDialog
        job={applyJob}
        open={!!applyJob}
        onClose={() => setApplyJob(null)}
        onApplied={(jobId) => setAppliedJobIds((current) => Array.from(new Set([...current, jobId])))}
      />

      <PublicFooter />
    </div>
  );
}
