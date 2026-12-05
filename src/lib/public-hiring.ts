import { api, invalidateCache } from './api-client';

export interface PublicHiring {
  id: string;
  companyName: string;
  roleTitle: string;
  department?: string;
  employmentType?: string;
  location?: string;
  description?: string;
  requirements?: string;
  qualifications?: string;
  salaryRange?: string;
  deadline?: string | null;
  createdAt: string;
  visibilityType?: string;
  status?: string;
  /** 'platform' = shared by the Blumebyte team for an employer without an account. */
  postedBy?: 'platform' | 'company';
  /** 'email' = apply by email / employer site; 'form' = apply through Blumebyte. */
  applyMode?: 'email' | 'form';
  applyEmail?: string;
  applyUrl?: string;
  applyInstructions?: string;
  sourceName?: string;
  sourceUrl?: string;
  expiresAt?: string | null;
}

export interface PublicHiringFilters {
  companies: string[];
  departments: string[];
  employmentTypes: string[];
  locations: string[];
}

export interface PublicHiringSummary {
  totalJobs: number;
  totalCompanies: number;
}

export interface PublicHiringCatalog {
  jobs: PublicHiring[];
  total: number;
  filters: PublicHiringFilters;
  summary: PublicHiringSummary;
}

export interface PublicHiringApplicationInput {
  jobId: string;
  companyName: string;
  roleTitle: string;
  fullName: string;
  email: string;
  phone: string;
  contactDetails: string;
  qualification: string;
  cvMessage: string;
}

export interface PublicHiringApplicationFormData {
  fullName: string;
  email: string;
  phone: string;
  contactDetails: string;
  qualification: string;
  cvMessage: string;
}

export const ALL_ROUTES_EXHAUSTED_PREFIX = 'Unable to list public hiring data after trying:';
export const MAX_PUBLIC_HIRING_CV_CHARS = 4000;
export const APPLIED_PUBLIC_HIRINGS_STORAGE_KEY = 'public_hiring_applied_jobs';
export const PUBLIC_HIRINGS_ENDPOINT = '/public/hirings';
export const PUBLIC_HIRING_APPLICATION_ENDPOINT = '/public/hirings/apply';
export const DEFAULT_PUBLIC_HIRING_COMPANY_NAME = 'Hiring Organization';
// Keep this list aligned with backend aliases:
// - `/public/jobs` and `/public/job-openings` were historical public endpoints
// - `/hirings/jobs` is a legacy route used by older public pages
const PUBLIC_HIRING_ENDPOINT_ALIASES = ['/public/jobs', '/public/job-openings', '/hirings/jobs'] as const;
const PUBLIC_HIRING_LIST_ENDPOINTS = [PUBLIC_HIRINGS_ENDPOINT, ...PUBLIC_HIRING_ENDPOINT_ALIASES] as const;
const PUBLIC_HIRING_APPLICATION_ENDPOINT_ALIASES = ['/public/job/apply'] as const;
const PUBLIC_HIRING_APPLY_ENDPOINTS = [PUBLIC_HIRING_APPLICATION_ENDPOINT, ...PUBLIC_HIRING_APPLICATION_ENDPOINT_ALIASES] as const;

const EMPTY_FILTERS: PublicHiringFilters = {
  companies: [],
  departments: [],
  employmentTypes: [],
  locations: [],
};

function ensureStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];
}

function shouldTryNextPublicHiringEndpoint(error: any): boolean {
  const status = typeof error?.status === 'number' ? error.status : 0;
  if (status === 0 || status === 404 || status === 405 || status === 501) return true;
  const message = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
  if (message.includes('route not found')) return true;
  if (message.includes('method not allowed')) return true;
  return false;
}

async function requestPublicHiringWithFallback<T>(
  operation: 'list' | 'detail' | 'apply',
  endpoints: readonly string[],
  request: (endpoint: string) => Promise<T>,
): Promise<T> {
  let lastError: unknown;
  for (const endpoint of endpoints) {
    try {
      return await request(endpoint);
    } catch (error) {
      lastError = error;
      if ((error as any)?.offline || !shouldTryNextPublicHiringEndpoint(error)) throw error;
    }
  }

  const lastErrorMessage = typeof (lastError as any)?.message === 'string'
    ? (lastError as any).message
    : 'unknown';
  const wrapped: any = new Error(`Unable to ${operation} public hiring data after trying: ${endpoints.join(', ')}. Last error: ${lastErrorMessage}`);
  wrapped.status = (lastError as any)?.status;
  throw wrapped;
}

function extractPublicHiringJobs(data: any): PublicHiring[] {
  if (Array.isArray(data?.jobs)) return data.jobs;
  if (Array.isArray(data)) return data;
  throw new Error('Invalid public hiring catalog response');
}

function buildPublicHiringCatalog(data: any): PublicHiringCatalog {
  const jobs = extractPublicHiringJobs(data);
  if (typeof data?.total !== 'number') {
    console.warn('Public hiring API response missing "total"; using jobs.length as fallback.');
  }
  return {
    jobs,
    total: typeof data?.total === 'number' ? data.total : jobs.length,
    filters: {
      companies: ensureStringArray(data?.filters?.companies),
      departments: ensureStringArray(data?.filters?.departments),
      employmentTypes: ensureStringArray(data?.filters?.employmentTypes),
      locations: ensureStringArray(data?.filters?.locations),
    },
    summary: {
      totalJobs: typeof data?.summary?.totalJobs === 'number' ? data.summary.totalJobs : 0,
      totalCompanies: typeof data?.summary?.totalCompanies === 'number' ? data.summary.totalCompanies : 0,
    },
  };
}

