// Platform jobs: listings the Blumebyte developer team posts on the public job
// board for companies that don't have a Blumebyte subscription. Applicants
// never leave the site: they fill in a short form on Blumebyte (name, email,
// phone, consent), and only then see the employer's application email. Each
// form is stored as a lead the developer team can export.

export const PLATFORM_JOB_PREFIX = 'platform-job:';
const STATS_PREFIX = 'platform-job-stats:';
export const JOB_LEAD_PREFIX = 'job-lead:';
const UNLOCK_RATE_PREFIX = 'rate-limit:job-unlock:';
const UNLOCKS_PER_HOUR = 30;
const OPTOUT_PREFIX = 'job-alert-optout:';
const MAX_NEWSLETTER_CHARS = 20000;

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain text (blank line = new paragraph, bare https:// links become links) to simple email HTML. */
function messageToHtml(message: string) {
  return message
    .split(/\n{2,}/)
    .map((para) => {
      const html = escapeHtml(para.trim())
        .replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#1f3d31">$1</a>')
        .replace(/\n/g, '<br>');
      return `<p style="margin:0 0 14px;color:#1f2a24;line-height:1.55">${html}</p>`;
    })
    .join('');
}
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
  if (!value.applyEmail) return { error: 'An application email is required (applicants apply by email from Blumebyte).' };
  if (!EMAIL_RE.test(value.applyEmail)) return { error: `"${value.applyEmail}" is not a valid email address.` };
  // Links would send applicants off the site, so they are not used.
  value.applyUrl = '';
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
  /** "Name <address>" used as the sender for applicant emails. */
  emailFrom: string;
  /** Every path form the function may receive (with/without the function prefix). */
  routePaths: (path: string) => string[];
}

