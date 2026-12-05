// Platform jobs: listings the Blumebyte developer team posts on the public job
// board for companies that don't have a Blumebyte subscription. Applicants
// apply by email (or on the employer's own site); Blumebyte only counts how
// many people clicked "Apply" so the team can keep track.

export const PLATFORM_JOB_PREFIX = 'platform-job:';
const STATS_PREFIX = 'platform-job-stats:';
const DEFAULT_LIFETIME_DAYS = 30;
const MAX_IMPORT = 200;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const clean = (value: unknown, max: number) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);

function cleanUrl(value: unknown): string {
  const text = clean(value, 600);
  if (!text) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : '';
  } catch {
    return '';
  }
}

export interface PlatformJobInput {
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
}

/** Validate one listing. Returns either the cleaned value or an error message. */
export function validatePlatformJob(raw: any): { value?: PlatformJobInput; error?: string } {
  const value: PlatformJobInput = {
    roleTitle: clean(raw?.roleTitle ?? raw?.title, 140),
    companyName: clean(raw?.companyName ?? raw?.company, 140),
    location: clean(raw?.location, 140) || 'Not specified',
    employmentType: clean(raw?.employmentType ?? raw?.type, 40) || 'Full-time',
    department: clean(raw?.department ?? raw?.category, 80),
    salaryRange: clean(raw?.salaryRange ?? raw?.salary, 80),
    description: clean(raw?.description, 8000),
    requirements: clean(raw?.requirements, 4000),
    applyEmail: clean(raw?.applyEmail ?? raw?.email, 200).toLowerCase(),
    applyUrl: cleanUrl(raw?.applyUrl ?? raw?.url),
    applyInstructions: clean(raw?.applyInstructions, 600),
    deadline: clean(raw?.deadline, 10) || null,
    sourceName: clean(raw?.sourceName, 120),
    sourceUrl: cleanUrl(raw?.sourceUrl),
  };
  if (!value.roleTitle) return { error: 'Job title is required.' };
  if (!value.companyName) return { error: 'Company name is required.' };
  if (!value.description) return { error: 'Description is required.' };
  if (value.applyEmail && !EMAIL_RE.test(value.applyEmail)) return { error: `"${value.applyEmail}" is not a valid email address.` };
  if (!value.applyEmail && !value.applyUrl) return { error: 'Add an application email or an application link.' };
  if (value.deadline && !DATE_RE.test(value.deadline)) return { error: 'Deadline must be a date like 2027-01-31.' };
  return { value };
}

function expiryFor(input: PlatformJobInput, createdAt: string): string {
  if (input.deadline) return `${input.deadline}T23:59:59.999Z`;
  return new Date(new Date(createdAt).getTime() + DEFAULT_LIFETIME_DAYS * 86_400_000).toISOString();
}

export function isPlatformJobExpired(job: any, now = Date.now()): boolean {
  const expires = Date.parse(job?.expiresAt || '');
  return Number.isFinite(expires) && expires < now;
}

function duplicateKey(job: { roleTitle: string; companyName: string; sourceUrl?: string; applyUrl?: string }) {
  return (job.sourceUrl || job.applyUrl || `${job.companyName}|${job.roleTitle}`).toLowerCase();
}

function buildRecord(input: PlatformJobInput, userId: string, existing?: any) {
  const now = new Date().toISOString();
  const createdAt = existing?.createdAt || now;
  return {
    ...(existing || {}),
    ...input,
    id: existing?.id || crypto.randomUUID(),
    status: 'open',
    isPublic: true,
    visibilityType: 'public_global',
    postedBy: 'platform',
    applyMode: 'email',
    expiresAt: expiryFor(input, createdAt),
    createdAt,
    updatedAt: now,
    createdBy: existing?.createdBy || userId,
  };
}

interface Deps {
  PREFIX: string;
  kv: any;
  requireDeveloper: (c: any) => Promise<{ user: any; role: string }>;
  handleError: (e: any, c: any, context?: string) => any;
  /** Every path form the function may receive (with/without the function prefix). */
  routePaths: (path: string) => string[];
}