export async function fetchPublicHiringCatalog(): Promise<PublicHiringCatalog> {
  let firstSuccessfulCatalog: PublicHiringCatalog | null = null;
  let lastError: unknown;

  for (const endpoint of PUBLIC_HIRING_LIST_ENDPOINTS) {
    try {
      const catalog = buildPublicHiringCatalog(await api(endpoint));
      if (!firstSuccessfulCatalog) firstSuccessfulCatalog = catalog;
      if (catalog.jobs.length > 0) return catalog;
    } catch (error) {
      lastError = error;
      // Server unreachable: every alias lives on the same host, so stop here.
      if ((error as any)?.offline && !firstSuccessfulCatalog) throw error;
      if (!shouldTryNextPublicHiringEndpoint(error) && !firstSuccessfulCatalog) throw error;
    }
  }

  if (firstSuccessfulCatalog) return firstSuccessfulCatalog;

  const lastErrorMessage = typeof (lastError as any)?.message === 'string'
    ? (lastError as any).message
    : 'unknown';
  throw new Error(`${ALL_ROUTES_EXHAUSTED_PREFIX} ${PUBLIC_HIRING_LIST_ENDPOINTS.join(', ')}. Last error: ${lastErrorMessage}`);
}

export async function fetchPublicHiringDetail(jobId: string): Promise<PublicHiring> {
  return requestPublicHiringWithFallback(
    'detail',
    PUBLIC_HIRING_LIST_ENDPOINTS.map((endpoint) => `${endpoint}/${jobId}`),
    (endpoint) => api(endpoint),
  );
}

export async function submitPublicHiringApplication(payload: PublicHiringApplicationInput) {
  return requestPublicHiringWithFallback('apply', PUBLIC_HIRING_APPLY_ENDPOINTS, (endpoint) =>
    api(endpoint, {
      method: 'POST',
      body: payload,
    }),
  );
}

export function invalidatePublicHiringCache(jobId?: string) {
  for (const endpoint of PUBLIC_HIRING_LIST_ENDPOINTS) {
    invalidateCache(endpoint);
    if (jobId) invalidateCache(`${endpoint}/${jobId}`);
  }
}

export function loadAppliedPublicHiringIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const stored = JSON.parse(window.localStorage.getItem(APPLIED_PUBLIC_HIRINGS_STORAGE_KEY) || '[]');
    return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function saveAppliedPublicHiringIds(jobIds: string[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APPLIED_PUBLIC_HIRINGS_STORAGE_KEY, JSON.stringify(Array.from(new Set(jobIds))));
  } catch {}
}

export function markPublicHiringApplied(jobId: string) {
  if (!jobId) return;
  saveAppliedPublicHiringIds([...loadAppliedPublicHiringIds(), jobId]);
}

export function hasAppliedToPublicHiring(jobId: string) {
  return loadAppliedPublicHiringIds().includes(jobId);
}

export function getEmptyPublicHiringFilters(): PublicHiringFilters {
  return EMPTY_FILTERS;
}

/** Jobs shared by the Blumebyte team are applied to by email or on the employer's site. */
export function isExternalApplyJob(job: Pick<PublicHiring, 'applyMode' | 'postedBy'>): boolean {
  return job.applyMode === 'email' || job.postedBy === 'platform';
}

export function buildApplyMailto(job: { applyEmail?: string; roleTitle?: string }): string {
  if (!job.applyEmail) return '';
  const subject = encodeURIComponent(`Application: ${job.roleTitle || 'Open role'}`);
  return `mailto:${job.applyEmail}?subject=${subject}`;
}

export interface UnlockedJobContact {
  applyEmail: string;
  applyInstructions: string;
  roleTitle: string;
  companyName: string;
  deadline?: string | null;
}

export interface JobUnlockInput {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  termsAccepted: boolean;
  marketingConsent: boolean;
  consentText: string;
}

const UNLOCKED_JOBS_KEY = 'bbUnlockedJobs1';
const APPLICANT_PROFILE_KEY = 'bbApplicantProfile1';

/** Contact details already revealed on this device (so the form isn't asked twice). */
export function getUnlockedJobContact(jobId: string): UnlockedJobContact | null {
  try {
    const all = JSON.parse(localStorage.getItem(UNLOCKED_JOBS_KEY) || '{}');
    return all?.[jobId]?.applyEmail ? all[jobId] : null;
  } catch {
    return null;
  }
}

function rememberUnlockedJob(jobId: string, contact: UnlockedJobContact) {
  try {
    const all = JSON.parse(localStorage.getItem(UNLOCKED_JOBS_KEY) || '{}') || {};
    all[jobId] = contact;
    localStorage.setItem(UNLOCKED_JOBS_KEY, JSON.stringify(all));
  } catch {}
}

/** Name/email/phone from the last form, to pre-fill the next one. */
export function loadApplicantProfile(): Partial<JobUnlockInput> {
  try {
    return JSON.parse(localStorage.getItem(APPLICANT_PROFILE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

export async function unlockJobContact(jobId: string, input: JobUnlockInput): Promise<UnlockedJobContact> {
  const data: any = await api(`/public/jobs/${encodeURIComponent(jobId)}/unlock`, { method: 'POST', body: input });
  if (!data?.applyEmail) throw new Error(data?.error || 'Could not load the application details.');
  const contact: UnlockedJobContact = {
    applyEmail: data.applyEmail,
    applyInstructions: data.applyInstructions || '',
    roleTitle: data.roleTitle || '',
    companyName: data.companyName || '',
    deadline: data.deadline || null,
  };
  rememberUnlockedJob(jobId, contact);
  try {
    localStorage.setItem(APPLICANT_PROFILE_KEY, JSON.stringify({ fullName: input.fullName, email: input.email, phone: input.phone, location: input.location }));
  } catch {}
  return contact;
}