export function addPlatformJobRoutes(app: any, { kv, requireDeveloper, handleError, routePaths, emailFrom }: Deps) {
  const base = '/developer/platform-jobs';
  const on = (method: 'get' | 'post' | 'put' | 'delete', path: string, handler: (c: any) => any) => {
    for (const p of routePaths(path)) app[method](p, handler);
  };

  async function listWithStats() {
    const jobs = (await kv.getByPrefix(PLATFORM_JOB_PREFIX)) || [];
    const stats = (await kv.getByPrefix(STATS_PREFIX)) || [];
    const clicks = new Map<string, number>(stats.map((s: any) => [s.jobId, Number(s.applyClicks) || 0]));
    const leadCounts = new Map<string, number>(stats.map((s: any) => [s.jobId, Number(s.leads) || 0]));
    return jobs
      .filter((j: any) => j?.id)
      .map((j: any) => ({ ...j, applyClicks: clicks.get(j.id) || 0, leads: leadCounts.get(j.id) || 0, expired: isPlatformJobExpired(j), missingEmail: !j.applyEmail }))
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
          leads: jobs.reduce((sum: number, j: any) => sum + j.leads, 0),
          missingEmail: jobs.filter((j: any) => j.missingEmail).length,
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

  // Bulk actions on selected listings: { action: 'delete' | 'update', ids, changes }.
  // 'update' only applies the fields given in changes (blank = leave as is).
  on('post', `${base}/bulk`, async (c: any) => {
    try {
      const { user } = await requireDeveloper(c);
      const body = await c.req.json().catch(() => ({}));
      const ids: string[] = Array.isArray(body?.ids) ? body.ids.map((id: any) => clean(id, 80)).filter(Boolean).slice(0, 1000) : [];
      if (!ids.length) return c.json({ error: 'Select at least one listing.' }, 400);
      if (body?.action === 'delete') {
        for (const id of ids) {
          await kv.del(`${PLATFORM_JOB_PREFIX}${id}`);
          await kv.del(`${STATS_PREFIX}${id}`);
        }
        return c.json({ deleted: ids.length });
      }
      if (body?.action !== 'update') return c.json({ error: 'Unknown action.' }, 400);
      const changes = body?.changes || {};
      const allowed = ['location', 'employmentType', 'department', 'salaryRange', 'deadline', 'sourceName', 'applyInstructions', 'companyName'];
      const patch: Record<string, string> = {};
      for (const key of allowed) {
        const value = clean(changes[key], key === 'applyInstructions' ? 600 : 140);
        if (value) patch[key] = value;
      }
      if (patch.deadline && !DATE_RE.test(patch.deadline)) return c.json({ error: 'Deadline must be a date like 2027-01-31.' }, 400);
      if (!Object.keys(patch).length) return c.json({ error: 'Fill in at least one field to change.' }, 400);
      let updated = 0;
      const errors: string[] = [];
      for (const id of ids) {
        const key = `${PLATFORM_JOB_PREFIX}${id}`;
        const existing = await kv.get(key);
        if (!existing) continue;
        const parsed = validatePlatformJob({ ...existing, ...patch });
        if (parsed.error) {
          errors.push(`${existing.roleTitle || id}: ${parsed.error}`);
          continue;
        }
        await kv.set(key, buildRecord(parsed.value!, user.id, existing));
        updated++;
      }
      return c.json({ updated, errors: errors.slice(0, 20) });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:bulk');
    }
  });

  // Delete every expired listing in one go.
  on('post', `${base}/cleanup-expired`, async (c: any) => {
    try {
      await requireDeveloper(c);
      // Expired listings, plus old link-only listings that can't be applied to on Blumebyte.
      const expired = (await listWithStats()).filter((j: any) => j.expired || j.missingEmail);
      for (const job of expired) {
        await kv.del(`${PLATFORM_JOB_PREFIX}${job.id}`);
        await kv.del(`${STATS_PREFIX}${job.id}`);
      }
      return c.json({ removed: expired.length });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:cleanup');
    }
  });

  // Leads collected by the apply form, newest first.
  on('get', `${base}/leads`, async (c: any) => {
    try {
      await requireDeveloper(c);
      const leads = ((await kv.getByPrefix(JOB_LEAD_PREFIX)) || [])
        .filter((l: any) => l?.id)
        .sort((a: any, b: any) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return c.json({ leads, total: leads.length, marketingOptIns: leads.filter((l: any) => l.marketingConsent).length });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:leads');
    }
  });

  on('delete', `${base}/leads/:leadId`, async (c: any) => {
    try {
      await requireDeveloper(c);
      await kv.del(`${JOB_LEAD_PREFIX}${c.req.param('leadId')}`);
      return c.json({ success: true });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:lead-delete');
    }
  });

  async function subscribedRecipients() {
    const leads = ((await kv.getByPrefix(JOB_LEAD_PREFIX)) || []).filter((l: any) => l?.email && l.marketingConsent);
    const optouts = new Set(((await kv.getByPrefix(OPTOUT_PREFIX)) || []).map((o: any) => String(o?.email || '').toLowerCase()));
    const byEmail = new Map<string, any>();
    for (const lead of leads.sort((a: any, b: any) => Date.parse(b.createdAt) - Date.parse(a.createdAt))) {
      const email = String(lead.email).toLowerCase();
      if (!optouts.has(email) && !byEmail.has(email)) byEmail.set(email, lead);
    }
    return Array.from(byEmail.values());
  }

  // Email the applicants who agreed to job alerts. { subject, message, test }:
  // test: true sends one copy to the signed-in developer only.
  on('post', `${base}/leads/send`, async (c: any) => {
    try {
      const { user } = await requireDeveloper(c);
      const apiKey = Deno.env.get('RESEND_API_KEY');
      if (!apiKey) return c.json({ error: 'Email sending is not set up (RESEND_API_KEY is missing).' }, 503);
      const body = await c.req.json().catch(() => ({}));
      const subject = clean(body?.subject, 160);
      const message = clean(body?.message, MAX_NEWSLETTER_CHARS);
      if (!subject) return c.json({ error: 'Add a subject.' }, 400);
      if (message.length < 10) return c.json({ error: 'Write a message.' }, 400);

      const unsubBase = `${Deno.env.get('SUPABASE_URL') || ''}/functions/v1/make-server-a35148f0/public/job-alerts/unsubscribe?t=`;
      const build = (to: string, name: string, token: string) => {
        const unsubUrl = `${unsubBase}${encodeURIComponent(token)}`;
        return {
          from: emailFrom,
          to,
          subject,
          html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
  <div style="background:#1f3d31;padding:18px 26px;border-radius:8px 8px 0 0"><h2 style="color:#fff;margin:0;font-size:18px">Blumebyte Jobs</h2></div>
  <div style="padding:22px 26px;border:1px solid #e5e1d6;border-top:none;border-radius:0 0 8px 8px">
    <p style="margin:0 0 14px;color:#1f2a24">Hello${name ? ` ${escapeHtml(name.split(' ')[0])}` : ''},</p>
    ${messageToHtml(message)}
    <p style="color:#6b7280;font-size:12px;margin-top:22px;border-top:1px solid #eee;padding-top:14px">
      You're receiving this because you asked for job alerts when applying for a job on Blumebyte.
      <a href="${unsubUrl}" style="color:#6b7280">Unsubscribe</a>.
    </p>
  </div>
</div>`,
          headers: { 'List-Unsubscribe': `<${unsubUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        };
      };

      let emails: any[];
      if (body?.test === true) {
        if (!user?.email) return c.json({ error: 'Your account has no email address for the test.' }, 400);
        emails = [build(user.email, user.user_metadata?.name || '', 'test')];
      } else {
        const recipients = await subscribedRecipients();
        if (!recipients.length) return c.json({ error: 'No subscribed applicants to email yet.' }, 400);
        emails = recipients.map((r: any) => build(r.email, r.fullName, r.unsubToken || `lead:${r.id}`));
      }

      let sent = 0;
      const failures: string[] = [];
      for (let i = 0; i < emails.length; i += 100) {
        const chunk = emails.slice(i, i + 100);
        const res = await fetch('https://api.resend.com/emails/batch', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(chunk),
        });
        if (res.ok) sent += chunk.length;
        else failures.push((await res.text().catch(() => '')).slice(0, 300) || `HTTP ${res.status}`);
      }
      if (body?.test !== true) {
        await kv.set(`job-alert-campaign:${crypto.randomUUID()}`, {
          subject, sent, failed: emails.length - sent, sentBy: user?.id, sentAt: new Date().toISOString(),
        });
      }
      if (!sent) return c.json({ error: `Sending failed: ${failures[0] || 'unknown error'}` }, 502);
      return c.json({ sent, failed: emails.length - sent, errors: failures.slice(0, 3) });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:send');
    }
  });

  on('get', `${base}/leads/recipients`, async (c: any) => {
    try {
      await requireDeveloper(c);
      return c.json({ subscribed: (await subscribedRecipients()).length });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:recipients');
    }
  });

  // Public one-click unsubscribe from job-alert emails (GET from the link, POST from mail apps).
  const unsubscribe = async (c: any) => {
    const page = (text: string, status = 200) =>
      c.html(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Blumebyte job alerts</title><body style="font-family:Arial,sans-serif;max-width:520px;margin:15vh auto;padding:0 20px;color:#1f2a24"><h1 style="font-size:20px">Blumebyte job alerts</h1><p>${text}</p><p><a href="https://hr.blumebyte.com/hirings" style="color:#1f3d31">Browse jobs</a></p></body>`, status);
    try {
      const token = clean(c.req.query('t'), 80);
      if (!token || token === 'test') return page('This was a test email, so there is nothing to unsubscribe from.');
      const leads = (await kv.getByPrefix(JOB_LEAD_PREFIX)) || [];
      const match = leads.find((l: any) => l?.unsubToken === token || `lead:${l?.id}` === token);
      if (!match) return page('This unsubscribe link is not valid or has already been used.', 404);
      const email = String(match.email).toLowerCase();
      await kv.set(`${OPTOUT_PREFIX}${email}`, { email, at: new Date().toISOString() });
      for (const lead of leads.filter((l: any) => String(l?.email).toLowerCase() === email && l.marketingConsent)) {
        await kv.set(`${JOB_LEAD_PREFIX}${lead.id}`, { ...lead, marketingConsent: false, unsubscribedAt: new Date().toISOString() });
      }
      return page('You have been unsubscribed. You won\'t receive any more job-alert emails from Blumebyte.');
    } catch (e) {
      return handleError(e, c, 'platform-jobs:unsubscribe');
    }
  };
  on('get', '/public/job-alerts/unsubscribe', unsubscribe);
  on('post', '/public/job-alerts/unsubscribe', unsubscribe);

  // Public: the applicant fills in the form, we store the lead and return the
  // employer's email and instructions.
  on('post', '/public/jobs/:id/unlock', async (c: any) => {
    try {
      const id = c.req.param('id');
      const job = await kv.get(`${PLATFORM_JOB_PREFIX}${id}`);
      if (!job || isPlatformJobExpired(job) || !job.applyEmail) return c.json({ error: 'This job is no longer available.' }, 404);
      const body = await c.req.json().catch(() => ({}));
      const fullName = clean(body?.fullName, 120);
      const email = clean(body?.email, 200).toLowerCase();
      const phone = clean(body?.phone, 40);
      const location = clean(body?.location, 120);
      if (fullName.length < 2) return c.json({ error: 'Enter your full name.' }, 400);
      if (!EMAIL_RE.test(email)) return c.json({ error: 'Enter a valid email address.' }, 400);
      if (phone && !/^[+()\d\s-]{7,20}$/.test(phone)) return c.json({ error: 'Enter a valid phone number.' }, 400);
      if (body?.termsAccepted !== true) return c.json({ error: 'Please accept the terms to continue.' }, 400);
      if (body?.marketingConsent !== true) return c.json({ error: 'Please agree to receive job alerts and offers to continue.' }, 400);

      const ip = (c.req.header('x-forwarded-for') || c.req.header('x-real-ip') || 'unknown').split(',')[0].trim();
      const rateKey = `${UNLOCK_RATE_PREFIX}${ip}`;
      const rate = (await kv.get(rateKey).catch(() => null)) as any;
      const windowStart = rate && Date.now() - Date.parse(rate.windowStart) < 3_600_000 ? rate.windowStart : new Date().toISOString();
      const count = rate && rate.windowStart === windowStart ? Number(rate.count) || 0 : 0;
      if (count >= UNLOCKS_PER_HOUR) return c.json({ error: 'Too many requests. Please try again in an hour.' }, 429);
      await kv.set(rateKey, { windowStart, count: count + 1 });

      const lead = {
        id: crypto.randomUUID(),
        jobId: id,
        roleTitle: job.roleTitle,
        companyName: job.companyName,
        fullName,
        email,
        phone,
        location,
        termsAccepted: true,
        marketingConsent: true,
        consentText: clean(body?.consentText, 600),
        unsubToken: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
      };
      await kv.set(`${JOB_LEAD_PREFIX}${lead.id}`, lead);
      // Agreeing again on a new form re-subscribes someone who opted out earlier.
      await kv.del(`${OPTOUT_PREFIX}${email}`).catch(() => {});

      const statsKey = `${STATS_PREFIX}${id}`;
      const stats = (await kv.get(statsKey)) || { jobId: id, applyClicks: 0 };
      stats.applyClicks = (Number(stats.applyClicks) || 0) + 1;
      stats.leads = (Number(stats.leads) || 0) + 1;
      stats.lastClickAt = lead.createdAt;
      await kv.set(statsKey, stats);

      return c.json({
        applyEmail: job.applyEmail,
        applyInstructions: job.applyInstructions || '',
        roleTitle: job.roleTitle,
        companyName: job.companyName,
        deadline: job.deadline || null,
      });
    } catch (e) {
      return handleError(e, c, 'platform-jobs:unlock');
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