export function addPlatformJobRoutes(app: any, { kv, requireDeveloper, handleError, routePaths }: Deps) {
  const base = '/developer/platform-jobs';
  const on = (method: 'get' | 'post' | 'put' | 'delete', path: string, handler: (c: any) => any) => {
    for (const p of routePaths(path)) app[method](p, handler);
  };

  async function listWithStats() {
    const jobs = (await kv.getByPrefix(PLATFORM_JOB_PREFIX)) || [];
    const stats = (await kv.getByPrefix(STATS_PREFIX)) || [];
    const clicks = new Map<string, number>(stats.map((s: any) => [s.jobId, Number(s.applyClicks) || 0]));
    return jobs
      .filter((j: any) => j?.id)
      .map((j: any) => ({ ...j, applyClicks: clicks.get(j.id) || 0, expired: isPlatformJobExpired(j) }))
      .sort((a: any, b: any) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  on('get', base, async (c: any) => {
    try {
      await requireDeveloper(c);
      const jobs = await listWithStats();
      return c.json({
        jobs,
        summary: {
          total: jobs.length,
          live: jobs.filter((j: any) => !j.expired).length,
          expired: jobs.filter((j: any) => j.expired).length,
          applyClicks: jobs.reduce((sum: number, j: any) => sum + j.applyClicks, 0),
        },
      });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:list');
    }
  });

  on('post', base, async (c: any) => {
    try {
      const { user } = await requireDeveloper(c);
      const parsed = validatePlatformJob(await c.req.json().catch(() => ({})));
      if (parsed.error) return c.json({ error: parsed.error }, 400);
      const record = buildRecord(parsed.value!, user.id);
      await kv.set(`${PLATFORM_JOB_PREFIX}${record.id}`, record);
      return c.json({ job: record }, 201);
    } catch (e) {
      return handleError(e, c, 'platform-jobs:create');
    }
  });

  // Bulk import (JSON array). Skips duplicates of live listings and reports row errors.
  on('post', `${base}/import`, async (c: any) => {
    try {
      const { user } = await requireDeveloper(c);
      const body = await c.req.json().catch(() => ({}));
      const rows = Array.isArray(body) ? body : Array.isArray(body?.jobs) ? body.jobs : null;
      if (!rows) return c.json({ error: 'Send a JSON array of jobs, or { "jobs": [...] }.' }, 400);
      if (rows.length > MAX_IMPORT) return c.json({ error: `Import up to ${MAX_IMPORT} jobs at a time.` }, 400);

      const existing = await listWithStats();
      const seen = new Set(existing.filter((j: any) => !j.expired).map(duplicateKey));
      const errors: { row: number; error: string }[] = [];
      let created = 0;
      let skipped = 0;
      for (let i = 0; i < rows.length; i++) {
        const parsed = validatePlatformJob(rows[i]);
        if (parsed.error) {
          errors.push({ row: i + 1, error: parsed.error });
          continue;
        }
        if (parsed.value!.deadline && Date.parse(`${parsed.value!.deadline}T23:59:59Z`) < Date.now()) {
          errors.push({ row: i + 1, error: 'Deadline has already passed.' });
          continue;
        }
        const key = duplicateKey(parsed.value!);
        if (seen.has(key)) {
          skipped++;
          continue;
        }
        seen.add(key);
        const record = buildRecord(parsed.value!, user.id);
        await kv.set(`${PLATFORM_JOB_PREFIX}${record.id}`, record);
        created++;
      }
      return c.json({ created, skipped, errors });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:import');
    }
  });

  on('put', `${base}/:id`, async (c: any) => {
    try {
      const { user } = await requireDeveloper(c);
      const key = `${PLATFORM_JOB_PREFIX}${c.req.param('id')}`;
      const existing = await kv.get(key);
      if (!existing) return c.json({ error: 'Job not found' }, 404);
      const parsed = validatePlatformJob(await c.req.json().catch(() => ({})));
      if (parsed.error) return c.json({ error: parsed.error }, 400);
      const record = buildRecord(parsed.value!, user.id, existing);
      await kv.set(key, record);
      return c.json({ job: record });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:update');
    }
  });

  on('delete', `${base}/:id`, async (c: any) => {
    try {
      await requireDeveloper(c);
      const id = c.req.param('id');
      await kv.del(`${PLATFORM_JOB_PREFIX}${id}`);
      await kv.del(`${STATS_PREFIX}${id}`);
      return c.json({ success: true });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:delete');
    }
  });

  // Delete every expired listing in one go.
  on('post', `${base}/cleanup-expired`, async (c: any) => {
    try {
      await requireDeveloper(c);
      const expired = (await listWithStats()).filter((j: any) => j.expired);
      for (const job of expired) {
        await kv.del(`${PLATFORM_JOB_PREFIX}${job.id}`);
        await kv.del(`${STATS_PREFIX}${job.id}`);
      }
      return c.json({ removed: expired.length });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:cleanup');
    }
  });

  // Public: count "Apply" clicks so the team can see interest. No personal data is stored.
  const trackClick = async (c: any) => {
    try {
      const id = c.req.param('id');
      const job = await kv.get(`${PLATFORM_JOB_PREFIX}${id}`);
      if (!job || isPlatformJobExpired(job)) return c.json({ ok: false }, 404);
      const key = `${STATS_PREFIX}${id}`;
      const stats = (await kv.get(key)) || { jobId: id, applyClicks: 0 };
      stats.applyClicks = (Number(stats.applyClicks) || 0) + 1;
      stats.lastClickAt = new Date().toISOString();
      await kv.set(key, stats);
      return c.json({ ok: true });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:click');
    }
  };
  on('post', '/public/jobs/:id/apply-click', trackClick);
}
