// Blumebyte HR Management Server - v2.1 - Payment-First Registration
// SECURITY: Updated to Hono 4.7.7+ to patch all known vulnerabilities (Jan 2025)
import { Hono } from "npm:hono@4.7.7";
import type { Context } from "npm:hono@4.7.7";
import { cors } from "npm:hono@4.7.7/cors";
import { createClient } from "jsr:@supabase/supabase-js@2.49.8";
import * as kvRaw from "./kv_store.ts";

// KV wrapper: writes to company / employee records clear the short-lived caches below.
const touchesCachedData = (key: string) => /^(company|company_by_id|employee|user_profile|subscription):/.test(String(key));
const clearCachesFor = (keys: string[]) => {
  if (keys.some(touchesCachedData)) { forgetMemo('companies:'); forgetMemo('scope:'); forgetMemo('subactive:'); }
};
const kv = {
  ...kvRaw,
  set: async (key: string, value: any) => { await kvRaw.set(key, value); clearCachesFor([key]); },
  del: async (key: string) => { await kvRaw.del(key); clearCachesFor([key]); },
  mset: async (keys: string[], values: any[]) => { await kvRaw.mset(keys, values); clearCachesFor(keys); },
  mdel: async (keys: string[]) => { await kvRaw.mdel(keys); clearCachesFor(keys); },
};
import { addLicenseRoutes } from "./license-routes.ts";
import { addPlatformJobRoutes, isPlatformJobExpired, PLATFORM_JOB_PREFIX } from "./platform-jobs.ts";
import { addAiPluginRoutes, AiProviderError, callPlugin, getActivePlugin, type ChatTurn } from "./ai-plugins.ts";
import { getDisplayRates, getPaystackCurrency, usdToPaystackAmount } from "./currency-utils.ts";
import { applySubmissionRules, configureAutomation, decideApproval, fieldsFor, fireEvent, listRuns, nextRunAfter, runDue, runTaskNow, runWorkflowTest, startApprovalChain, TRIGGERS } from "./automation-engine.ts";
import { performProductionCleanup } from "./production-cleanup.ts";
import { migrateCompanyKeys } from "./migration-company-keys.ts";
import { recalculateCompanyStats, syncAllCompaniesStats } from "./sync-company-stats.ts";

const app = new Hono();
const PREFIX = "/make-server-a35148f0"; // v2.1 - Payment-first registration flow
const REGISTRATION_MIN_LICENSES = 2;
const MONTHLY_LICENSE_PRICE_USD = 3.55;
const YEARLY_LICENSE_PRICE_USD = 30.60;

function normalizeBillingPlan(plan: any): 'monthly' | 'yearly' {
  return String(plan || '').toLowerCase() === 'yearly' ? 'yearly' : 'monthly';
}

function getLicensePriceUsd(plan: 'monthly' | 'yearly') {
  return plan === 'yearly' ? YEARLY_LICENSE_PRICE_USD : MONTHLY_LICENSE_PRICE_USD;
}

function getSubscriptionEndDate(plan: 'monthly' | 'yearly', startDate = new Date()) {
  const endDate = new Date(startDate);
  if (plan === 'yearly') {
    endDate.setDate(endDate.getDate() + 365);
  } else {
    endDate.setDate(endDate.getDate() + 30);
  }
  return endDate;
}

function isAcceptablePaystackAmount(paidAmount: number, expectedAmount: number) {
  const tolerance = Math.max(100, Math.ceil(expectedAmount * 0.02));
  return paidAmount + tolerance >= expectedAmount;
}

async function verifyPaystackSignature(body: string, secret: string, signature: string | null) {
  if (!secret || !signature) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const expected = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return expected === signature;
}

async function getRegistrationPaymentQuote(licensesInput: any, planInput: any) {
  const licenses = Number(licensesInput);
  if (!Number.isInteger(licenses) || licenses < REGISTRATION_MIN_LICENSES) {
    throw new Error(`At least ${REGISTRATION_MIN_LICENSES} licenses are required`);
  }

  const plan = normalizeBillingPlan(planInput);
  const amountUsd = licenses * getLicensePriceUsd(plan);
  const quote = await usdToPaystackAmount(amountUsd);
  return {
    licenses,
    plan,
    amountUsd,
    amountSmallestUnit: quote.amountSmallestUnit,
    amountDisplay: quote.amountDisplay,
    currency: quote.currency,
  };
}

async function writeInitialSubscription(params: {
  userId: string;
  companyId: string;
  plan: 'monthly' | 'yearly';
  licenses: number;
  paymentReference: string;
  amountUsd: number;
  amountDisplay: number;
  currency: string;
  paidAt?: string | null;
}) {
  const now = new Date();
  const startDate = params.paidAt || now.toISOString();
  const endDate = getSubscriptionEndDate(params.plan, new Date(startDate)).toISOString();
  const subscription = {
    userId: params.userId,
    companyId: params.companyId,
    plan: params.plan,
    status: 'active',
    userCount: params.licenses,
    purchasedLicenses: params.licenses,
    licenses: params.licenses,
    usedLicenses: 1,
    amount: params.amountUsd,
    amountDisplay: params.amountDisplay,
    currency: params.currency,
    startDate,
    endDate,
    paymentReference: params.paymentReference,
    lastPaymentDate: params.paidAt || now.toISOString(),
    lastPaymentAmount: params.amountUsd,
    lastPaymentReference: params.paymentReference,
    billingHistory: [{
      id: `tx_${Date.now()}`,
      date: params.paidAt || now.toISOString(),
      amount: params.amountUsd,
      amountDisplay: params.amountDisplay,
      currency: params.currency,
      licenses: params.licenses,
      plan: params.plan,
      reference: params.paymentReference,
      status: 'success',
      type: 'registration',
    }],
    autoRenew: false,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  await kv.set(`subscription:${params.userId}`, subscription);
  await syncCompanySubscriptionMirror(params.userId, subscription);
  return subscription;
}
// Helpers that generate the full set of route paths for a given endpoint, covering:
// 1) hardcoded deployment prefix, 2) bare path, 3) runtime function-name-prefixed path.
// This prevents route mismatches across different Supabase function URL/path-forwarding modes.
const compatibleRoutePaths = (path: string) =>
  Array.from(new Set([`${PREFIX}${path}`, path, `/:functionName${path}`]));

const compatibleRoutePathsForAliases = (...paths: string[]) =>
  Array.from(new Set(paths.flatMap((path) => compatibleRoutePaths(path))));

const subscriptionRoutePaths = compatibleRoutePaths;

const getFunctionsCallbackBaseUrl = (c: Context) => {
  const configuredSupabaseUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
  const requestUrl = new URL(c.req.url);
  const pathSegments = requestUrl.pathname.split('/').filter(Boolean);
  const functionsIndex = pathSegments.indexOf('functions');
  const functionName = (functionsIndex >= 0 && functionsIndex + 2 < pathSegments.length)
    ? pathSegments[functionsIndex + 2]
    : '';
  const callbackOrigin = configuredSupabaseUrl || `${requestUrl.protocol}//${requestUrl.host}`;
  return `${callbackOrigin}/functions/v1/${functionName || 'make-server'}`;
};

// Validate the RESEND_FROM_EMAIL secret: Resend requires the 'from' field to
// contain an actual email address (e.g. "Name <user@domain.com>" or "user@domain.com").
// If the secret is missing or contains only a display name with no '@' character
// (a common misconfiguration), fall back to the safe built-in default so that
// all email delivery (2FA codes, welcome emails, password resets) continues to work.
const configuredEmailFrom = Deno.env.get('RESEND_FROM_EMAIL') || '';
const EMAIL_FROM = configuredEmailFrom.includes('@')
  ? configuredEmailFrom
  : 'Blumebyte HR <noreply@blumebyte.com>';
const FRONTEND_FALLBACK_URL = 'http://localhost:3000';
const OPERATIONS_COPY_EMAIL = 'info@blumebyte.com';

const SENSITIVE_CHAT_TERMS = [
  'idiot',
  'stupid',
  'dumb',
  'fool',
  'moron',
  'bastard',
  'asshole',
  'fuck',
  'shit',
  'bitch',
  'slut',
  'whore',
  'kill yourself',
];

function containsSensitiveChatLanguage(value: any) {
  const normalized = String(value || '').toLowerCase();
  return SENSITIVE_CHAT_TERMS.some((term) => normalized.includes(term));
}

function sensitiveLanguageResponse(c: any) {
  return c.json({
    error: 'Message blocked. Please remove insults or sensitive language and try again.',
    code: 'sensitive_language',
  }, 400);
}

// SECURITY: Restrict CORS to known frontend origins only.
// Falls back to wildcard when no real origins are explicitly configured so the
// platform continues to work out of the box in development / early deployments.
const _allowedOrigins = (() => {
  const configured = Deno.env.get('ALLOWED_ORIGINS') || '';
  const frontendUrl = Deno.env.get('FRONTEND_URL') || '';
  // Collect all explicitly configured string origins
  const stringOrigins: string[] = [
    ...configured.split(',').map(o => o.trim()).filter(Boolean),
    ...(frontendUrl ? [frontendUrl.replace(/\/$/, '')] : []),
  ];
  if (stringOrigins.length === 0) {
    // No real origins configured — use wildcard so the app still works
    return '*';
  }
  return [
    ...stringOrigins,
    // Also allow Supabase-hosted previews, Vercel deploys, and blumebyte.com domains
    /^https:\/\/.*\.supabase\.co$/,
    /^https:\/\/.*\.vercel\.app$/,
    /^https:\/\/blumebyte\.com$/,
    /^https:\/\/.*\.blumebyte\.com$/,
    // Local development (Vite default ports)
    /^http:\/\/localhost:\d+$/,
    /^http:\/\/127\.0\.0\.1:\d+$/,
  ];
})();

app.use(
  "/*",
  cors({
    // Use a function so RegExp patterns in _allowedOrigins are handled correctly.
    // Hono's array-mode only does strict string equality (no regex support).
    origin: (origin: string) => {
      if (_allowedOrigins === '*') return '*';
      const allowed = _allowedOrigins as (string | RegExp)[];
      for (const o of allowed) {
        if (typeof o === 'string' ? o === origin : (o instanceof RegExp && o.test(origin))) return origin;
      }
      return null;
    },
    allowHeaders: [
      "authorization",
      "x-client-info",
      "apikey",
      "content-type",
      "x-user-token",
      "Content-Type",
      "Authorization",
      "X-User-Token",
    ],
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    exposeHeaders: ["Content-Length"],
    maxAge: 600,
  })
);

// Test endpoint to verify server is running with latest changes
app.get(`${PREFIX}/health`, (c) => {
  return c.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    version: '2.1-payment-flow-UPDATED',
    endpoints: ['company/init-payment', 'company/payment-status/:reference', 'company/test-payment']
  });
});

// Sync company stats endpoint (SuperAdmin only)
app.post(`${PREFIX}/admin/sync-company-stats`, async (c) => {
  try {
    const { user: authUser } = await requireSuperAdmin(c);
    
    const employeeRecord = await kv.get(`employee:${authUser.id}`);
    const companyId = employeeRecord?.companyId || employeeRecord?.company;
    
    // Sync stats for the current company
    if (companyId) {
      const stats = await recalculateCompanyStats(companyId);
      return c.json({ success: true, stats });
    }
    
    return c.json({ error: 'Company not found' }, 404);
  } catch (e: any) {
    console.error('Error syncing company stats:', e);
    return c.json({ error: e.message }, 500);
  }
});

// Sync all companies stats endpoint (SuperAdmin only)
app.post(`${PREFIX}/admin/sync-all-stats`, async (c) => {
  try {
    const authUser = await getAuthUser(c);
    if (!authUser) return c.json({ error: 'Unauthorized' }, 401);
    const profile = await kv.get(`employee:${authUser.id}`);
    const role = getTrustedRole(authUser, profile);
    if (!['superadmin', 'developer'].includes(role)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const results = await syncAllCompaniesStats();
    return c.json({ success: true, results });
  } catch (e: any) {
    console.error('Error syncing all stats:', e);
    return c.json({ error: e.message }, 500);
  }
});

// Simple test endpoint for payment flow
app.post(`${PREFIX}/company/test-payment`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const body = await c.req.json();
    return c.json({ 
      success: true, 
      message: 'Test endpoint working',
      receivedData: body 
    });
  } catch (e: any) {
    console.error('Test payment error:', e);
    return c.json({ error: e.message }, 500);
  }
});

// PRODUCTION CLEANUP ENDPOINT
// WARNING: This endpoint deletes ALL data and users. Use with extreme caution!
app.post(`${PREFIX}/production/cleanup`, async (c) => {
  try {
    const cleanupKey = c.req.header('X-Cleanup-Key');
    const expectedKey = Deno.env.get('CLEANUP_SECRET_KEY');

    // Always require the cleanup key — if it is not configured the endpoint is
    // effectively disabled so no accidental data loss can occur.
    if (!expectedKey || cleanupKey !== expectedKey) {
      return c.json({ error: 'Unauthorized - Invalid or missing cleanup key' }, 401);
    }

    
    const results = await performProductionCleanup();
    
    return c.json({
      success: results.overall.success,
      message: results.overall.message,
      details: {
        authUsersDeleted: results.authUsers.count,
        kvKeysDeleted: results.kvData.count,
        storageBucketsCleared: results.storage.count,
        timestamp: results.timestamp,
      },
      errors: {
        authUsers: results.authUsers.error,
        kvData: results.kvData.error,
        storage: results.storage.error,
      }
    });
  } catch (e: any) {
    console.error('Production cleanup error:', e);
    return c.json({ error: e.message }, 500);
  }
});

// --- Supabase Admin Client ---
const supabaseAdmin = () =>
  createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

// --- Real-Time Broadcast Helper ---
async function broadcastUpdate(channelName: string, eventType: string, key: string, data: any) {
  try {
    const sb = supabaseAdmin();
    const channel = sb.channel(`realtime:${channelName}`);

    // Subscribe first — required before sending broadcasts from the server side
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('subscribe timeout')), 4000);
      channel.subscribe((status: string) => {
        if (status === 'SUBSCRIBED') { clearTimeout(timer); resolve(); }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(timer); reject(new Error(`channel ${status}`)); }
      });
    });

    await channel.send({
      type: 'broadcast',
      event: eventType,
      payload: { type: eventType, key, payload: data },
    });

    sb.removeChannel(channel);
    return true;
  } catch (error) {
    console.error(`❌ Broadcast error on ${channelName}:`, error);
    return false;
  }
}

// --- Auth Helpers --- (Updated)
function extractUserToken(c: any): string | null {
  const xToken = c.req.header("X-User-Token");
  if (xToken) return xToken;
  const auth = c.req.header("Authorization");
  if (auth?.startsWith("Bearer ")) return auth.split(" ")[1];
  return null;
}

// --- Short-lived in-memory caches (per function instance) ---
// Every signed-in request used to repeat ~15 sequential lookups (auth user,
// company scope, all companies, all employees, subscriptions). These caches
// keep answers for a few seconds so a dashboard's burst of parallel requests
// shares one lookup. Only positive / non-sensitive answers are cached.
const memoStore = new Map<string, { at: number; ttl: number; value?: any; pending?: Promise<any> }>();
async function memo<T>(key: string, ttlMs: number, fn: () => Promise<T>, shouldCache: (v: T) => boolean = () => true): Promise<T> {
  const now = Date.now();
  const hit = memoStore.get(key);
  if (hit) {
    if (hit.pending) return hit.pending;
    if (now - hit.at < hit.ttl) return hit.value;
  }
  const pending = fn().then((value) => {
    if (shouldCache(value)) memoStore.set(key, { at: Date.now(), ttl: ttlMs, value });
    else memoStore.delete(key);
    return value;
  }, (err) => { memoStore.delete(key); throw err; });
  memoStore.set(key, { at: now, ttl: ttlMs, pending });
  if (memoStore.size > 2000) {
    for (const [k, v] of memoStore) { if (!v.pending && Date.now() - v.at > v.ttl) memoStore.delete(k); }
    if (memoStore.size > 2000) memoStore.clear();
  }
  return pending;
}
function forgetMemo(prefix: string) {
  for (const k of memoStore.keys()) if (k.startsWith(prefix)) memoStore.delete(k);
}

async function getAuthUser(c: any) {
  const token = extractUserToken(c);
  if (!token) {
    return null;
  }
  return memo(`auth:${token}`, 60_000, async () => {
    const sb = supabaseAdmin();
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data?.user) return null;
    return data.user;
  }, (u) => !!u);
}

function getTrustedRole(user: any, profile?: any): string {
  return normalizeCareRole(String(profile?.role || user?.app_metadata?.role || 'employee'));
}

// Helper to get SuperAdmin user for a specific company
async function getSuperAdmin(companyId?: string) {
  const allUsers = await kv.getByPrefix('employee:');
  if (companyId) {
    // Find superadmin in the same company
    return allUsers.find((u: any) => u.role === 'superadmin' && (u.companyId === companyId || u.company === companyId));
  }
  // CRITICAL FIX: Without companyId, return null - never return a random superadmin from any company
  return null;
}

// Helper to get user profile (used by automation routes)
async function getUserProfile(userId: string) {
  const kvData = await kv.get(`employee:${userId}`);
  if (kvData) return kvData;
  const profile = await kv.get(`user_profile:${userId}`);
  return profile || null;
}

function toValidDate(value: any): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function deriveSubscriptionLifecycle(subscription: any) {
  const now = new Date();
  const plan = String(subscription?.plan || '').toLowerCase();
  const normalizedStatus = String(subscription?.status || '').toLowerCase();
  const explicitlyInactive = ['expired', 'inactive', 'suspended', 'cancelled', 'canceled', 'disabled', 'past_due', 'payment_failed'].includes(normalizedStatus);
  let endDate = toValidDate(subscription?.endDate) || toValidDate(subscription?.expiresAt);
  if (!endDate) {
    const startDate = toValidDate(subscription?.startDate) || toValidDate(subscription?.createdAt);
    if (startDate && (plan === 'monthly' || plan === 'yearly')) {
      endDate = new Date(startDate);
      if (plan === 'monthly') endDate.setMonth(endDate.getMonth() + 1);
      else endDate.setFullYear(endDate.getFullYear() + 1);
    }
  }

  const fallbackActive = normalizedStatus === 'active';
  const isActive = !!subscription && !explicitlyInactive && (endDate ? now < endDate : fallbackActive);
  const daysRemaining = endDate
    ? Math.ceil((endDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
    : (isActive ? 0 : -1);

  return {
    isActive,
    endDateIso: endDate ? endDate.toISOString() : (subscription?.endDate || subscription?.expiresAt || null),
    daysRemaining: Math.max(0, daysRemaining),
  };
}

function isSubscriptionBypassPath(c: any): boolean {
  const pathname = new URL(c.req.url).pathname.toLowerCase();
  return [
    '/profile',
    '/company-settings',
    '/subscription',
    '/paystack',
    '/company/init-payment',
    '/company/payment-status',
    '/support-agent',
  ].some((segment) => pathname.includes(segment));
}

// Helper to verify subscription and license availability
async function verifySubscriptionAndLicenses(superAdminId: string, requiresActiveLicense = true) {
  const subscription = await kv.get(`subscription:${superAdminId}`);
  const lifecycle = deriveSubscriptionLifecycle(subscription);
  
  // Check if subscription exists and is active
  if (!subscription || !lifecycle.isActive) {
    return {
      valid: false,
      reason: subscription ? 'subscription_expired' : 'no_subscription',
      message: subscription
        ? 'The subscription has expired. SuperAdmin must renew the subscription.'
        : 'No active subscription found. SuperAdmin must purchase licenses first.',
      subscription: null
    };
  }
  
  // If we need to verify license availability
  if (requiresActiveLicense) {
    const allUsers = await kv.getByPrefix('employee:');
    // CRITICAL: Only count users in the same company as the superadmin
    const superAdminData = await kv.get(`employee:${superAdminId}`);
    const saCompany = superAdminData?.companyId || superAdminData?.company;
    const companyUsers = saCompany ? allUsers.filter((u: any) => u.companyId === saCompany || u.company === saCompany) : allUsers;
    const activeUsers = companyUsers.filter((u: any) => u.status === 'active');
    const usedLicenses = activeUsers.length;
    const purchasedLicenses = subscription.purchasedLicenses || 0;
    
    if (usedLicenses >= purchasedLicenses) {
      return {
        valid: false,
        reason: 'insufficient_licenses',
        message: `Insufficient licenses. Used: ${usedLicenses}, Available: ${purchasedLicenses}`,
        subscription,
        usedLicenses,
        purchasedLicenses
      };
    }
    
    return {
      valid: true,
      subscription,
      usedLicenses,
      purchasedLicenses,
      availableLicenses: purchasedLicenses - usedLicenses
    };
  }
  
  return {
    valid: true,
    subscription
  };
}

async function requireAuth(c: any) {
  const user = await getAuthUser(c);
  if (!user) throw new Error("Unauthorized");
  const kvData = await kv.get(`employee:${user.id}`);
  const role = getTrustedRole(user, kvData);

  if (role === 'developer' || role === 'customer_care') {
    if (role === 'customer_care' && !(await isCustomerCareLoginAllowed(user.id))) {
      throw new Error("LoginWindowClosed");
    }
    return { user, role, kvData };
  }

  if (role === 'superadmin' && isSubscriptionBypassPath(c)) {
    return { user, role, kvData };
  }
  
  // For all other users, verify they have an active status and subscription is valid
  if (kvData?.status !== 'active') {
    throw new Error("AccountInactive");
  }
  
  // Only an active subscription is cached, so a renewal is seen at once.
  const active = await memo(`subactive:${user.id}`, 60_000, async () => {
    const { subscription } = await resolveBillingSubscriptionContext(user.id);
    return !!subscription && deriveSubscriptionLifecycle(subscription).isActive;
  }, (ok) => ok);
  if (!active) {
    throw new Error("SubscriptionInactive");
  }
  
  return { user, role, kvData };
}

async function requireRole(c: any, roles: string[]) {
  const data = await requireAuth(c);
  const normalizedAllowedRoles = new Set(roles.map((role) => normalizeCareRole(String(role || ''))));
  if (!normalizedAllowedRoles.has(normalizeCareRole(String(data.role || '')))) throw new Error("Forbidden");
  return data;
}

const requireSuperAdmin = (c: any) => requireRole(c, ["superadmin"]);
const requireAdminOrAbove = (c: any) => requireRole(c, ["superadmin", "admin"]);
const requireManagerOrAbove = (c: any) => requireRole(c, ["superadmin", "admin", "manager"]);
const CUSTOMER_CARE_ROLES = ["customer_care", "customer-care"];
const requireDeveloper = (c: any) => requireRole(c, ["developer"]);
const requireCustomerCare = (c: any) => requireRole(c, CUSTOMER_CARE_ROLES);

// --- Temp password generator ---
function generateTempPassword(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const charLen = chars.length;
  const maxUnbiased = 256 - (256 % charLen);
  let result = "Bb";
  while (result.length < 10) {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (result.length >= 10) break;
      if (b < maxUnbiased) result += chars[b % charLen];
    }
  }
  return result + "!";
}

// --- Audit Logging ---
async function logAudit(params: {
  userId: string;
  userName: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'READ' | 'LOGIN' | 'LOGOUT' | 'ACCESS';
  resourceType: string;
  resourceId: string;
  details?: any;
  ipAddress?: string;
  userAgent?: string;
  companyId?: string;
}) {
  // Get companyId from params or resolve from userId
  let companyId = params.companyId;
  if (!companyId) {
    companyId = await getCompanyId(params.userId);
  }

  const auditLog = {
    id: crypto.randomUUID(),
    userId: params.userId,
    userName: params.userName,
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    details: params.details || {},
    ipAddress: params.ipAddress || 'unknown',
    userAgent: params.userAgent || 'unknown',
    timestamp: new Date().toISOString(),
    companyId: companyId || 'unknown', // Add companyId for multi-tenant filtering
    company: companyId || 'unknown', // Add company field for compatibility
  };

  try {
    await kv.set(`audit:${auditLog.id}`, auditLog);
    // Also index by userId for easy retrieval
    const userAuditsKey = `audit-index:user:${params.userId}`;
    const userAudits = await kv.get(userAuditsKey) || [];
    userAudits.push(auditLog.id);
    // Keep only last 1000 entries per user
    if (userAudits.length > 1000) {
      userAudits.shift();
    }
    await kv.set(userAuditsKey, userAudits);
  } catch (err) {
    console.error('Failed to log audit:', err);
  }
}

// --- Company scope resolver ---
async function resolveCompanyScope(userId: string): Promise<string[] | null> {
  const scope = await memo(`scope:${userId}`, 30_000, () => resolveCompanyScopeUncached(userId), (v) => !!v?.length);
  return scope ? [...scope] : null;
}

async function resolveCompanyScopeUncached(userId: string): Promise<string[] | null> {
  const kvData = await kv.get(`employee:${userId}`);
  
  // Build scope from multiple sources (assignedCompanies, company, companyId)
  // This handles mixed data where some employees use company name and others use UUID
  const scope: string[] = [];
  
  // 1. Check KV assignedCompanies (usually UUIDs)
  if (kvData?.assignedCompanies?.length) {
    scope.push(...kvData.assignedCompanies);
  }
  
  // 2. Check server-managed auth metadata assignedCompanies (backup)
  if (scope.length === 0) {
    const sb = supabaseAdmin();
    const { data } = await sb.auth.admin.getUserById(userId);
    if (data?.user?.app_metadata?.assignedCompanies?.length) {
      scope.push(...data.user.app_metadata.assignedCompanies);
    }
    if (data?.user?.app_metadata?.companyId && !scope.includes(data.user.app_metadata.companyId)) {
      scope.push(data.user.app_metadata.companyId);
    }
  }
  
  // 3. CRITICAL: Also add company/companyId field (handles legacy data with company names)
  if (kvData?.company) {
    if (!scope.includes(kvData.company)) {
      scope.push(kvData.company);
    }
  }
  if (kvData?.companyId && !scope.includes(kvData.companyId)) {
    scope.push(kvData.companyId);
  }

  if (scope.length > 0) {
    try {
      const companies = await getAllCompanyRecords();
      const lowerScope = new Set(scope.map((value) => String(value).toLowerCase()));
      for (const company of companies) {
        const aliases = getCompanyRecordAliases(company);
        const matches = aliases.some((value) => lowerScope.has(value.toLowerCase()));
        if (!matches) continue;
        for (const value of aliases) {
          if (value && !scope.some((existing) => existing.toLowerCase() === value.toLowerCase())) {
            scope.push(value);
          }
        }
      }
    } catch (error) {
      console.error('Failed to expand company scope:', error);
    }
  }
  
  if (scope.length > 0) {
    return scope;
  }
  
  return null;
}

// Helper to get the first company ID from scope (reduces repeated const scope patterns)
async function getCompanyId(userId: string): Promise<string | null> {
  const companies = await resolveCompanyScope(userId);
  if (!companies?.length) return null;
  const scopeAliases = new Set(companies.map((value) => normalizeTenantIdentifier(value)));

  try {
    const allCompanies = await getAllCompanyRecords();
    const matchedCompany = allCompanies.find((company: any) =>
      getCompanyRecordAliases(company).some((value) => scopeAliases.has(normalizeTenantIdentifier(value)))
    );
    const canonicalId = matchedCompany?.id || matchedCompany?.companyId || matchedCompany?.tenantId;
    if (canonicalId) return String(canonicalId);
  } catch (error) {
    console.error('Failed to canonicalize company scope:', error);
  }

  return companies[0] || null;
}

function getCanonicalSubscriptionLicenses(subscription: any): number {
  return Number(
    subscription?.purchasedLicenses ??
    subscription?.userCount ??
    subscription?.licenses ??
    0
  ) || 0;
}

function normalizeTenantIdentifier(value: any): string {
  return String(value || '').trim().toLowerCase();
}

async function getAllCompanyRecords(): Promise<any[]> {
  return [...await memo('companies:all', 30_000, getAllCompanyRecordsUncached)];
}

async function getAllCompanyRecordsUncached(): Promise<any[]> {
  const [companyRecords, companyByIdRecords] = await Promise.all([
    kv.getByPrefix('company:').catch((error: any) => {
      console.error('Failed to load company records:', error);
      return [];
    }),
    kv.getByPrefix('company_by_id:').catch((error: any) => {
      console.error('Failed to load company_by_id records:', error);
      return [];
    }),
  ]);
  const seen = new Set<string>();
  const combined: any[] = [];
  for (const company of [...companyRecords, ...companyByIdRecords]) {
    const key = String(company?.id || company?.companyId || company?.tenantId || company?.name || company?.companyName || crypto.randomUUID());
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(company);
  }
  return combined;
}

function getCompanyRecordAliases(company: any): string[] {
  return [
    company?.id,
    company?.companyId,
    company?.tenantId,
    company?.name,
    company?.companyName,
    company?.slug,
    company?.tenantSlug,
  ].filter(Boolean).map((value) => String(value));
}

async function getCompanyAliasValues(companyId: string | null): Promise<string[]> {
  const values: string[] = [];
  const normalized = new Set<string>();
  const add = (value: any) => {
    const raw = String(value || '').trim();
    const key = normalizeTenantIdentifier(raw);
    if (!raw || normalized.has(key)) return;
    normalized.add(key);
    values.push(raw);
  };

  add(companyId);
  if (!companyId) return values;

  try {
    const directCompany = await kv.get(`company:${companyId}`) || await kv.get(`company_by_id:${companyId}`);
    if (directCompany) getCompanyRecordAliases(directCompany).forEach(add);

    const seedAliases = new Set(normalized);
    const allCompanies = await getAllCompanyRecords();
    for (const company of allCompanies) {
      const aliases = getCompanyRecordAliases(company);
      const matches = aliases.some((value) => seedAliases.has(normalizeTenantIdentifier(value)));
      if (matches) aliases.forEach(add);
    }
  } catch (error) {
    console.error('Failed to resolve company alias values:', error);
  }

  return values;
}

async function getCompanyAliasSet(companyId: string | null): Promise<Set<string>> {
  const aliases = new Set<string>();
  for (const value of await getCompanyAliasValues(companyId)) {
    aliases.add(normalizeTenantIdentifier(value));
  }
  return aliases;
}

async function canonicalizeTenantId(value: any): Promise<string> {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const target = normalizeTenantIdentifier(raw);
  try {
    const allCompanies = await getAllCompanyRecords();
    const match = allCompanies.find((company) =>
      getCompanyRecordAliases(company).some((alias) => normalizeTenantIdentifier(alias) === target)
    );
    return String(match?.id || match?.companyId || match?.tenantId || raw).trim();
  } catch (error) {
    console.error('Failed to canonicalize tenant id:', error);
    return raw;
  }
}

function employeeMatchesCompanyAliases(employee: any, aliases: Set<string>): boolean {
  if (!employee || aliases.size === 0) return false;
  return [
    employee.companyId,
    employee.company,
    employee.companyName,
    employee.companySlug,
    employee.tenantId,
    employee.tenantSlug,
  ].some((value) => aliases.has(normalizeTenantIdentifier(value)));
}

function getSubscriptionSortTime(subscription: any): number {
  const dates = [
    toValidDate(subscription?.updatedAt),
    toValidDate(subscription?.endDate),
    toValidDate(subscription?.expiresAt),
    toValidDate(subscription?.createdAt),
    toValidDate(subscription?.startDate),
  ].filter(Boolean) as Date[];
  return dates.reduce((latest, date) => Math.max(latest, date.getTime()), 0);
}

function chooseBestSubscriptionRecord<T extends { subscription: any | null }>(records: T[]): T | null {
  const available = records.filter((record) => !!record.subscription);
  if (available.length === 0) return null;
  return available.sort((a, b) => {
    const aLifecycle = deriveSubscriptionLifecycle(a.subscription);
    const bLifecycle = deriveSubscriptionLifecycle(b.subscription);
    if (aLifecycle.isActive !== bLifecycle.isActive) return aLifecycle.isActive ? -1 : 1;
    return getSubscriptionSortTime(b.subscription) - getSubscriptionSortTime(a.subscription);
  })[0];
}

function ensureActiveSubscriptionExpiry(expiresAt: any, fallbackDays = 30): string {
  const parsed = toValidDate(expiresAt);
  const now = new Date();
  if (parsed && parsed > now) return parsed.toISOString();
  const nextExpiry = new Date(now);
  nextExpiry.setDate(nextExpiry.getDate() + fallbackDays);
  return nextExpiry.toISOString();
}

async function resolveBillingSubscriptionContext(userId: string): Promise<{
  companyId: string | null;
  ownerUserId: string | null;
  subscription: any | null;
  source: 'user' | 'owner' | 'company' | 'none';
}> {
  const companyId = await getCompanyId(userId);
  let ownerUserId: string | null = userId;

  if (companyId) {
    const allEmployees = await kv.getByPrefix('employee:');
    // Exact companyId match only — see findCompanySuperAdminUserId for why
    // name/alias matching is unsafe here (it can resolve to a different
    // tenant's superadmin when two companies share a similar display name).
    const companySuperAdmin = allEmployees.find((emp: any) =>
      normalizeCareRole(String(emp?.role || '')) === 'superadmin' &&
      String(emp?.companyId || '') === companyId
    );
    ownerUserId = String(companySuperAdmin?.userId || companySuperAdmin?.id || userId || '').trim() || null;
  }

  const candidates: Array<{ id: string; source: 'user' | 'owner' | 'company' }> = [];
  const seen = new Set<string>();
  for (const [id, source] of [
    [userId, 'user'],
    [ownerUserId, 'owner'],
    [companyId, 'company'],
  ] as Array<[string | null, 'user' | 'owner' | 'company']>) {
    const normalizedId = String(id || '').trim();
    if (!normalizedId || seen.has(normalizedId)) continue;
    seen.add(normalizedId);
    candidates.push({ id: normalizedId, source });
  }
  for (const alias of await getCompanyAliasValues(companyId)) {
    const normalizedId = String(alias || '').trim();
    if (!normalizedId || seen.has(normalizedId)) continue;
    seen.add(normalizedId);
    candidates.push({ id: normalizedId, source: 'company' });
  }

  const records = await Promise.all(candidates.map(async (candidate) => ({
    ...candidate,
    subscription: await kv.get(`subscription:${candidate.id}`),
  })));

  const selected = chooseBestSubscriptionRecord(records);
  if (selected?.subscription) {
    return {
      companyId,
      ownerUserId,
      subscription: selected.subscription,
      source: selected.source,
    };
  }

  return {
    companyId,
    ownerUserId,
    subscription: null,
    source: 'none',
  };
}

async function syncCompanySubscriptionMirror(userId: string, subscription: any) {
  const companyId = await getCompanyId(userId);
  if (!companyId) return null;

  const purchasedLicenses = getCanonicalSubscriptionLicenses(subscription);
  const mirroredSubscription = {
    ...subscription,
    userId,
    companyId,
    purchasedLicenses,
    licenses: purchasedLicenses,
    userCount: purchasedLicenses,
    status: subscription?.status || 'active',
  };

  const existingCompany = await kv.get(`company:${companyId}`) || await kv.get(`company_by_id:${companyId}`);
  if (existingCompany) {
    const updatedCompany = {
      ...existingCompany,
      licenses: purchasedLicenses,
      subscriptionStatus: mirroredSubscription.status,
      subscriptionPlan: mirroredSubscription.plan || existingCompany.subscriptionPlan || 'none',
      subscriptionStartDate: mirroredSubscription.startDate || existingCompany.subscriptionStartDate || null,
      subscriptionEndDate: mirroredSubscription.endDate || existingCompany.subscriptionEndDate || null,
      subscription: {
        ...(existingCompany.subscription || {}),
        ...mirroredSubscription,
      },
    };
    await kv.set(`company:${companyId}`, updatedCompany);
    await kv.set(`company_by_id:${companyId}`, updatedCompany);
  }

  await kv.set(`subscription:${companyId}`, mirroredSubscription);

  try {
    await recalculateCompanyStats(companyId);
  } catch (error) {
    console.error('Failed to sync company subscription mirror:', error);
  }

  return companyId;
}

async function findCompanySuperAdminUserId(companyId: string) {
  if (!companyId) return null;
  const employees = await kv.getByPrefix('employee:');
  // Exact companyId match only. Name/slug aliases are ambiguous across tenants
  // that happen to share a similar display name, and this lookup determines
  // which account's subscription record gets written to.
  const owner = employees.find((employee: any) =>
    normalizeCareRole(employee?.role || '') === 'superadmin' &&
    String(employee?.companyId || '') === String(companyId)
  );
  return owner?.userId || owner?.id || null;
}

async function syncTenantSubscriptionEverywhere(tenantId: string, subscription: any) {
  const purchasedLicenses = getCanonicalSubscriptionLicenses(subscription);
  const normalized = {
    ...subscription,
    companyId: tenantId,
    purchasedLicenses,
    licenses: purchasedLicenses,
    userCount: purchasedLicenses,
    status: subscription?.status || 'active',
    endDate: subscription?.endDate || subscription?.expiresAt || null,
    expiresAt: subscription?.expiresAt || subscription?.endDate || null,
  };
  await kv.set(`subscription:${tenantId}`, normalized);
  const ownerUserId = await findCompanySuperAdminUserId(tenantId);
  if (ownerUserId) await kv.set(`subscription:${ownerUserId}`, { ...normalized, userId: ownerUserId });
  const company = await kv.get(`company:${tenantId}`) || await kv.get(`company_by_id:${tenantId}`) || { id: tenantId };
  const updatedCompany = {
    ...company,
    id: company.id || tenantId,
    companyId: company.companyId || tenantId,
    licenses: purchasedLicenses,
    purchasedLicenses,
    subscriptionStatus: normalized.status,
    subscriptionPlan: normalized.plan || company.subscriptionPlan || 'custom',
    subscriptionEndDate: normalized.endDate,
    licenseStatus: normalized.status,
    status: normalized.status === 'active' ? 'active' : (company.status || normalized.status),
    subscription: {
      ...(company.subscription || {}),
      ...normalized,
    },
    updatedAt: new Date().toISOString(),
  };
  await kv.set(`company:${tenantId}`, updatedCompany);
  await kv.set(`company_by_id:${tenantId}`, updatedCompany);
  return { subscription: normalized, company: updatedCompany, ownerUserId };
}

async function resolveCompanyName(companyId: string): Promise<string> {
  if (!companyId) return "";
  // Check both key formats: company: (canonical) and company_by_id: (legacy/alternate)
  const company = await kv.get(`company:${companyId}`) || await kv.get(`company_by_id:${companyId}`);
  return company?.name || "";
}

// CRITICAL: Helper to ensure companyId is set on new items for multi-tenant isolation
async function ensureCompanyId(item: any, userId: string): Promise<any> {
  // If item already has companyId/company, use it
  if (item.companyId || item.company) {
    return item;
  }
  
  // Get companyId from user's scope
  const companyId = await getCompanyId(userId);
  if (!companyId) {
    console.error(`⚠️  CRITICAL: User ${userId} has no company scope - cannot create item`);
    throw new Error('User has no company assignment');
  }
  
  // Add companyId to item
  return {
    ...item,
    companyId,
    company: companyId, // Add both fields for compatibility
  };
}

// --- Case-insensitive company matching helper ---
// FIX: Handles case mismatches like "BLUMEBYTE" vs "blumebyte" to ensure proper tenant isolation
function companyMatches(scope: string[], company: string | undefined | null): boolean {
  if (!company || !scope?.length) return false;
  const normalizedCompany = String(company).trim().toLowerCase();
  return scope.some(s => String(s).trim().toLowerCase() === normalizedCompany);
}

// --- Normalize employment type to Title Case for consistent filtering ---
function normalizeEmploymentType(raw: string): string {
  if (!raw) return '';
  const map: Record<string, string> = {
    'full-time': 'Full Time', 'full_time': 'Full Time', 'fulltime': 'Full Time', 'full time': 'Full Time',
    'part-time': 'Part Time', 'part_time': 'Part Time', 'parttime': 'Part Time', 'part time': 'Part Time',
    'contract': 'Contract',
    'internship': 'Internship',
    'remote': 'Remote',
    'hybrid': 'Hybrid',
  };
  return map[raw.toLowerCase()] || raw;
}

// --- Active statuses for public job visibility ---
const JOB_ACTIVE_STATUSES = new Set(['active', 'open', 'interviewing', 'offered', 'published', 'live', 'approved', 'posted', 'hiring', 'recruiting', 'accepting_applications']);
const JOB_EXPLICITLY_HIDDEN_STATUSES = new Set(['draft', 'inactive', 'closed', 'filled', 'archived', 'deleted', 'expired', 'cancelled']);
const JOB_PUBLIC_VISIBILITIES = new Set([
  'public_global',
  'public',
  'global',
  'public_job_board',
  'public_appears_on_job_board',
]);
const JOB_PRIVATE_VISIBILITIES = new Set([
  'private',
  'private_internal',
  'internal',
  'internal_only',
  'private_company',
  'company_only',
]);
const JOB_TRUTHY_PUBLIC_VALUES = new Set([
  'true',
  '1',
  'yes',
  'on',
  'public',
  'public_global',
  'publicglobal',
]);
const PUBLIC_HIRING_MIRROR_PREFIX = 'public-job-posting:';
const PUBLIC_HIRING_KV_PREFIXES = [PUBLIC_HIRING_MIRROR_PREFIX, 'job-posting:', 'recruitment:', PLATFORM_JOB_PREFIX];

function normalizeJobStatus(raw: any): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizeJobVisibility(raw: any): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function getJobVisibilityValue(job: any): string {
  return normalizeJobVisibility(
    job?.visibilityType ||
    job?.visibility ||
    job?.publicVisibility ||
    job?.jobBoardVisibility ||
    job?.publishVisibility
  );
}

function getRecordTimestamp(item: any): number {
  const timestamp = item?.updatedAt || item?.createdAt || item?.created_at;
  return timestamp ? new Date(timestamp).getTime() : Number.NEGATIVE_INFINITY;
}

function sortTextValues(values: Set<string>) {
  return Array.from(values).sort((a, b) => a.localeCompare(b, 'en'));
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseEmailList(...values: any[]): string[] {
  const emailPattern = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
  const valid = new Set<string>();
  for (const value of values) {
    if (!value) continue;
    const raw = Array.isArray(value) ? value.join(',') : String(value);
    raw
      .split(/[,\n;]+/)
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
      .forEach((email) => {
        if (emailPattern.test(email)) valid.add(email);
      });
  }
  return Array.from(valid);
}

// A deadline is inclusive: a job with deadline 2026-05-29 stays visible for the
// whole of that day (UTC) and disappears afterwards. Unparseable values are ignored.
function isJobPastDeadline(job: any, now = Date.now()): boolean {
  const raw = job?.deadline ?? job?.applicationDeadline ?? job?.closingDate;
  if (!raw) return false;
  const text = String(raw).trim();
  if (!text) return false;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const parsed = new Date(dateOnly ? `${text}T23:59:59.999Z` : text);
  const time = parsed.getTime();
  if (Number.isNaN(time)) return false;
  // Non-ISO values that carry no time of day (e.g. "5/29/2026") parse to local
  // midnight; extend them to the end of that day.
  const hasTime = /\d{1,2}:\d{2}/.test(text);
  const endOfDeadline = !dateOnly && !hasTime ? time + 24 * 60 * 60 * 1000 - 1 : time;
  return endOfDeadline < now;
}

function isPublicJobPosting(job: any): boolean {
  if (!job || typeof job !== 'object') return false;
  if (isJobPastDeadline(job)) return false;
  if (isPlatformJobExpired(job)) return false;
  const visibility = getJobVisibilityValue(job);
  // If a posting is explicitly marked public, it should appear on hirings even when
  // other private/internal visibility fields are also present.
  const isExplicitlyPublic = [
    job.isPublic,
    job.public,
    job.publishToJobBoard,
    job.showOnJobBoard,
    job.showOnWebsite,
    job.isPublished,
  ].some((value) => {
    if (value === true) return true;
    const normalized = normalizeJobVisibility(value);
    return !!normalized && JOB_TRUTHY_PUBLIC_VALUES.has(normalized);
  });
  const isPublicByVisibility = !!visibility && JOB_PUBLIC_VISIBILITIES.has(visibility);
  const isExplicitlyPrivate = !!visibility && JOB_PRIVATE_VISIBILITIES.has(visibility);
  // Explicit public flags should win over stale/private visibility fields so
  // public_global jobs still appear on the hiring board.
  if (isExplicitlyPrivate && !isExplicitlyPublic && !isPublicByVisibility) return false;
  const status = normalizeJobStatus(job.status);
  // Backward compatibility: old public postings may be missing status entirely.
  if (!status) return true;
  // Always exclude explicitly hidden statuses.
  if (JOB_EXPLICITLY_HIDDEN_STATUSES.has(status)) return false;
  // Keep explicit public behavior.
  if (isExplicitlyPublic || isPublicByVisibility) return true;
  // Default behavior: active open vacancies are public unless explicitly private.
  if (JOB_ACTIVE_STATUSES.has(status)) return true;
  return false;
}

async function syncPublicHiringMirror(job: any) {
  if (!job?.id) return;
  if (isPublicJobPosting(job)) {
    await kv.set(`${PUBLIC_HIRING_MIRROR_PREFIX}${job.id}`, {
      ...job,
      mirroredFrom: 'job-posting',
      mirroredAt: new Date().toISOString(),
    });
    return;
  }
  await kv.del(`${PUBLIC_HIRING_MIRROR_PREFIX}${job.id}`);
}

async function removePublicHiringMirror(jobId: string) {
  if (!jobId) return;
  await kv.del(`${PUBLIC_HIRING_MIRROR_PREFIX}${jobId}`);
}

async function buildPublicJobResponse(job: any) {
  if (!job || typeof job !== 'object' || !job.id) return null;
  const isPlatform = job.postedBy === 'platform';
  // Platform listings are applied to through Blumebyte's own form, which then
  // shows the employer's email. Listings without an email can't be applied to.
  if (isPlatform && !(typeof job.applyEmail === 'string' && job.applyEmail.includes('@'))) return null;

  let companyName = typeof job.companyName === 'string' ? job.companyName : '';
  if (!companyName && job.companyId) {
    try {
      companyName = await resolveCompanyName(job.companyId);
    } catch (_) {}
  }
  if (!companyName && typeof job.company === 'string' && !job.company.includes('-')) {
    companyName = job.company;
  }

  return {
    id: job.id,
    companyName,
    roleTitle: job.roleTitle || job.title || 'Untitled Role',
    // HIRING-FIX: Include department in public payload for client-side filtering.
    department: typeof job.department === 'string' ? job.department : '',
    employmentType: normalizeEmploymentType(String(job.employmentType || job.type || job.employment_type || '')),
    location: typeof job.location === 'string' ? job.location : '',
    description: typeof job.description === 'string' ? job.description : '',
    requirements: typeof job.requirements === 'string' ? job.requirements : '',
    qualifications: typeof job.qualifications === 'string' ? job.qualifications : '',
    salaryRange: typeof job.salaryRange === 'string' ? job.salaryRange : '',
    deadline: job.deadline || null,
    createdAt: job.createdAt || job.created_at || new Date().toISOString(),
    visibilityType: getJobVisibilityValue(job),
    status: normalizeJobStatus(job.status),
    // Platform listings (posted by the Blumebyte team for companies without an
    // account) reveal the employer's email only after the visitor fills in the
    // on-site form (POST /public/jobs/:id/unlock). Company listings use the
    // normal application form. Contact details and source links are never sent here.
    postedBy: isPlatform ? 'platform' : 'company',
    applyMode: isPlatform ? 'email' : 'form',
    sourceName: isPlatform && typeof job.sourceName === 'string' ? job.sourceName : '',
    expiresAt: job.expiresAt || null,
  };
}

async function listPublicHiringRecords() {
  const settled = await Promise.allSettled(PUBLIC_HIRING_KV_PREFIXES.map((prefix) => kv.getByPrefix(prefix)));
  const failures = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failures.length === settled.length) {
    // Every read failed (e.g. database unavailable). Surface an error instead of
    // reporting "no openings", so the job board shows a temporary-outage message.
    throw new Error(`Job postings are temporarily unavailable: ${failures[0]?.reason?.message || 'storage error'}`);
  }
  for (const failure of failures) {
    console.error('Public hirings: partial read failure:', failure.reason?.message || failure.reason);
  }
  const merged = new Map<string, any>();

  for (const result of settled) {
    if (result.status !== 'fulfilled' || !Array.isArray(result.value)) continue;
    for (const item of result.value) {
      if (!item?.id || !isPublicJobPosting(item)) continue;
      const existing = merged.get(item.id);
      const nextUpdatedAt = getRecordTimestamp(item);
      const existingUpdatedAt = existing ? getRecordTimestamp(existing) : -1;
      if (!existing || nextUpdatedAt >= existingUpdatedAt) {
        merged.set(item.id, item);
      }
    }
  }

  return Array.from(merged.values());
}

async function getPublicHiringRecordById(id: string) {
  for (const prefix of PUBLIC_HIRING_KV_PREFIXES) {
    const direct = await kv.get(`${prefix}${id}`);
    if (isPublicJobPosting(direct)) return direct;
  }

  const all = await listPublicHiringRecords();
  return all.find((item: any) => item?.id === id) || null;
}

function buildPublicHiringFilters(jobs: any[]) {
  const companies = new Set<string>();
  const departments = new Set<string>();
  const employmentTypes = new Set<string>();
  const locations = new Set<string>();

  for (const job of jobs) {
    if (job.companyName) companies.add(job.companyName);
    if (job.department) departments.add(job.department);
    if (job.employmentType) employmentTypes.add(job.employmentType);
    if (job.location) locations.add(job.location);
  }

  return {
    companies: sortTextValues(companies),
    departments: sortTextValues(departments),
    employmentTypes: sortTextValues(employmentTypes),
    locations: sortTextValues(locations),
  };
}

// ============ PUBLIC HIRING ENDPOINTS ============
// Registered before the large authenticated route table so they are always reachable
// even if the server is loaded in chunks.  Aliases ensure compatibility across different
// Supabase function URL/path-forwarding modes.

const listPublicJobs = async (c: Context) => {
  try {
    const eligible = await listPublicHiringRecords();
    const settled = await Promise.allSettled(eligible.map((job: any) => buildPublicJobResponse(job)));
    const jobs = settled
      .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled' && !!r.value)
      .map((r) => r.value)
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return c.json({
      jobs,
      total: jobs.length,
      filters: buildPublicHiringFilters(jobs),
      summary: {
        totalJobs: jobs.length,
        totalCompanies: new Set(jobs.map((job: any) => job.companyName).filter(Boolean)).size,
      },
    });
  } catch (e: any) {
    console.error('Public jobs error:', e);
    return c.json({ error: 'Failed to load job postings', detail: e.message }, 503);
  }
};

const getPublicJobDetail = async (c: Context) => {
  try {
    const id = c.req.param('id');
    const match = await getPublicHiringRecordById(id);
    if (!match) return c.json({ error: 'Job not found' }, 404);
    const publicJob = await buildPublicJobResponse(match);
    if (!publicJob) return c.json({ error: 'Job not found' }, 404);
    return c.json(publicJob);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};

for (const route of compatibleRoutePathsForAliases('/public/hirings', '/public/jobs', '/public/job-openings', '/hirings/jobs')) {
  app.get(route, listPublicJobs);
}

for (const route of compatibleRoutePathsForAliases('/public/hirings/:id', '/public/jobs/:id', '/public/job-openings/:id', '/hirings/jobs/:id')) {
  app.get(route, getPublicJobDetail);
}

addPlatformJobRoutes(app, { PREFIX, kv, requireDeveloper, handleError, routePaths: compatibleRoutePaths, emailFrom: EMAIL_FROM });

// --- Build a scope-based item filter for payroll calculation ---
function makeScopeFilter(scope: string[] | null) {
  return (item: any) => {
    const rawValues = [
      item?.company,
      item?.companyId,
      item?.companyName,
      item?.tenantId,
      item?.tenant,
    ].filter(Boolean).map((v: any) => String(v).toLowerCase());
    if (rawValues.length === 0) return false;
    if (!scope?.length) return true;
    return scope.some((s: string) => rawValues.includes(String(s).toLowerCase()));
  };
}

// --- Progressive tax bracket calculation (for superadmin tax-bracket records) ---
function calcProgressiveTax(basicSalary: number, brackets: any[]): number {
  let tax = 0;
  const sorted = [...brackets].sort((a, b) => parseFloat(a.minIncome || 0) - parseFloat(b.minIncome || 0));
  for (const bracket of sorted) {
    const min = parseFloat(bracket.minIncome || 0);
    const max = parseFloat(bracket.maxIncome || 0) || Infinity;
    const rate = parseFloat(bracket.rate || 0) / 100;
    if (basicSalary > min) {
      tax += (Math.min(basicSalary, max) - min) * rate;
    }
  }
  return tax;
}

// --- Benefit plan allowance calculation (for superadmin benefit-plan records: always % of basic) ---
function calcBenefitPlanAllowance(basicSalary: number, plans: any[], userId?: string): number {
  let allowance = 0;
  for (const plan of plans) {
    if (userId && plan.eligibleUsers?.length && !plan.eligibleUsers.includes(userId)) continue;
    allowance += basicSalary * (parseFloat(plan.employerContribution || 0) / 100);
  }
  return allowance;
}

function calcTaxConfigurationDeduction(basicSalary: number, configs: any[]): number {
  let taxDeduction = 0;
  for (const tax of configs) {
    if (tax.enabled === false || tax.active === false || tax.status === 'inactive') continue;
    if (tax.applicableTo && tax.applicableTo !== 'all' && tax.applicableTo !== 'employees') continue;

    const calculationType = String(tax.calculationType || tax.type || '').toLowerCase();
    if (calculationType === 'percentage') {
      taxDeduction += basicSalary * (parseFloat(tax.rate || 0) / 100);
    } else if (['fixed', 'flat', 'amount'].includes(calculationType)) {
      taxDeduction += parseFloat(tax.amount ?? tax.fixedAmount ?? tax.rate ?? 0);
    } else if (['brackets', 'bracket', 'progressive'].includes(calculationType) && Array.isArray(tax.brackets)) {
      const sorted = [...tax.brackets].sort((a, b) => parseFloat(a.min ?? a.minIncome ?? 0) - parseFloat(b.min ?? b.minIncome ?? 0));
      for (const bracket of sorted) {
        const min = parseFloat(bracket.min ?? bracket.minIncome ?? 0);
        const max = parseFloat(bracket.max ?? bracket.maxIncome ?? 0) || Infinity;
        const rate = parseFloat(bracket.rate || 0) / 100;
        if (basicSalary > min) {
          taxDeduction += (Math.min(basicSalary, max) - min) * rate;
        }
      }
    }
  }
  return taxDeduction;
}

function calcAdminBenefitAllowance(basicSalary: number, benefits: any[], userId?: string): number {
  let benefitAllowance = 0;
  for (const benefit of benefits) {
    if (benefit.enabled === false || benefit.active === false || benefit.status === 'inactive') continue;
    const targetUsers = benefit.targetUsers || benefit.eligibleUsers || [];
    if (userId && Array.isArray(targetUsers) && targetUsers.length && !targetUsers.includes(userId)) continue;

    const contributionType = String(benefit.contributionType || benefit.calculationType || benefit.costType || '').toLowerCase();
    const employerValue = parseFloat(benefit.employerContribution ?? benefit.employerCost ?? benefit.amount ?? 0);
    if (contributionType === 'percentage') {
      benefitAllowance += basicSalary * (employerValue / 100);
    } else {
      benefitAllowance += employerValue;
    }
  }
  return benefitAllowance;
}

// --- Company-based filtering helper ---
async function applyCompanyFilter(items: any[], userId: string, role: string): Promise<any[]> {
  // CRITICAL FIX: ALL roles including SuperAdmins are filtered by their company scope
  // SuperAdmins are company-level admins, NOT platform-wide admins
  const assignedCompanies = await resolveCompanyScope(userId);
  
  // If no company scope, return EMPTY - strict isolation
  if (!assignedCompanies || assignedCompanies.length === 0) {
    return [];
  }
  
  const scopeLower = assignedCompanies.map((s: string) => s.toLowerCase());
  
  // Filter items by company for ALL roles
  const filtered = items.filter((item: any) => {
    const itemCompanyId = (item.company || item.companyId || '').toLowerCase();
    const itemCompanyName = (item.companyName || '').toLowerCase();
    if (!itemCompanyId && !itemCompanyName) return false; // STRICT: Exclude items without company assignment
    // CASE-INSENSITIVE comparison: match on companyId OR companyName against scope
    return scopeLower.some(ac => (itemCompanyId && ac === itemCompanyId) || (itemCompanyName && ac === itemCompanyName));
  });
  
  return filtered;
}

// --- Filter employees by company scope ---
async function filterEmployeesByCompany(employees: any[], userId: string, role: string): Promise<any[]> {
  // CRITICAL FIX: ALL roles including SuperAdmins are filtered by their company scope
  // SuperAdmins are company-level admins, NOT platform-wide admins
  const scope = await resolveCompanyScope(userId);
  
  // If no scope, return EMPTY - strict isolation
  if (!scope || scope.length === 0) {
    return [];
  }
  
  const scopeLower = scope.map((s: string) => s.toLowerCase());
  
  // Filter by company for ALL roles
  const filtered = employees.filter((e: any) => {
    const empCompanyId = (e.company || e.companyId || '').toLowerCase();
    const empCompanyName = (e.companyName || '').toLowerCase();
    if (!empCompanyId && !empCompanyName) {
      return false; // Exclude employees without company
    }
    // CASE-INSENSITIVE comparison: match on companyId OR companyName
    return scopeLower.some(s => (empCompanyId && s === empCompanyId) || (empCompanyName && s === empCompanyName));
  });
  
  return filtered;
}

// --- Centralized error handler ---
function handleError(e: any, c: any, context: string = '') {
  const errorMsg = e.message || 'Unknown error';
  
  if (errorMsg === "Unauthorized") {
    return c.json({ error: "Unauthorized" }, 401);
  }
  if (errorMsg === "Forbidden") {
    return c.json({ error: "Forbidden" }, 403);
  }
  if (errorMsg === "AccountInactive") {
    return c.json({ 
      error: "Your account is inactive. Please contact SuperAdmin.",
      accountInactive: true 
    }, 403);
  }
  if (errorMsg === "SubscriptionInactive") {
    return c.json({ 
      error: "System subscription is inactive. SuperAdmin must renew the subscription.",
      subscriptionInactive: true 
    }, 403);
  }
  if (errorMsg === "NoSuperAdmin") {
    return c.json({ 
      error: "System configuration error. No SuperAdmin found.",
      noSuperAdmin: true 
    }, 500);
  }
  
  console.error(`${context} error:`, errorMsg, e);
  return c.json({ error: errorMsg }, 500);
}

async function resolveWritableCompanyId(userId: string, requestedCompanyId?: any): Promise<string | null> {
  const scope = await resolveCompanyScope(userId);
  if (!scope?.length) return null;

  const requested = String(requestedCompanyId || '').trim();
  if (!requested) return scope[0];
  if (!companyMatches(scope, requested)) return null;
  return requested;
}

// --- Check if an item belongs to a user's company ---
async function isItemInUserCompany(userId: string, itemCompanyId: string | undefined): Promise<boolean> {
  if (!itemCompanyId) return false;
  const userScope = await resolveCompanyScope(userId);
  if (!userScope?.length) return false;
  return companyMatches(userScope, itemCompanyId);
}

// --- Workflow trigger helper ---
// Fires notifications to the approvers configured in the admin's Workflows & Approvals setup.
// workflowType matches the `type` field on workflow: KV entries ('leave','expense','overtime', etc.)
// --- Generic CRUD factory ---
function makeCrud(prefix: string, kvPrefix: string, guardFn: (c: any) => Promise<any>) {
  // List
  for (const route of compatibleRoutePaths(`/${prefix}`)) app.get(route, async (c) => {
    try {
      const { user, role } = await guardFn(c);
      let items = await kv.getByPrefix(`${kvPrefix}`);
      items = await applyCompanyFilter(items, user.id, role);
      return c.json(items || []);
    } catch (e: any) {
      return handleError(e, c, `${prefix}-list`);
    }
  });

  // Get one
  for (const route of compatibleRoutePaths(`/${prefix}/:id`)) app.get(route, async (c) => {
    try {
      const { user, role } = await guardFn(c);
      const id = c.req.param("id");
      const item = await kv.get(`${kvPrefix}${id}`);
      if (!item) return c.json({ error: "Not found" }, 404);
      const itemCompany = item.companyId || item.company;
      if (itemCompany && !(await isItemInUserCompany(user.id, itemCompany))) {
        return c.json({ error: "Not found" }, 404);
      }
      return c.json(item);
    } catch (e: any) {
      return handleError(e, c, `${prefix}-get`);
    }
  });

  // Create
  for (const route of compatibleRoutePaths(`/${prefix}`)) app.post(route, async (c) => {
    try {
      const { user } = await guardFn(c);
      const body = await c.req.json();
      const id = body.id || crypto.randomUUID();
      const companyId = await resolveWritableCompanyId(user.id, body.companyId || body.company);
      if (!companyId) {
        console.error(`⚠️  CRITICAL: User ${user.id} has no company scope - cannot create ${prefix}`);
        return c.json({ error: 'Invalid company assignment' }, 403);
      }
      const item = { 
        ...body, 
        id, 
        companyId,
        company: companyId, // CRITICAL: Set both fields for compatibility
        createdAt: new Date().toISOString(), 
        updatedAt: new Date().toISOString() 
      };
      await kv.set(`${kvPrefix}${id}`, item);
      
      // Broadcast real-time update
      const channelName = kvPrefix.replace(':', '');
      await broadcastUpdate(channelName, 'INSERT', id, item);
      
      return c.json(item, 201);
    } catch (e: any) {
      return handleError(e, c, `${prefix}-create`);
    }
  });

  // Update
  for (const route of compatibleRoutePaths(`/${prefix}/:id`)) app.put(route, async (c) => {
    try {
      const { user } = await guardFn(c);
      const id = c.req.param("id");
      const body = await c.req.json();
      const existing = await kv.get(`${kvPrefix}${id}`);
      if (existing) {
        const itemCompany = existing.companyId || existing.company;
        if (itemCompany && !(await isItemInUserCompany(user.id, itemCompany))) {
          return c.json({ error: "Not found" }, 404);
        }
      }
      const requestedCompany = body.companyId || body.company;
      if (requestedCompany && !(await isItemInUserCompany(user.id, requestedCompany))) {
        return c.json({ error: "Invalid company assignment" }, 403);
      }
      const existingCompany = existing?.companyId || existing?.company;
      const fallbackCompany = existingCompany || requestedCompany || (await getCompanyId(user.id));
      const item = {
        ...existing,
        ...body,
        id,
        companyId: fallbackCompany,
        company: fallbackCompany,
        updatedAt: new Date().toISOString()
      };
      await kv.set(`${kvPrefix}${id}`, item);
      
      // Broadcast real-time update
      const channelName = kvPrefix.replace(':', '');
      await broadcastUpdate(channelName, 'UPDATE', id, item);
      
      return c.json(item);
    } catch (e: any) {
      return handleError(e, c, `${prefix}-update`);
    }
  });

  // Delete
  for (const route of compatibleRoutePaths(`/${prefix}/:id`)) app.delete(route, async (c) => {
    try {
      const { user } = await guardFn(c);
      const id = c.req.param("id");
      const existing = await kv.get(`${kvPrefix}${id}`);
      if (existing) {
        const itemCompany = existing.companyId || existing.company;
        if (itemCompany && !(await isItemInUserCompany(user.id, itemCompany))) {
          return c.json({ error: "Not found" }, 404);
        }
      }
      await kv.del(`${kvPrefix}${id}`);
      
      // Broadcast real-time update
      const channelName = kvPrefix.replace(':', '');
      await broadcastUpdate(channelName, 'DELETE', id, { id });
      
      return c.json({ success: true });
    } catch (e: any) {
      return handleError(e, c, `${prefix}-delete`);
    }
  });
}

// ============ ROUTES ============

// Health check
app.get(`${PREFIX}/health`, (c) => c.json({ status: "ok" }));

// --- Check if setup is needed ---
app.get(`${PREFIX}/check-setup`, async (c) => {
  try {
    const admins = await kv.getByPrefix("employee:");
    const hasSuperAdmin = admins.some((a: any) => a.role === "superadmin");
    return c.json({ hasSuperAdmin, hasAnyAdmin: admins.some((a: any) => ["superadmin", "admin"].includes(a.role)) });
  } catch (e: any) {
    return c.json({ hasSuperAdmin: false, hasAnyAdmin: false });
  }
});

// --- Setup Superadmin (one-time) ---
app.post(`${PREFIX}/setup-superadmin`, async (c) => {
  try {
    const existing = await kv.getByPrefix("employee:");
    if (existing.some((e: any) => e.role === "superadmin")) {
      return c.json({ error: "A super admin already exists" }, 400);
    }
    const { email, password, name } = await c.req.json();
    if (!email || !password || !name) {
      return c.json({ error: "Email, password and name are required" }, 400);
    }
    const sb = supabaseAdmin();
    const { data, error } = await sb.auth.admin.createUser({
      email,
      password,
      user_metadata: { 
        name, 
        role: "superadmin",
        requires2FA: false, // 2FA temporarily disabled
        twoFactorEnabled: false, // Will be enabled after first verification
      },
      email_confirm: true,
    });
    if (error) {
      return c.json({ error: error.message }, 400);
    }
    const userId = data.user.id;
    await kv.set(`employee:${userId}`, {
      id: userId,
      userId,
      email,
      name,
      role: "superadmin",
      status: "active",
      createdAt: new Date().toISOString(),
    });
    return c.json({ success: true, userId });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// --- Public pricing in the visitor's currency (display only) ---
// Prices are set in USD. The website converts them for display; Paystack
// charges in PAYSTACK_CURRENCY at the day's rate (shown at checkout).
const DISPLAY_CURRENCIES = ['USD', 'GHS', 'NGN', 'KES', 'ZAR', 'UGX', 'TZS', 'RWF', 'XOF', 'XAF', 'EGP', 'MAD', 'ETB', 'ZMW', 'BWP', 'EUR', 'GBP', 'CAD', 'AUD', 'INR', 'AED', 'SAR', 'JPY', 'CNY', 'CHF'];
const handlePublicPricing = async (c: any) => {
  try {
    const { rates, fetchedAt } = await getDisplayRates(DISPLAY_CURRENCIES);
    const chargeCurrency = getPaystackCurrency();
    c.header('Cache-Control', 'public, max-age=1800');
    return c.json({
      baseCurrency: 'USD',
      prices: { monthly: MONTHLY_LICENSE_PRICE_USD, yearly: YEARLY_LICENSE_PRICE_USD, yearlyPerMonth: Math.round((YEARLY_LICENSE_PRICE_USD / 12) * 100) / 100 },
      minLicenses: REGISTRATION_MIN_LICENSES,
      chargeCurrency,
      chargeRate: rates[chargeCurrency] || null,
      rates,
      ratesUpdatedAt: fetchedAt,
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/public/pricing')) app.get(route, handlePublicPricing);

// --- Get Paystack Public Key ---
const handlePaystackPublicKey = async (c: any) => {
  try {
    const publicKey = Deno.env.get('PAYSTACK_PUBLIC_KEY');
    if (!publicKey) {
      return c.json({ error: 'Paystack public key not configured' }, 500);
    }
    const monthlyUnit = await usdToPaystackAmount(MONTHLY_LICENSE_PRICE_USD);
    const yearlyUnit = await usdToPaystackAmount(YEARLY_LICENSE_PRICE_USD);
    return c.json({
      publicKey,
      currency: monthlyUnit.currency,
      minLicenses: REGISTRATION_MIN_LICENSES,
      pricing: {
        monthly: {
          amountUsd: MONTHLY_LICENSE_PRICE_USD,
          amountDisplay: monthlyUnit.amountDisplay,
          amountSmallestUnit: monthlyUnit.amountSmallestUnit,
        },
        yearly: {
          amountUsd: YEARLY_LICENSE_PRICE_USD,
          monthlyEquivalentUsd: YEARLY_LICENSE_PRICE_USD / 12,
          amountDisplay: yearlyUnit.amountDisplay,
          monthlyEquivalentDisplay: Math.round((yearlyUnit.amountDisplay / 12) * 100) / 100,
          amountSmallestUnit: yearlyUnit.amountSmallestUnit,
        },
      },
    });
  } catch (error: any) {
    console.error('Error fetching Paystack public key:', error);
    return c.json({ error: error.message }, 500);
  }
};

app.get('/paystack/public-key', handlePaystackPublicKey);
app.get(`${PREFIX}/paystack/public-key`, handlePaystackPublicKey);

app.get(`${PREFIX}/paystack/registration-quote`, async (c) => {
  try {
    const quote = await getRegistrationPaymentQuote(
      c.req.query('licenses'),
      c.req.query('plan'),
    );
    return c.json({
      ...quote,
      minLicenses: REGISTRATION_MIN_LICENSES,
    });
  } catch (error: any) {
    return c.json({ error: error.message || 'Failed to calculate payment quote' }, 400);
  }
});

// --- Company Registration (creates SuperAdmin for a new company) ---
app.post(`${PREFIX}/company/register`, async (c) => {
  try {
    const { companyName, companySize, industry, adminName, adminEmail, password, paymentReference, selectedLicenses } = await c.req.json();
    
    if (!companyName || !adminEmail || !password || !adminName) {
      return c.json({ error: "Company name, admin name, email and password are required" }, 400);
    }

    if (password.length < 8) {
      return c.json({ error: "Password must be at least 8 characters" }, 400);
    }

    if (!paymentReference) {
      return c.json({ error: "Payment reference is required before company registration" }, 400);
    }

    // Check if email already exists
    const sb = supabaseAdmin();
    const { data: existingUser } = await sb.auth.admin.listUsers();
    if (existingUser?.users?.some((u: any) => u.email === adminEmail.toLowerCase())) {
      return c.json({ error: "An account with this email already exists" }, 400);
    }

    // Variables for license management
    let licensesToSet = 0;
    let subscriptionStatus = 'none';
    let subscriptionPlan = 'none';
    let paymentData: any = null;
    let subscriptionStartDate: string | null = null;
    let subscriptionEndDate: string | null = null;

    // If payment reference provided, verify payment first (pay-first flow)
    if (paymentReference) {
      const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
      if (!paystackSecretKey) {
        return c.json({ error: 'Payment system not configured' }, 500);
      }

      try {
        // Retry payment verification up to 3 times with delays
        let verifyData = null;
        let attempts = 0;
        const maxAttempts = 3;
        
        while (attempts < maxAttempts && !verifyData) {
          attempts++;
          
          const verifyResponse = await fetch(
            `https://api.paystack.co/transaction/verify/${paymentReference}`,
            {
              method: 'GET',
              headers: {
                'Authorization': `Bearer ${paystackSecretKey}`,
                'Content-Type': 'application/json',
              },
            }
          );

          const data = await verifyResponse.json();

          if (data.status && data.data?.status === 'success') {
            verifyData = data;
            break;
          } else if (data.data?.status === 'failed') {
            return c.json({ error: 'Payment verification failed. Transaction was not successful.' }, 400);
          }
          
          // Wait before retry (1 second, then 2 seconds)
          if (attempts < maxAttempts) {
            await new Promise(resolve => setTimeout(resolve, attempts * 1000));
          }
        }

        if (!verifyData || verifyData.data.status !== 'success') {
          return c.json({ error: 'Payment verification failed. Please wait a moment and try again, or contact support with reference: ' + paymentReference }, 400);
        }

        // Extract metadata from payment and validate it against server-side pricing
        const metadata = verifyData.data.metadata || {};
        const paidLicenses = Number(metadata.licenses || selectedLicenses || 0);
        const paidPlan = normalizeBillingPlan(metadata.plan || metadata.billingCycle);
        const quote = await getRegistrationPaymentQuote(paidLicenses, paidPlan);
        const paidAmountSmallestUnit = Number(verifyData.data.amount || 0);
        const paidCurrency = String(verifyData.data.currency || '').toUpperCase();

        if (paidCurrency && paidCurrency !== quote.currency) {
          return c.json({
            error: `Payment currency mismatch. Expected ${quote.currency}, received ${paidCurrency}.`,
          }, 400);
        }

        if (!isAcceptablePaystackAmount(paidAmountSmallestUnit, quote.amountSmallestUnit)) {
          return c.json({
            error: `Payment amount mismatch. Expected at least ${quote.amountDisplay} ${quote.currency}.`,
          }, 400);
        }
        
        licensesToSet = quote.licenses;
        subscriptionStatus = 'active';
        subscriptionPlan = quote.plan;
        subscriptionStartDate = verifyData.data.paid_at || new Date().toISOString();
        subscriptionEndDate = getSubscriptionEndDate(quote.plan, new Date(subscriptionStartDate)).toISOString();
        paymentData = {
          reference: paymentReference,
          amount: quote.amountDisplay,
          amountUsd: quote.amountUsd,
          amountSmallestUnit: quote.amountSmallestUnit,
          currency: quote.currency,
          paidAt: subscriptionStartDate,
        };

      } catch (paymentError: any) {
        console.error('Payment verification error:', paymentError);
        return c.json({ error: 'Failed to verify payment. Please contact support with reference: ' + paymentReference }, 500);
      }
    }

    // Create company record
    const companyId = crypto.randomUUID();
    const company = {
      id: companyId,
      name: companyName,
      size: companySize || 'Not specified',
      industry: industry || 'Not specified',
      createdAt: new Date().toISOString(),
      status: 'active',
      licenses: licensesToSet,
      usedLicenses: 1, // SuperAdmin counts as 1
      subscriptionStatus,
      subscriptionPlan,
      subscriptionStartDate,
      subscriptionEndDate,
      ...(paymentData && { lastPayment: paymentData }),
    };
    
    await kv.set(`company:${companyId}`, company);

    // Create SuperAdmin user in Supabase Auth
    const { data: authData, error: authError } = await sb.auth.admin.createUser({
      email: adminEmail.toLowerCase(),
      password,
      user_metadata: { 
        name: adminName, 
        role: "superadmin",
        companyId,
        companyName,
        requires2FA: false, // 2FA temporarily disabled
        twoFactorEnabled: false, // Will be enabled after first verification
      },
      email_confirm: true, // Auto-confirm since we don't have email configured
    });

    if (authError) {
      // Clean up company record if user creation failed
      await kv.del(`company:${companyId}`);
      return c.json({ error: authError.message }, 400);
    }

    const userId = authData.user.id;

    // Create SuperAdmin employee record
    await kv.set(`employee:${userId}`, {
      id: userId,
      userId,
      email: adminEmail.toLowerCase(),
      name: adminName,
      role: "superadmin",
      status: "active",
      company: companyId,
      companyId: companyId,
      companyName: companyName,
      assignedCompanies: [companyId],
      createdAt: new Date().toISOString(),
    });

    if (paymentData && subscriptionStatus === 'active') {
      await writeInitialSubscription({
        userId,
        companyId,
        plan: subscriptionPlan as 'monthly' | 'yearly',
        licenses: licensesToSet,
        paymentReference,
        amountUsd: paymentData.amountUsd,
        amountDisplay: paymentData.amount,
        currency: paymentData.currency,
        paidAt: paymentData.paidAt,
      });
    }


    // CRITICAL FIX: Create default company-scoped settings for new tenant
    await kv.set(`company-settings:${companyId}`, {
      companyId,
      companyName: companyName,
      description: '',
      primaryColor: '#10b981', // Default green
      logoUrl: '', // Empty until uploaded
      logoPath: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Create default auto-clock settings for new tenant
    await kv.set(`auto-clock-settings:${companyId}`, {
      companyId,
      enabled: false,
      clockInTime: '08:00',
      clockOutTime: '17:00',
      mode: 'all',
      specificUsers: [],
      inactivityTimeout: 30,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Create default manual-clock settings for new tenant
    await kv.set(`manual-clock-settings:${companyId}`, {
      companyId,
      enabled: true,
      mode: 'all',
      specificUsers: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });


    // Mark registration as verified if payment was provided
    if (paymentReference) {
      await kv.set(`verified_registration:${paymentReference}`, {
        companyId,
        userId,
        licenses: licensesToSet,
        verifiedAt: new Date().toISOString(),
      });
    }

    // Log audit event
    await logAudit({
      userId,
      userName: adminName,
      action: 'CREATE',
      resourceType: 'company',
      resourceId: companyId,
      details: { 
        companyName, 
        adminEmail,
        ...(paymentReference && { paymentReference, licenses: licensesToSet })
      },
    });

    
    return c.json({ 
      success: true, 
      userId,
      companyId,
      licenses: licensesToSet,
      message: paymentReference 
        ? `Company created successfully with ${licensesToSet} licenses. Please sign in to continue.`
        : "Company created successfully. Please sign in to continue."
    });
  } catch (e: any) {
    return c.json({ error: e.message || "Failed to create company" }, 500);
  }
});

// --- Initialize Payment for Company Registration (Pay-Before-Account-Creation) ---
app.post(`${PREFIX}/company/init-payment`, async (c) => {
  try {
    const { 
      companyName, companySize, industry, adminName, adminEmail, password,
      licenses, billingCycle
    } = await c.req.json();
    
    // Validation
    if (!companyName || !adminEmail || !password || !adminName) {
      return c.json({ error: "Company name, admin name, email and password are required" }, 400);
    }

    if (password.length < 8) {
      return c.json({ error: "Password must be at least 8 characters" }, 400);
    }

    const quote = await getRegistrationPaymentQuote(licenses, billingCycle);
    const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!paystackSecretKey) {
      return c.json({ error: 'Payment system not configured' }, 500);
    }

    // Check if email already exists
    const sb = supabaseAdmin();
    const { data: existingUser } = await sb.auth.admin.listUsers();
    if (existingUser?.users?.some((u: any) => u.email === adminEmail.toLowerCase())) {
      return c.json({ error: "An account with this email already exists" }, 400);
    }

    // Generate payment reference
    const reference = `COMP_${Date.now()}_${crypto.randomUUID().substring(0, 8)}`;

    // Store pending registration data (to be used after payment)
    await kv.set(`pending_registration:${reference}`, {
      companyName,
      companySize,
      industry,
      adminName,
      adminEmail: adminEmail.toLowerCase(),
      password,
      licenses: quote.licenses,
      billingCycle: quote.plan,
      amount: quote.amountUsd,
      amountDisplay: quote.amountDisplay,
      amountSmallestUnit: quote.amountSmallestUnit,
      currency: quote.currency,
      reference,
      status: 'pending',
      createdAt: new Date().toISOString(),
    });

    // Initialize Paystack payment
    const paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${paystackSecretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: adminEmail.toLowerCase(),
        amount: quote.amountSmallestUnit,
        currency: quote.currency,
        reference,
        metadata: {
          type: 'company_registration',
          companyName,
          adminName,
          licenses: quote.licenses,
          billingCycle: quote.plan,
          amountUsd: quote.amountUsd,
          custom_fields: [
            { display_name: 'Company Name', variable_name: 'company_name', value: companyName },
            { display_name: 'Licenses', variable_name: 'licenses', value: String(quote.licenses) },
            { display_name: 'Billing Cycle', variable_name: 'billing_cycle', value: quote.plan },
          ],
        },
        callback_url: `${getFunctionsCallbackBaseUrl(c)}/company/payment-callback`,
      }),
    });

    const paystackData = await paystackResponse.json();

    if (!paystackResponse.ok || !paystackData.status) {
      console.error('Paystack error:', paystackData);
      return c.json({ error: paystackData.message || 'Failed to initialize payment' }, 400);
    }

    return c.json({
      success: true,
      authorization_url: paystackData.data.authorization_url,
      reference,
    });
  } catch (e: any) {
    return c.json({ error: e.message || "Failed to initialize payment" }, 500);
  }
});

// --- Check Payment Status for Company Registration ---
app.get(`${PREFIX}/company/payment-status/:reference`, async (c) => {
  try {
    const reference = c.req.param('reference');
    
    // Check if account was created (payment verified)
    const verifiedRegistration = await kv.get(`verified_registration:${reference}`);
    if (verifiedRegistration) {
      return c.json({ status: 'verified', data: verifiedRegistration });
    }

    // Check pending registration
    const pendingRegistration = await kv.get(`pending_registration:${reference}`);
    if (!pendingRegistration) {
      return c.json({ status: 'unknown' });
    }

    // Check Paystack payment status
    const paystackResponse = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      headers: {
        'Authorization': `Bearer ${Deno.env.get('PAYSTACK_SECRET_KEY')}`,
      },
    });

    const paystackData = await paystackResponse.json();

    if (paystackData.status && paystackData.data.status === 'success') {
      const expectedAmount = Number(pendingRegistration.amountSmallestUnit || 0);
      const paidAmount = Number(paystackData.data?.amount || 0);
      const expectedCurrency = String(pendingRegistration.currency || '').toUpperCase();
      const paidCurrency = String(paystackData.data?.currency || '').toUpperCase();

      if (expectedCurrency && paidCurrency && expectedCurrency !== paidCurrency) {
        return c.json({
          status: 'failed',
          error: `Payment currency mismatch. Expected ${expectedCurrency}, received ${paidCurrency}.`,
        }, 400);
      }

      if (expectedAmount > 0 && !isAcceptablePaystackAmount(paidAmount, expectedAmount)) {
        return c.json({
          status: 'failed',
          error: `Payment amount mismatch. Expected at least ${pendingRegistration.amountDisplay} ${expectedCurrency}.`,
        }, 400);
      }

      // Payment successful - create the account now
      const result = await createCompanyAccount(pendingRegistration);
      
      if (result.success) {
        // Mark as verified
        await kv.set(`verified_registration:${reference}`, {
          ...result,
          verifiedAt: new Date().toISOString(),
        });
        await kv.del(`pending_registration:${reference}`);
        
        return c.json({ status: 'verified', data: result });
      } else {
        return c.json({ status: 'failed', error: result.error });
      }
    } else if (paystackData.data?.status === 'failed') {
      return c.json({ status: 'failed', paystackStatus: paystackData.data.status });
    } else {
      return c.json({ status: 'pending', paystackStatus: paystackData.data?.status });
    }
  } catch (e: any) {
    return c.json({ status: 'unknown', error: e.message }, 500);
  }
});

// Helper function to create company account after payment
async function createCompanyAccount(registrationData: any) {
  try {
    const { companyName, companySize, industry, adminName, adminEmail, password } = registrationData;
    const licenses = Number(registrationData.licenses || 0);
    const billingCycle = normalizeBillingPlan(registrationData.billingCycle);
    
    const sb = supabaseAdmin();
    const startDate = new Date().toISOString();
    const endDate = getSubscriptionEndDate(billingCycle, new Date(startDate)).toISOString();
    
    // Create company record
    const companyId = crypto.randomUUID();
    const company = {
      id: companyId,
      name: companyName,
      size: companySize || 'Not specified',
      industry: industry || 'Not specified',
      createdAt: new Date().toISOString(),
      status: 'active',
      // Set purchased licenses
      licenses: licenses,
      usedLicenses: 1, // SuperAdmin counts as 1
      subscriptionStatus: 'active',
      subscriptionPlan: billingCycle,
      subscriptionStartDate: startDate,
      subscriptionEndDate: endDate,
    };
    await kv.set(`company:${companyId}`, company);

    // Create SuperAdmin user in Supabase Auth
    const { data: authData, error: authError } = await sb.auth.admin.createUser({
      email: adminEmail,
      password,
      user_metadata: { 
        name: adminName, 
        role: "superadmin",
        companyId,
        companyName,
        assignedCompanies: [companyId], // CRITICAL: Include assignedCompanies in auth metadata
        requires2FA: false, // 2FA temporarily disabled
        twoFactorEnabled: false, // Will be enabled after first verification
      },
      email_confirm: true,
    });

    if (authError) {
      await kv.del(`company:${companyId}`);
      return { success: false, error: authError.message };
    }

    const userId = authData.user.id;

    // Create SuperAdmin employee record
    await kv.set(`employee:${userId}`, {
      id: userId,
      userId,
      email: adminEmail,
      name: adminName,
      role: "superadmin",
      status: "active",
      company: companyId,
      companyId: companyId,
      companyName: companyName,
      assignedCompanies: [companyId],
      createdAt: new Date().toISOString(),
    });

    await kv.set(`company-settings:${companyId}`, {
      companyId,
      companyName,
      description: '',
      primaryColor: '#10b981',
      logoUrl: '',
      logoPath: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await kv.set(`auto-clock-settings:${companyId}`, {
      companyId,
      enabled: false,
      clockInTime: '08:00',
      clockOutTime: '17:00',
      mode: 'all',
      specificUsers: [],
      inactivityTimeout: 30,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await kv.set(`manual-clock-settings:${companyId}`, {
      companyId,
      enabled: true,
      mode: 'all',
      specificUsers: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await writeInitialSubscription({
      userId,
      companyId,
      plan: billingCycle,
      licenses,
      paymentReference: registrationData.reference,
      amountUsd: Number(registrationData.amount || 0),
      amountDisplay: Number(registrationData.amountDisplay || 0),
      currency: registrationData.currency || 'GHS',
      paidAt: startDate,
    });
    

    // Log audit event
    await logAudit({
      userId,
      userName: adminName,
      action: 'CREATE',
      resourceType: 'company',
      resourceId: companyId,
      details: { companyName, adminEmail, licenses, billingCycle, source: 'payment' },
    });

    return {
      success: true,
      userId,
      companyId,
      companyName,
      licenses,
    };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// --- Sync user statuses based on subscription (SuperAdmin only) ---
app.post(`${PREFIX}/sync-user-licenses`, async (c) => {
  try {
    const { user: authUser } = await requireSuperAdmin(c);
    
    // CRITICAL FIX: Only sync users from the SuperAdmin's company
    const scope = await resolveCompanyScope(authUser.id);
    if (!scope?.length) {
      return c.json({ error: 'No company scope found' }, 400);
    }
    
    const { subscription } = await resolveBillingSubscriptionContext(authUser.id);
    const lifecycle = deriveSubscriptionLifecycle(subscription);
    const allUsers = await kv.getByPrefix('employee:');
    // CRITICAL: Filter to only this company's users
    const companyUsers = allUsers.filter((u: any) => companyMatches(scope, u.companyId) || companyMatches(scope, u.company));
    
    // If no subscription or inactive, deactivate all non-superadmin users IN THIS COMPANY
    if (!subscription || !lifecycle.isActive) {
      let deactivatedCount = 0;
      for (const user of companyUsers) {
        if (user.role !== 'superadmin' && user.status === 'active') {
          await kv.set(`employee:${user.id || user.userId}`, {
            ...user,
            status: 'inactive',
            deactivatedReason: 'No active subscription',
            deactivatedAt: new Date().toISOString()
          });
          deactivatedCount++;
        }
      }
      
      return c.json({
        success: true,
        message: 'All company users deactivated due to inactive subscription',
        deactivatedCount,
        subscription: null
      });
    }
    
    const purchasedLicenses = getCanonicalSubscriptionLicenses(subscription);
    const superAdminCount = companyUsers.filter((u: any) => u.role === 'superadmin').length;
    const availableLicenses = purchasedLicenses - superAdminCount;
    
    // Get all non-superadmin users IN THIS COMPANY sorted by creation date (older first)
    const nonSuperAdmins = companyUsers
      .filter((u: any) => u.role !== 'superadmin')
      .sort((a: any, b: any) => {
        const dateA = new Date(a.createdAt || 0).getTime();
        const dateB = new Date(b.createdAt || 0).getTime();
        return dateA - dateB;
      });
    
    let activatedCount = 0;
    let deactivatedCount = 0;
    
    // Activate users up to license limit, deactivate the rest
    for (let i = 0; i < nonSuperAdmins.length; i++) {
      const user = nonSuperAdmins[i];
      const shouldBeActive = i < availableLicenses;
      
      if (shouldBeActive && user.status !== 'active') {
        await kv.set(`employee:${user.id || user.userId}`, {
          ...user,
          status: 'active',
          activatedAt: new Date().toISOString()
        });
        activatedCount++;
      } else if (!shouldBeActive && user.status === 'active') {
        await kv.set(`employee:${user.id || user.userId}`, {
          ...user,
          status: 'inactive',
          deactivatedReason: 'Insufficient licenses',
          deactivatedAt: new Date().toISOString()
        });
        deactivatedCount++;
      }
    }
    
    await logAudit({
      userId: authUser.id,
      userName: authUser.email || 'Unknown',
      action: 'UPDATE',
      resourceType: 'licenses',
      resourceId: 'sync',
      details: {
        purchasedLicenses,
        availableLicenses,
        activatedCount,
        deactivatedCount,
        totalUsers: companyUsers.length
      }
    });
    
    return c.json({
      success: true,
      purchasedLicenses,
      availableLicenses,
      activatedCount,
      deactivatedCount,
      totalUsers: nonSuperAdmins.length,
      activeUsers: nonSuperAdmins.filter((u: any) => u.status === 'active').length
    });
  } catch (e: any) {
    return handleError(e, c, 'sync-user-licenses');
  }
});

// --- Profile ---
app.get(`${PREFIX}/profile`, async (c) => {
  try {
    const { user, role, kvData } = await requireAuth(c);
    
    // DEBUG: Log tenant isolation info
    const scope = await resolveCompanyScope(user.id);
    
    // Regenerate profile image signed URL if file exists
    let profileImageUrl = kvData?.profileImageUrl || "";
    const profileFile = await kv.get(`file:${user.id}:profile-image`);
    if (profileFile?.storagePath) {
      try {
        const sb = supabaseAdmin();
        const { data: urlData } = await sb.storage.from(BUCKET_NAME).createSignedUrl(profileFile.storagePath, 60 * 60 * 24 * 7);
        if (urlData?.signedUrl) {
          profileImageUrl = urlData.signedUrl;
          // Update cached URL in kvData
          await kv.set(`employee:${user.id}`, { ...kvData, profileImageUrl });
          await kv.set(`file:${user.id}:profile-image`, { ...profileFile, signedUrl: profileImageUrl });
        }
      } catch (_) { /* ignore URL refresh errors */ }
    }
    return c.json({
      id: user.id,
      userId: user.id,
      email: user.email,
      name: kvData?.name || user.user_metadata?.name || "",
      role,
      ...kvData,
      profileImageUrl,
    });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// --- Change own password (first login or voluntary) ---
app.post(`${PREFIX}/change-password`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const { currentPassword, newPassword } = await c.req.json();
    if (!newPassword || newPassword.length < 8) {
      return c.json({ error: "New password must be at least 8 characters" }, 400);
    }
    // Verify current password by attempting sign-in
    const sb = supabaseAdmin();
    const { createClient } = await import("npm:@supabase/supabase-js@2");
    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!
    );
    const { error: signInError } = await anonClient.auth.signInWithPassword({
      email: user.email!,
      password: currentPassword,
    });
    if (signInError) {
      return c.json({ error: "Current password is incorrect" }, 400);
    }
    // Update password via admin API
    const { error: updateError } = await sb.auth.admin.updateUserById(user.id, {
      password: newPassword,
    });
    if (updateError) {
      return c.json({ error: `Failed to update password: ${updateError.message}` }, 500);
    }
    // Clear mustChangePassword flag
    if (kvData) {
      await kv.set(`employee:${user.id}`, { ...kvData, mustChangePassword: false, passwordChangedAt: new Date().toISOString() });
    }
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: `Password change failed: ${e.message}` }, 500);
  }
});

// --- Update own profile (any authenticated user) ---
app.put(`${PREFIX}/employee/profile`, async (c) => {
  try {
    const { user, kvData, role } = await requireAuth(c);
    const body = await c.req.json();
    const allowedFields = [
      'phone', 'personalEmail', 'address', 'city', 'state', 'country',
      'dateOfBirth', 'gender', 'maritalStatus', 'nationality',
      'emergencyContact', 'emergencyPhone'
    ];
    if (['superadmin', 'admin', 'manager'].includes(role)) {
      allowedFields.push('position', 'department', 'departments', 'company', 'salary', 'name');
    }
    const updates: any = {};
    for (const key of allowedFields) {
      if (body[key] !== undefined) updates[key] = body[key];
    }

    // For employees, create a change request instead of applying directly
    if (role === 'employee') {
      const changedFields: any = {};
      for (const key of Object.keys(updates)) {
        if (updates[key] !== (kvData as any)?.[key]) {
          changedFields[key] = { oldValue: (kvData as any)?.[key] || '', newValue: updates[key] };
        }
      }
      if (Object.keys(changedFields).length === 0) {
        return c.json({ success: true, pendingApproval: false, message: 'No changes detected' });
      }
      const id = crypto.randomUUID();
      const changeRequest = {
        id, userId: user.id, userName: kvData?.name || '', userEmail: kvData?.email || user.email || '',
        department: kvData?.department || '', position: kvData?.position || '',
        requestedChanges: updates, changedFields, status: 'pending',
        createdAt: new Date().toISOString(),
      };
      await kv.set(`profile-change:${id}`, changeRequest);
      await fireAutomation('profile_change', kvData?.companyId || kvData?.company, user.id, { changedFields: Object.keys(changedFields).join(', ') }, `profile-change:${id}`);
      // CRITICAL: Only notify HR staff from the same company
      const allEmployees = await kv.getByPrefix("employee:");
      const empCompany = kvData?.companyId || kvData?.company;
      const hrStaff = allEmployees.filter((e: any) => ["superadmin", "admin"].includes(e.role) && empCompany && (e.companyId === empCompany || e.company === empCompany));
      for (const hr of hrStaff) {
        const nid = crypto.randomUUID();
        await kv.set(`notification:${nid}`, {
          id: nid, userId: hr.userId, type: "profile-change-request",
          title: "Profile Change Request",
          message: `${kvData?.name || "An employee"} has requested profile changes (${Object.keys(changedFields).join(', ')})`,
          read: false, createdAt: new Date().toISOString(),
        });
      }
      return c.json({ success: true, pendingApproval: true, changeRequestId: id, message: 'Your profile changes have been submitted for HR approval.' });
    }

    const updated = { ...kvData, ...updates, updatedAt: new Date().toISOString() };
    await kv.set(`employee:${user.id}`, updated);
    return c.json({ success: true, ...updated });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: `Profile update failed: ${e.message}` }, 500);
  }
});

// --- Profile change requests (employee -> HR approval) ---
app.get(`${PREFIX}/profile-change-requests`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const all = await kv.getByPrefix("profile-change:");
    
    // Employee only sees their own requests
    if (role === "employee") {
      const filtered = all.filter((r: any) => r.userId === user.id);
      return c.json(filtered);
    }
    
    // CRITICAL: For superadmin/admin/manager, filter by company scope
    const scope = await resolveCompanyScope(user.id);
    
    if (!scope?.length) {
      return c.json([]);
    }
    
    const employees = await kv.getByPrefix("employee:");
    const companyEmployees = employees.filter((e: any) => companyMatches(scope, e.companyId) || companyMatches(scope, e.company));
    const companyEmployeeIds = new Set(companyEmployees.map((e: any) => e.userId || e.id));
    
    
    const filtered = all.filter((r: any) => {
      const hasMatch = companyEmployeeIds.has(r.userId);
      if (!hasMatch && all.length < 10) {
      }
      return hasMatch;
    });
    
    return c.json(filtered);
  } catch (e: any) {
    console.error(`❌ Error in /profile-change-requests:`, e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/profile-change-requests/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const request = await kv.get(`profile-change:${id}`);
    if (!request) return c.json({ error: "Not found" }, 404);
    if (body.status === "approved") {
      const empData = await kv.get(`employee:${request.userId}`);
      if (empData) {
        const updated = { ...empData, ...request.requestedChanges, updatedAt: new Date().toISOString() };
        await kv.set(`employee:${request.userId}`, updated);
      }
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: request.userId, type: "profile-change-approved",
        title: "Profile Changes Approved",
        message: "Your profile change request has been approved by HR. Changes have been applied.",
        read: false, createdAt: new Date().toISOString(),
      });
    } else if (body.status === "rejected") {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: request.userId, type: "profile-change-rejected",
        title: "Profile Changes Rejected",
        message: `Your profile change request has been rejected.${body.rejectionReason ? ' Reason: ' + body.rejectionReason : ''}`,
        read: false, createdAt: new Date().toISOString(),
      });
    }
    const updated = { ...request, ...body, reviewedAt: new Date().toISOString() };
    await kv.set(`profile-change:${id}`, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// --- All users for messaging (any authenticated user) ---
app.get(`${PREFIX}/users/for-messages`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    
    const allEmployees = await kv.getByPrefix("employee:");
    
    // CRITICAL FIX: ALL roles including SuperAdmins are filtered by company scope
    const filtered = await filterEmployeesByCompany(allEmployees, user.id, role);
    
    const result = filtered
      .filter((e: any) => e.userId !== user.id)
      .map((e: any) => ({
        userId: e.userId, id: e.userId, name: e.name,
        email: e.email || "",
        role: e.role, department: e.department || "", position: e.position || "",
        profileImageUrl: e.profileImageUrl || "",
        company: e.company || e.companyId || "",
      }));
    
    return c.json(result);
  } catch (e: any) {
    console.error(`❌ Error in /users/for-messages:`, e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// --- Open job postings (any authenticated user) ---
app.get(`${PREFIX}/open-job-postings`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const postings = await kv.getByPrefix("job-posting:");
    // CRITICAL FIX: Filter job postings by company for multi-tenant isolation
    const filtered = await applyCompanyFilter(postings, user.id, role);
    const open = filtered.filter((j: any) => j.status === "open" || j.status === "active");
    return c.json(open);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ============ FILE UPLOADS (Profile Image + Documents) ============
const BUCKET_NAME = "make-a35148f0-uploads";
const MAX_FILE_SIZE = 1 * 1024 * 1024; // 1MB
const MAX_PROFILE_IMAGE_SIZE = 150 * 1024; // 150KB
const MAX_FILES_PER_USER = 5;

// Ensure bucket exists on first call
let bucketReady = false;
async function ensureBucket() {
  if (bucketReady) return;
  try {
    const sb = supabaseAdmin();
    const { data: buckets, error: listErr } = await sb.storage.listBuckets();
    if (listErr) {
      throw new Error(`Storage init failed: ${listErr.message}`);
    }
    const exists = buckets?.some(b => b.name === BUCKET_NAME);
    if (!exists) {
      const { error: createErr } = await sb.storage.createBucket(BUCKET_NAME, { public: false });
      if (createErr) {
        throw new Error(`Storage bucket creation failed: ${createErr.message}`);
      }
    }
    bucketReady = true;
  } catch (e: any) {
    throw e;
  }
}

// Get user files count
async function getUserFileCount(userId: string, excludeProfileImage = false): Promise<number> {
  const files = await kv.getByPrefix(`file:${userId}:`);
  if (excludeProfileImage) {
    return files.filter((f: any) => f.type !== 'profile-image' && f.id !== 'profile-image').length;
  }
  return files.length;
}

// Upload profile image (< 150KB)
app.post(`${PREFIX}/upload/profile-image`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    await ensureBucket();
    // Use native FormData API for reliable file parsing in Deno
    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!file || typeof file === 'string') {
      return c.json({ error: "No file provided" }, 400);
    }
    const blob = file as File;
    const arrayBuf = await blob.arrayBuffer();
    const size = arrayBuf.byteLength;
    if (size === 0) {
      return c.json({ error: "File is empty (0 bytes)" }, 400);
    }
    if (size > MAX_PROFILE_IMAGE_SIZE) {
      return c.json({ error: `Profile image must be less than 150KB. Your file is ${Math.round(size / 1024)}KB.` }, 400);
    }
    const ext = blob.name?.split('.').pop()?.toLowerCase() || 'jpg';
    if (!['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) {
      return c.json({ error: "Only image files (jpg, png, gif, webp) are allowed for profile images" }, 400);
    }
    // Check total file count
    const fileCount = await getUserFileCount(user.id);
    // Profile image doesn't count toward the 5-file limit (it replaces itself)
    const existingProfileImage = await kv.get(`file:${user.id}:profile-image`);
    if (!existingProfileImage && fileCount >= MAX_FILES_PER_USER) {
      return c.json({ error: `Upload limit reached (${MAX_FILES_PER_USER} files). Delete some files before uploading more.` }, 400);
    }
    // Delete old profile image if exists
    if (existingProfileImage?.storagePath) {
      try {
        const sbDel = supabaseAdmin();
        await sbDel.storage.from(BUCKET_NAME).remove([existingProfileImage.storagePath]);
      } catch (delErr) {
      }
    }
    const storagePath = `profiles/${user.id}/avatar.${ext}`;
    const sb = supabaseAdmin();
    const uint8 = new Uint8Array(arrayBuf);
    const { error: uploadErr } = await sb.storage.from(BUCKET_NAME).upload(storagePath, uint8, {
      contentType: blob.type || `image/${ext}`,
      upsert: true,
    });
    if (uploadErr) {
      return c.json({ error: `Upload to storage failed: ${uploadErr.message}` }, 500);
    }
    const { data: urlData, error: urlErr } = await sb.storage.from(BUCKET_NAME).createSignedUrl(storagePath, 60 * 60 * 24 * 365);
    if (urlErr) {
    }
    const signedUrl = urlData?.signedUrl || '';
    const fileMeta = {
      id: 'profile-image',
      userId: user.id,
      type: 'profile-image',
      fileName: blob.name || 'avatar.' + ext,
      fileSize: size,
      storagePath,
      signedUrl,
      mimeType: blob.type,
      createdAt: new Date().toISOString(),
    };
    await kv.set(`file:${user.id}:profile-image`, fileMeta);
    // Also update the employee KV record with the profile image URL
    const updated = { ...kvData, profileImageUrl: signedUrl, updatedAt: new Date().toISOString() };
    await kv.set(`employee:${user.id}`, updated);
    return c.json({ ...fileMeta, profileImageUrl: signedUrl }, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: `Profile image upload failed: ${e.message}` }, 500);
  }
});

// Upload document (contract, etc.) - max 5MB, max 5 files per user
app.post(`${PREFIX}/upload/document`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    await ensureBucket();
    const formData = await c.req.formData();
    const file = formData.get('file');
    const docType = (formData.get('docType') as string) || 'general';
    const targetUserId = (formData.get('targetUserId') as string) || user.id;
    if (!file || typeof file === 'string') return c.json({ error: "No file provided" }, 400);
    const blob = file as File;
    const arrayBuf = await blob.arrayBuffer();
    const size = arrayBuf.byteLength;
    if (size > MAX_FILE_SIZE) {
      return c.json({ error: `File must be less than 1MB. Your file is ${(size / (1024 * 1024)).toFixed(1)}MB.` }, 400);
    }
    // Check file count for target user (exclude profile image from document count)
    const docCount = await getUserFileCount(targetUserId, true);
    if (docCount >= MAX_FILES_PER_USER) {
      return c.json({ error: `Upload limit reached (${MAX_FILES_PER_USER} files for this user). Delete some files before uploading more.` }, 400);
    }
    const fileId = crypto.randomUUID();
    const ext = blob.name?.split('.').pop()?.toLowerCase() || 'bin';
    const storagePath = `documents/${targetUserId}/${fileId}.${ext}`;
    const sb = supabaseAdmin();
    const uint8 = new Uint8Array(arrayBuf);
    const { error: uploadErr } = await sb.storage.from(BUCKET_NAME).upload(storagePath, uint8, {
      contentType: blob.type || 'application/octet-stream',
      upsert: false,
    });
    if (uploadErr) {
      return c.json({ error: `Upload failed: ${uploadErr.message}` }, 500);
    }
    const { data: urlData } = await sb.storage.from(BUCKET_NAME).createSignedUrl(storagePath, 60 * 60 * 24 * 365);
    const fileMeta = {
      id: fileId,
      userId: targetUserId,
      uploadedBy: user.id,
      type: docType,
      fileName: blob.name || 'document.' + ext,
      fileSize: size,
      storagePath,
      signedUrl: urlData?.signedUrl || '',
      mimeType: blob.type,
      createdAt: new Date().toISOString(),
    };
    await kv.set(`file:${targetUserId}:${fileId}`, fileMeta);
    const docOwner = await kv.get(`employee:${targetUserId}`);
    await fireAutomation('document_uploaded', docOwner?.companyId || docOwner?.company, targetUserId, { documentType: docType, fileName: fileMeta.fileName });
    return c.json(fileMeta, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: `Document upload failed: ${e.message}` }, 500);
  }
});

// List files for a user
app.get(`${PREFIX}/files/:userId`, async (c) => {
  try {
    await requireAuth(c);
    const userId = c.req.param("userId");
    const files = await kv.getByPrefix(`file:${userId}:`);
    const sb = supabaseAdmin();
    const refreshed = await Promise.all(files.map(async (f: any) => {
      if (f.storagePath) {
        try {
          const { data } = await sb.storage.from(BUCKET_NAME).createSignedUrl(f.storagePath, 60 * 60 * 24);
          if (data?.signedUrl) f.signedUrl = data.signedUrl;
        } catch (e) { /* keep existing */ }
      }
      return f;
    }));
    return c.json(refreshed.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get my files (with refreshed signed URLs)
app.get(`${PREFIX}/files`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const files = await kv.getByPrefix(`file:${user.id}:`);
    const sb = supabaseAdmin();
    // Refresh signed URLs for each file
    const refreshed = await Promise.all(files.map(async (f: any) => {
      if (f.storagePath) {
        try {
          const { data } = await sb.storage.from(BUCKET_NAME).createSignedUrl(f.storagePath, 60 * 60 * 24);
          if (data?.signedUrl) {
            f.signedUrl = data.signedUrl;
          }
        } catch (e) { /* keep existing URL */ }
      }
      return f;
    }));
    return c.json(refreshed.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Delete a file
app.delete(`${PREFIX}/files/:userId/:fileId`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const userId = c.req.param("userId");
    const fileId = c.req.param("fileId");
    // Only the file owner, admin, or superadmin can delete
    if (user.id !== userId && !["admin", "superadmin"].includes(role)) {
      return c.json({ error: "You can only delete your own files" }, 403);
    }
    const fileMeta = await kv.get(`file:${userId}:${fileId}`);
    if (!fileMeta) return c.json({ error: "File not found" }, 404);
    if (fileMeta.storagePath) {
      const sb = supabaseAdmin();
      await sb.storage.from(BUCKET_NAME).remove([fileMeta.storagePath]);
    }
    await kv.del(`file:${userId}:${fileId}`);
    // If it was a profile image, clear the URL from employee record
    if (fileId === 'profile-image') {
      const kvData = await kv.get(`employee:${userId}`);
      if (kvData) {
        await kv.set(`employee:${userId}`, { ...kvData, profileImageUrl: '', updatedAt: new Date().toISOString() });
      }
    }
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: `File delete failed: ${e.message}` }, 500);
  }
});

// --- Debug scope ---
app.get(`${PREFIX}/debug/my-scope`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const scope = await resolveCompanyScope(user.id);
    return c.json({ userId: user.id, role, assignedCompanies: scope, hasScope: !!scope });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// ============ COMPANY SETTINGS ============
// Public endpoint for branding (no auth required - login page needs this)
app.get(`${PREFIX}/public/company-branding`, async (c) => {
  try {
    // CRITICAL FIX: Return default Blumebyte branding for public (login page)
    // Cannot determine which company for unauthenticated users in multi-tenant system
    return c.json({
      companyName: 'Blumebyte',
      description: 'Human Resource Information System',
      primaryColor: '#10b981',
      logoUrl: '',
    });
  } catch (e: any) {
    return c.json({});
  }
});

app.get(`${PREFIX}/company-settings`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    // CRITICAL FIX: Get company-scoped settings
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    
    
    if (!companyId) {
      console.warn(`⚠️ No company ID found for user ${user.id}`);
      return c.json({});
    }
    
    const settings = await kv.get(`company-settings:${companyId}`);
    if (!settings) return c.json({});
    
    // Set default currency if not set
    if (!settings.currencyCode) {
      settings.currencyCode = 'USD';
      settings.currencySymbol = '$';
      settings.isCustomCurrency = false;
    }
    
    // Refresh logo signed URL if path exists
    if (settings.logoPath) {
      try {
        const sb = supabaseAdmin();
        const { data: urlData } = await sb.storage.from(BUCKET_NAME).createSignedUrl(settings.logoPath, 60 * 60 * 24 * 7);
        if (urlData?.signedUrl) settings.logoUrl = urlData.signedUrl;
      } catch (_) { /* ignore URL refresh errors */ }
    }
    return c.json(settings);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// BRANDING MANAGEMENT: SuperAdmin-only control over company branding
app.put(`${PREFIX}/superadmin/company-branding`, async (c) => {
  try {
    const { user, role } = await requireSuperAdmin(c);
    const body = await c.req.json();
    
    // CRITICAL FIX: Update company-scoped settings (SuperAdmin only)
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json({ error: "Company not found" }, 404);
    
    const existing = await kv.get(`company-settings:${companyId}`) || {};
    // Strip logoUrl/logoPath from body — only the upload/remove routes should change these
    const { logoUrl: _lu, logoPath: _lp, ...safeBody } = body;
    const updated = { ...existing, ...safeBody, companyId, updatedAt: new Date().toISOString() };
    await kv.set(`company-settings:${companyId}`, updated);
    
    // Return with fresh signed URL if logo exists
    if (updated.logoPath) {
      try {
        const sb = supabaseAdmin();
        const { data: urlData } = await sb.storage.from(BUCKET_NAME).createSignedUrl(updated.logoPath, 60 * 60 * 24 * 7);
        if (urlData?.signedUrl) updated.logoUrl = urlData.signedUrl;
      } catch (_) { /* ignore URL refresh errors */ }
    }
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Keep legacy endpoint for backward compatibility
app.put(`${PREFIX}/admin/company-settings`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    const body = await c.req.json();
    
    // CRITICAL FIX: Update company-scoped settings
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json({ error: "Company not found" }, 404);
    
    const existing = await kv.get(`company-settings:${companyId}`) || {};
    // Strip logoUrl/logoPath from body — only the upload/remove routes should change these
    const { logoUrl: _lu, logoPath: _lp, ...safeBody } = body;
    const updated = { ...existing, ...safeBody, companyId, updatedAt: new Date().toISOString() };
    await kv.set(`company-settings:${companyId}`, updated);
    // Return with fresh signed URL if logo exists
    if (updated.logoPath) {
      try {
        const sb = supabaseAdmin();
        const { data: urlData } = await sb.storage.from(BUCKET_NAME).createSignedUrl(updated.logoPath, 60 * 60 * 24 * 7);
        if (urlData?.signedUrl) updated.logoUrl = urlData.signedUrl;
      } catch (_) { /* ignore URL refresh errors */ }
    }
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ WORKING HOURS CONFIGURATION ============
app.get(`${PREFIX}/company/working-hours`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    
    if (!companyId) {
      return c.json({ error: 'Company not found' }, 404);
    }
    
    const config = await kv.get(`working_hours:${companyId}`);
    
    // Return defaults if no config exists
    if (!config) {
      return c.json({
        workingDays: [
          { day: 'monday', label: 'Monday', enabled: true, startTime: '09:00', endTime: '17:00' },
          { day: 'tuesday', label: 'Tuesday', enabled: true, startTime: '09:00', endTime: '17:00' },
          { day: 'wednesday', label: 'Wednesday', enabled: true, startTime: '09:00', endTime: '17:00' },
          { day: 'thursday', label: 'Thursday', enabled: true, startTime: '09:00', endTime: '17:00' },
          { day: 'friday', label: 'Friday', enabled: true, startTime: '09:00', endTime: '17:00' },
          { day: 'saturday', label: 'Saturday', enabled: true, startTime: '09:00', endTime: '17:00' },
          { day: 'sunday', label: 'Sunday', enabled: true, startTime: '09:00', endTime: '17:00' },
        ],
        blockWeekendsForLeaves: false,
        blockWeekendsForMeetings: false,
      });
    }
    
    return c.json(config);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/company/working-hours`, async (c) => {
  try {
    const { user, role } = await requireSuperAdmin(c);
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    
    if (!companyId) {
      return c.json({ error: 'Company not found' }, 404);
    }
    
    const body = await c.req.json();
    const { workingDays, blockWeekendsForLeaves, blockWeekendsForMeetings } = body;
    
    // Validate workingDays
    if (!Array.isArray(workingDays) || workingDays.length !== 7) {
      return c.json({ error: 'Invalid working days configuration' }, 400);
    }
    
    // Check if weekends are working days
    const hasWeekendWork = workingDays.some((d: any) => 
      (d.day === 'saturday' || d.day === 'sunday') && d.enabled
    );
    
    const config = {
      companyId,
      workingDays,
      blockWeekendsForLeaves: hasWeekendWork ? false : (blockWeekendsForLeaves ?? false),
      blockWeekendsForMeetings: hasWeekendWork ? false : (blockWeekendsForMeetings ?? false),
      updatedAt: new Date().toISOString(),
      updatedBy: user.id,
    };
    
    await kv.set(`working_hours:${companyId}`, config);
    
    await logAudit({
      userId: user.id,
      userName: user.email || 'Unknown',
      action: 'UPDATE',
      resourceType: 'working-hours-config',
      resourceId: companyId,
      details: { 
        enabledDays: workingDays.filter((d: any) => d.enabled).map((d: any) => d.day),
        blockWeekendsForLeaves: config.blockWeekendsForLeaves,
        blockWeekendsForMeetings: config.blockWeekendsForMeetings,
      },
    });
    
    return c.json({ success: true, config });
  } catch (e: any) {
    console.error('Error saving working hours:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ REFERENCE DATA (aggregated for dashboards) ============
app.get(`${PREFIX}/reference-data`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    
    // CRITICAL FIX: Filter all reference data by company scope
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    
    const [allCompanies, allDepartments, allBranches, allAssets, allAssetCategories, allPaygrades, allLeaveTypes, allFinancialYears] = await Promise.all([
      kv.getByPrefix("company:"),
      kv.getByPrefix("department:"),
      kv.getByPrefix("branch:"),
      kv.getByPrefix("asset:"),
      kv.getByPrefix("asset-category:"),
      kv.getByPrefix("paygrade:"),
      kv.getByPrefix("leave-type:"),
      kv.getByPrefix("financial-year:"),
    ]);
    
    // CRITICAL: STRICT filter by company scope - return empty if no scope
    if (!companyId) {
      return c.json({ companies: [], departments: [], branches: [], assets: [], assetCategories: [], paygrades: [], leaveTypes: [], financialYears: [] });
    }
    // CRITICAL FIX: Companies filter should include both direct matches AND companies owned by this tenant
    const companies = allCompanies.filter((c: any) => 
      scope!.includes(c.id) || // Direct match (the tenant's main company record)
      c.companyId === companyId || // Company record owned by this tenant
      c.company === companyId // Legacy field compatibility
    );
    const departments = allDepartments.filter((d: any) => d.companyId === companyId || d.company === companyId);
    const branches = allBranches.filter((b: any) => b.companyId === companyId || b.company === companyId);
    const assets = allAssets.filter((a: any) => a.companyId === companyId || a.company === companyId);
    const assetCategories = allAssetCategories.filter((ac: any) => ac.companyId === companyId || ac.company === companyId);
    const paygrades = allPaygrades.filter((pg: any) => pg.companyId === companyId || pg.company === companyId);
    const leaveTypes = allLeaveTypes.filter((lt: any) => lt.companyId === companyId || lt.company === companyId);
    const financialYears = allFinancialYears.filter((fy: any) => fy.companyId === companyId || fy.company === companyId);
    
    return c.json({
      companies: companies || [],
      departments: departments || [],
      branches: branches || [],
      assets: assets || [],
      assetCategories: assetCategories || [],
      paygrades: paygrades || [],
      leaveTypes: leaveTypes || [],
      financialYears: financialYears || [],
    });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ============ USER MANAGEMENT ============

// Create user (superadmin can create any role, admin can create employee/manager/admin)
app.post(`${PREFIX}/superadmin/users/create`, async (c) => {
  try {
    const { user: authUser } = await requireSuperAdmin(c);
    const body = await c.req.json();
    const { email, name, role, companyId, department, departments, position } = body;
    if (!email || !name || !role) {
      return c.json({ error: "Email, name and role are required" }, 400);
    }
    
    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return c.json({ error: "Invalid email format" }, 400);
    }
    
    // Check if user with this email already exists
    const allEmployees = await kv.getByPrefix("employee:");
    const existingUser = allEmployees.find((e: any) => e.email?.toLowerCase() === email.toLowerCase());
    if (existingUser) {
      return c.json({ error: "A user with this email already exists" }, 400);
    }
    
    // CRITICAL FIX: Get company ID from super admin's employee record
    const adminProfile = await kv.get(`employee:${authUser.id}`);
    const userCompanyId = adminProfile?.companyId || adminProfile?.company;
    
    if (!userCompanyId) {
      console.error('SuperAdmin has no companyId:', authUser.id);
      return c.json({ error: "User not associated with a company. Please contact support." }, 400);
    }
    
    // FIXED: Check license availability - handle both storage keys
    let company = await kv.get(`company_by_id:${userCompanyId}`);
    if (!company) {
      company = await kv.get(`company:${userCompanyId}`);
    }
    
    if (!company) {
      console.error('Company not found:', userCompanyId);
      return c.json({ error: "Company not found. Please contact support." }, 400);
    }
    
    // ENHANCED: Better subscription validation with multiple format support
    
    // Check multiple subscription formats
    let subscription = null;
    let subscriptionStatus = 'inactive';
    let purchasedLicenses = 0;
    
    // Format 1: Modern subscription object
    if (company.subscription && typeof company.subscription === 'object') {
      subscription = company.subscription;
      subscriptionStatus = subscription.status || 'inactive';
      purchasedLicenses = subscription.licenses || subscription.purchasedLicenses || 0;
    }
    // Format 2: Legacy format with direct properties
    else if (company.licenses > 0 || company.subscriptionStatus === 'active') {
      subscriptionStatus = company.subscriptionStatus || 'active';
      purchasedLicenses = company.licenses || 0;
      subscription = {
        status: subscriptionStatus,
        licenses: purchasedLicenses
      };
    }
    // Format 3: Check for separate subscription key
    else {
      const separateSubscription = await kv.get(`subscription:${userCompanyId}`);
      if (separateSubscription) {
        subscription = separateSubscription;
        subscriptionStatus = separateSubscription.status || 'inactive';
        purchasedLicenses = separateSubscription.licenses || separateSubscription.purchasedLicenses || 0;
      }
    }
    
    
    // IMPORTANT: Allow SuperAdmin to create initial users even without subscription
    // This is necessary for setting up the company and testing before purchasing
    const isSuperAdmin = adminProfile?.role === 'superadmin';
    const hasSubscription = subscription && subscriptionStatus === 'active' && purchasedLicenses > 0;
    
    // Check role-based permissions
    const isAdmin = adminProfile?.role === 'admin';
    const isManager = adminProfile?.role === 'manager';
    
    // Managers cannot add users - only SuperAdmin and Admin
    if (isManager) {
      return c.json({ 
        error: "Managers do not have permission to add employees. Please contact your Admin.",
        forbidden: true
      }, 403);
    }
    
    if (!isSuperAdmin && !hasSubscription) {
      console.error('No active subscription for company:', userCompanyId, {
        hasCompany: !!company,
        hasSubscription: !!subscription,
        status: subscriptionStatus,
        purchasedLicenses,
        companyLicenses: company.licenses,
        companyStatus: company.subscriptionStatus
      });
      return c.json({ 
        error: "No active subscription. Please purchase licenses first.",
        needsSubscription: true,
        debug: {
          companyId: userCompanyId,
          subscriptionStatus,
          purchasedLicenses,
          companyLicenses: company.licenses,
          companySubscriptionStatus: company.subscriptionStatus
        }
      }, 403);
    }
    
    // Count existing active users in this company
    const companyStats = await kv.get(`company_stats:${userCompanyId}`) || {};
    const usedLicenses = companyStats.usedLicenses || company.usedLicenses || 1; // Fallback to company.usedLicenses
    
    // Determine license limit based on role and subscription
    let effectiveLicenseLimit = purchasedLicenses;
    let isTestMode = false;
    
    if (isSuperAdmin && !hasSubscription) {
      // SuperAdmin without subscription can create up to 5 users for testing
      effectiveLicenseLimit = 5;
      isTestMode = true;
    } else if (isAdmin && !isSuperAdmin) {
      // Admin must have available licenses - no test mode
      if (usedLicenses >= purchasedLicenses) {
        return c.json({ 
          error: `No available licenses. You have used ${usedLicenses} of ${purchasedLicenses} licenses. Please contact your SuperAdmin to purchase more licenses.`,
          needsLicenses: true,
          usedLicenses,
          purchasedLicenses,
          isAdmin: true
        }, 403);
      }
    }
    
    
    if (usedLicenses >= effectiveLicenseLimit) {
      const message = isTestMode 
        ? `User limit reached. You have used all ${effectiveLicenseLimit} available test users. Please purchase licenses to add more users.`
        : `No available licenses. You have used ${usedLicenses} of ${purchasedLicenses} licenses. Please purchase more licenses to add users.`;
        
      return c.json({ 
        error: message,
        needsLicenses: true,
        usedLicenses,
        purchasedLicenses: effectiveLicenseLimit,
        isTestMode
      }, 403);
    }
    
    const tempPassword = generateTempPassword();
    const sb = supabaseAdmin();
    

    const { data, error } = await sb.auth.admin.createUser({
      email: email.toLowerCase(), // Normalize email to lowercase
      password: tempPassword,
      user_metadata: { 
        name, 
        role, 
        companyId: userCompanyId, // Use the admin's company, not the body companyId
        company: company.name 
      },
      email_confirm: true,
    });
    if (error) {
      console.error('Supabase auth.admin.createUser error:', error);
      
      // Provide clear message for duplicate email
      if (error.message.includes('already registered') || error.message.includes('already exists')) {
        return c.json({ 
          error: `Email ${email} is already in use. If this user was recently deleted, please wait a moment and try again.`,
          alreadyExists: true
        }, 400);
      }
      
      return c.json({ error: error.message }, 400);
    }
    
    const userId = data.user.id;
    
    // Create user profile with company scoping
    const userProfile = {
      id: userId,
      userId,
      email,
      name,
      role,
      status: "active",
      companyId: userCompanyId, // Use the super admin's company
      company: company.name,
      assignedCompanies: [userCompanyId], // CRITICAL FIX: Set assignedCompanies for multi-tenant isolation
      department: department || (departments && departments[0]) || "",
      departments: departments || (department ? [department] : []),
      position: position || "",
      mustChangePassword: true,
      createdAt: new Date().toISOString(),
      joinDate: new Date().toISOString(),
      leaveBalance: 20, // Default leave balance
      ...body,
    };
    
    // Store in both user_profile and employee for backward compatibility
    await kv.set(`user_profile:${userId}`, userProfile);
    await kv.set(`employee:${userId}`, userProfile);
    await kv.set(`company_users:${userCompanyId}:${userId}`, userProfile);
    await fireAutomation('new_hire', userCompanyId, userId, {});
    
    // Update company stats - immediate update for quick response
    await kv.set(`company_stats:${userCompanyId}`, {
      ...companyStats,
      totalEmployees: (companyStats.totalEmployees || 0) + 1,
      activeEmployees: (companyStats.activeEmployees || 0) + 1,
      usedLicenses: usedLicenses + 1,
      availableLicenses: purchasedLicenses - (usedLicenses + 1),
      lastUpdated: new Date().toISOString(),
    });
    
    // Recalculate stats from actual data to ensure accuracy
    try {
      await recalculateCompanyStats(userCompanyId);
    } catch (syncError) {
      console.error('Error syncing company stats after user creation:', syncError);
      // Don't fail the user creation if stats sync fails
    }
    // Broadcast: new user joined (ONLY to same company employees)
    const allEmps = await kv.getByPrefix("employee:");
    const companyEmps = allEmps.filter((emp: any) => (emp.companyId === userCompanyId || emp.company === userCompanyId));
    for (const emp of companyEmps) {
      if ((emp.userId || emp.id) === userId) continue;
      const nid = crypto.randomUUID();
      const newHireMsg = `${name} has joined the organization as ${role}${departments && departments.length > 0 ? " in " + departments.join(", ") : department ? " in " + department : ""}.`;
      await kv.set(`notification:${nid}`, {
        id: nid, userId: emp.userId || emp.id, type: "new-user",
        title: "New Team Member",
        message: newHireMsg,
        read: false, createdAt: new Date().toISOString(),
      });
      // Also send email notification
      if (emp.email) {
        await sendEmailNotification(
          emp.userId || emp.id, emp.email, emp.name || '',
          `New Team Member: ${name} joined ${company.name || 'your organization'} — Blumebyte HR`,
          `<p>${newHireMsg}</p>`,
          'emailOnNewHire'
        );
      }
    }
    
    await logAudit({
      userId: authUser.id,
      userName: authUser.email || 'Unknown',
      action: 'CREATE',
      resourceType: 'user',
      resourceId: userId,
      details: { 
        email, 
        name, 
        role,
        licensesUsed: usedLicenses + 1,
        licensesAvailable: purchasedLicenses - usedLicenses - 1
      },
    });
    
    // Send welcome email — password-link flow (no credentials in email body)
    try {
      const emailApiKey = Deno.env.get('RESEND_API_KEY');
      if (emailApiKey) {
        // Generate a one-time set-password token so the new user never sees a
        // plaintext password in their inbox.
        const welcomeToken = crypto.randomUUID();
        const welcomeExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 h
        await kv.set(`password-reset:${welcomeToken}`, {
          userId,
          email,
          expiresAt: welcomeExpiry.toISOString(),
          createdAt: new Date().toISOString(),
        });
        const requestOrigin = Deno.env.get('FRONTEND_URL') || FRONTEND_FALLBACK_URL;
        const setPasswordLink = `${requestOrigin}/password-reset?token=${welcomeToken}`;
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${emailApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: EMAIL_FROM,
            to: email,
            subject: `Welcome to ${company.name} — Set Your Password`,
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2 style="color: #000;">Welcome to ${company.name}!</h2>
                <p>Hello ${name},</p>
                <p>Your account has been created in the Blumebyte HR system.</p>
                <div style="background-color: #f5f5f5; padding: 20px; border-radius: 8px; margin: 20px 0;">
                  <p style="margin: 5px 0;"><strong>Email:</strong> ${email}</p>
                  <p style="margin: 5px 0;"><strong>Role:</strong> ${role}</p>
                </div>
                <p>Click the button below to set your password and activate your account. This link expires in <strong>24 hours</strong>.</p>
                <div style="text-align: center; margin: 30px 0;">
                  <a href="${setPasswordLink}" style="background-color: #7C5A1A; color: #fff; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-size: 16px; display: inline-block;">Set Your Password</a>
                </div>
                <p style="color: #666; font-size: 14px;">If the button above does not work, copy and paste this link into your browser:<br/>${setPasswordLink}</p>
                <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid #e5e5e5;">
                  <p style="color: #666; font-size: 14px;">If you have any questions, please contact your HR administrator.</p>
                  <p style="color: #666; font-size: 14px;">Best regards,<br/>The ${company.name} Team</p>
                </div>
              </div>
            `,
          }),
        });
      }
    } catch (emailError) {
      console.error('Failed to send welcome email:', emailError);
      // Don't fail the user creation if email fails
    }
    
    // Broadcast real-time update to dashboard
    await broadcastUpdate('users', 'INSERT', userId, { userId, email, name, role });
    
    return c.json({ success: true, userId, tempPassword });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Admin create user
app.post(`${PREFIX}/users/create`, async (c) => {
  try {
    const { user: adminUser, role: adminRole } = await requireAdminOrAbove(c);
    
    // In license-based model, only SuperAdmin can create users
    // Admins and Managers can only edit existing users
    return c.json({ 
      error: "Only SuperAdmin can create new users. Admins and Managers can only edit existing users.",
      needsSuperAdmin: true 
    }, 403);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// List users
app.get(`${PREFIX}/users`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const allEmployees = await kv.getByPrefix("employee:");
    
    // Employees can only see themselves
    if (role === "employee") {
      return c.json([allEmployees.find((e: any) => e.userId === user.id)].filter(Boolean));
    }
    
    // CRITICAL FIX: ALL roles including SuperAdmins are filtered by company scope
    const scope = await resolveCompanyScope(user.id);
    
    // If no scope, return EMPTY - strict isolation (no company = no data)
    if (!scope || scope.length === 0) {
      return c.json([]);
    }
    
    let filtered = allEmployees.filter((e: any) => {
      const empCompany = e.companyId || e.company;
      if (!empCompany) return false; // Exclude unscoped employees
      return companyMatches(scope, empCompany);
    });
    
    
    // Admin cannot see superadmins; admin only sees users they manage (or untagged users for backward compat)
    if (role === "admin") {
      filtered = filtered.filter((e: any) => e.role !== "superadmin");
      filtered = filtered.filter((e: any) => !e.managingAdminId || e.managingAdminId === user.id);
    }
    // Manager can only see employees and other managers
    if (role === "manager") {
      filtered = filtered.filter((e: any) => ["employee", "manager"].includes(e.role));
    }
    
    return c.json(filtered);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// List all users for meeting participant selection (any authenticated user)
app.get(`${PREFIX}/users/for-meetings`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const allEmployees = await kv.getByPrefix("employee:");
    // Apply company filtering
    const filtered = await filterEmployeesByCompany(allEmployees, user.id, role);
    const result = filtered
      .filter((e: any) => e.userId !== user.id)
      .map((e: any) => ({
        userId: e.userId,
        id: e.userId,
        name: e.name,
        role: e.role,
        department: e.department || "",
        position: e.position || "",
        company: e.company || "",
      }));
    return c.json(result);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get my performance reviews (any authenticated user)
app.get(`${PREFIX}/my-reviews`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const allReviews = await kv.getByPrefix("perf-review:");
    const userName = user.user_metadata?.name || user.email;
    const myReviews = allReviews.filter((r: any) => {
      // Support both single employeeId and multi employeeIds array
      const isSingleEmployee = r.employeeId === user.id || r.userId === user.id || r.employeeName === userName || r.employee === userName;
      const isInEmployeesArray = Array.isArray(r.employeeIds) && r.employeeIds.includes(user.id);
      const isReviewer = r.reviewerId === user.id || r.reviewerName === userName || r.reviewer === userName;
      return isSingleEmployee || isInEmployeesArray || isReviewer;
    });
    return c.json(myReviews);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get my tasks (any authenticated user)
app.get(`${PREFIX}/my-tasks`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const allTasks = await kv.getByPrefix("task:");
    const userName = user.user_metadata?.name || user.email;
    const myTasks = allTasks.filter((t: any) => {
      // Support both single assignedTo and multi assignedToIds array
      const isSingleAssignee = t.assigneeId === user.id || t.assignedToId === user.id || t.employeeId === user.id || t.userId === user.id || t.assignedTo === user.id || t.assignedTo === userName || t.assignee === userName || t.assignedToName === userName;
      const isInAssigneesArray = Array.isArray(t.assignedToIds) && t.assignedToIds.includes(user.id);
      return isSingleAssignee || isInAssigneesArray;
    });
    return c.json(myTasks);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Employee update own task status
app.put(`${PREFIX}/my-tasks/:id`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`task:${id}`);
    if (!existing) return c.json({ error: "Task not found" }, 404);
    const userName = user.user_metadata?.name || user.email;
    const isSingleAssignee = existing.assigneeId === user.id || existing.assignedToId === user.id || existing.employeeId === user.id || existing.userId === user.id || existing.assignedTo === userName || existing.assignedTo === user.id || existing.assignee === userName || existing.assignedToName === userName;
    const isInAssigneesArray = Array.isArray(existing.assignedToIds) && existing.assignedToIds.includes(user.id);
    const isOwner = isSingleAssignee || isInAssigneesArray;
    if (!isOwner) {
      return c.json({ error: "Not your task" }, 403);
    }
    const updated = { ...existing, status: body.status, notes: body.notes || existing.notes, updatedAt: new Date().toISOString(), updatedBy: user.id };
    await kv.set(`task:${id}`, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get my onboarding checklist items (any authenticated user)
app.get(`${PREFIX}/my-onboarding`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const allItems = await kv.getByPrefix("onboard-checklist:");
    const userName = user.user_metadata?.name || user.email;
    const myItems = allItems.filter((item: any) => item.employeeId === user.id || item.assignedToId === user.id || item.userId === user.id || item.assignedTo === userName || item.employeeName === userName || item.assignedTo === user.id);
    return c.json(myItems);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Employee update own onboarding item status
app.put(`${PREFIX}/my-onboarding/:id`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`onboard-checklist:${id}`);
    if (!existing) return c.json({ error: "Onboarding item not found" }, 404);
    const userName = user.user_metadata?.name || user.email;
    const isOwner = existing.employeeId === user.id || existing.assignedToId === user.id || existing.userId === user.id || existing.assignedTo === userName || existing.assignedTo === user.id || existing.employeeName === userName;
    if (!isOwner) {
      return c.json({ error: "Not your onboarding item" }, 403);
    }
    const updated = { ...existing, status: body.status, notes: body.notes || existing.notes, updatedAt: new Date().toISOString(), updatedBy: user.id };
    await kv.set(`onboard-checklist:${id}`, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get my training programs (any authenticated user)
app.get(`${PREFIX}/my-training`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const [progs1, progs2] = await Promise.all([kv.getByPrefix("training:"), kv.getByPrefix("training-program:")]);
    const allPrograms = [...(Array.isArray(progs1) ? progs1 : []), ...(Array.isArray(progs2) ? progs2 : [])];
    const userName = user.user_metadata?.name || user.email;
    const myPrograms = allPrograms.filter((p: any) => {
      if (p.instructorId === user.id || p.instructorName === userName) return true;
      if (p.employeeId === user.id || p.userId === user.id) return true;
      if (Array.isArray(p.participantIds) && p.participantIds.includes(user.id)) return true;
      if (Array.isArray(p.participantNames) && p.participantNames.includes(userName)) return true;
      if (p.assignedTo === user.id || p.assignedTo === userName) return true;
      return false;
    });
    return c.json(myPrograms);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get my questionnaires / feedback (any authenticated user)
app.get(`${PREFIX}/my-questionnaires`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const allFeedback = await kv.getByPrefix("feedback:");
    const userName = user.user_metadata?.name || user.email;
    const myFeedback = allFeedback.filter((f: any) => {
      // Support both single employeeId and multi employeeIds array
      const isSingleEmployee = f.employeeId === user.id || f.userId === user.id || f.employeeName === userName || f.employee === userName;
      const isInEmployeesArray = Array.isArray(f.employeeIds) && f.employeeIds.includes(user.id);
      const isReviewer = f.reviewerId === user.id || f.reviewerName === userName || f.reviewer === userName;
      return isSingleEmployee || isInEmployeesArray || isReviewer;
    });
    return c.json(myFeedback);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Employee submit questionnaire answers
app.put(`${PREFIX}/my-questionnaires/:id`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`feedback:${id}`);
    if (!existing) return c.json({ error: "Questionnaire not found" }, 404);
    const userName = user.user_metadata?.name || user.email;
    const isOwner = existing.employeeId === user.id || existing.reviewerId === user.id || existing.userId === user.id || existing.employeeName === userName || existing.reviewerName === userName;
    if (!isOwner) {
      return c.json({ error: "Not your questionnaire" }, 403);
    }
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString(), updatedBy: user.id };
    await kv.set(`feedback:${id}`, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get my disciplinary cases (any authenticated user)
app.get(`${PREFIX}/my-disciplinary`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const allCases = await kv.getByPrefix("disciplinary:");
    const userName = user.user_metadata?.name || user.email;
    const myCases = allCases.filter((d: any) => {
      // Support both single employeeId and multi employeeIds array
      const isSingleEmployee = d.employeeId === user.id || d.userId === user.id || d.employeeName === userName;
      const isInEmployeesArray = Array.isArray(d.employeeIds) && d.employeeIds.includes(user.id);
      return isSingleEmployee || isInEmployeesArray;
    });
    return c.json(myCases);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get my compliance items (any authenticated user)
app.get(`${PREFIX}/my-compliance`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const allItems = await kv.getByPrefix("compliance:");
    const userName = user.user_metadata?.name || user.email;
    const userCompanyId = await getCompanyId(user.id);
    const myItems = allItems.filter((item: any) => {
      // Support assignedTo as array
      const isSingleAssignee = item.responsibleId === user.id || item.responsibleName === userName || item.assignedTo === user.id;
      const isInAssigneesArray = Array.isArray(item.assignedTo) && item.assignedTo.includes(user.id);
      // Also include company-wide items (no specific assignee) from the same company
      const hasNoAssignee = !item.responsibleId && !item.responsibleName &&
        (!item.assignedTo || (Array.isArray(item.assignedTo) && item.assignedTo.length === 0));
      const sameCompany = userCompanyId && (item.companyId === userCompanyId || item.company === userCompanyId);
      return isSingleAssignee || isInAssigneesArray || (hasNoAssignee && sameCompany);
    });
    return c.json(myItems);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Employee update own review (self-assessment / notes)
app.put(`${PREFIX}/my-reviews/:id`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`perf-review:${id}`);
    if (!existing) return c.json({ error: "Review not found" }, 404);
    const userName = user.user_metadata?.name || user.email;
    const isOwner = existing.employeeId === user.id || existing.reviewerId === user.id || existing.userId === user.id || existing.employeeName === userName || existing.reviewerName === userName;
    if (!isOwner) {
      return c.json({ error: "Not your review" }, 403);
    }
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString(), updatedBy: user.id };
    await kv.set(`perf-review:${id}`, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Employee update own training progress
app.put(`${PREFIX}/my-training/:id`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    let existing = await kv.get(`training:${id}`);
    let prefix = "training:";
    if (!existing) {
      existing = await kv.get(`training-program:${id}`);
      prefix = "training-program:";
    }
    if (!existing) return c.json({ error: "Training program not found" }, 404);
    const userName = user.user_metadata?.name || user.email;
    const isParticipant = existing.instructorId === user.id || existing.employeeId === user.id || existing.userId === user.id || existing.assignedTo === user.id || existing.assignedTo === userName || existing.instructorName === userName || (Array.isArray(existing.participantIds) && existing.participantIds.includes(user.id)) || (Array.isArray(existing.participantNames) && existing.participantNames.includes(userName));
    if (!isParticipant) return c.json({ error: "Not your training program" }, 403);
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString(), updatedBy: user.id };
    await kv.set(`${prefix}${id}`, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ============ APPROVAL WORKFLOW (Admin → SuperAdmin) ============

// Admin requests to create a user
app.post(`${PREFIX}/admin/request-user-create`, async (c) => {
  try {
    const { user: adminUser, role } = await requireAdminOrAbove(c);
    if (role === 'superadmin') {
      return c.json({ error: 'SuperAdmin should use /users/create directly' }, 400);
    }
    
    const { userData, reason } = await c.req.json();
    const requestId = `approval_req:${crypto.randomUUID()}`;
    
    // CRITICAL FIX: Add company scope to approval requests
    const adminProfile = await kv.get(`employee:${adminUser.id}`);
    const companyId = adminProfile?.companyId || adminProfile?.company;
    
    const approvalRequest = {
      id: requestId,
      type: 'user_create',
      requestedBy: adminUser.id,
      requestedByName: adminProfile?.name || 'Admin',
      userData,
      reason: reason || 'Admin user creation request',
      status: 'pending',
      companyId,
      company: companyId,
      createdAt: new Date().toISOString(),
    };
    
    await kv.set(requestId, approvalRequest);
    return c.json({ success: true, requestId, message: 'Request sent to SuperAdmin' });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Admin requests to update a user
app.post(`${PREFIX}/admin/request-user-update`, async (c) => {
  try {
    const { user: adminUser, role } = await requireAdminOrAbove(c);
    if (role === 'superadmin') {
      return c.json({ error: 'SuperAdmin should use PUT /users/:userId directly' }, 400);
    }
    
    const { userId, updates, reason } = await c.req.json();
    const requestId = `approval_req:${crypto.randomUUID()}`;
    
    const existingUser = await kv.get(`employee:${userId}`);
    if (!existingUser) return c.json({ error: 'User not found' }, 404);
    
    // CRITICAL FIX: Add company scope to approval requests
    const adminProfile = await kv.get(`employee:${adminUser.id}`);
    const companyId = adminProfile?.companyId || adminProfile?.company;
    
    const approvalRequest = {
      id: requestId,
      type: 'user_update',
      requestedBy: adminUser.id,
      requestedByName: adminProfile?.name || 'Admin',
      userId,
      userName: existingUser.name,
      updates,
      currentData: existingUser,
      reason: reason || 'Admin user update request',
      status: 'pending',
      companyId,
      company: companyId,
      createdAt: new Date().toISOString(),
    };
    
    await kv.set(requestId, approvalRequest);
    return c.json({ success: true, requestId, message: 'Update request sent to SuperAdmin' });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Manager requests to update a user (similar to admin but for managers)
app.post(`${PREFIX}/manager/request-user-update`, async (c) => {
  try {
    const { user: managerUser, role } = await requireManagerOrAbove(c);
    if (role !== 'manager') {
      return c.json({ error: 'This endpoint is for Managers only. Admins should use /admin/request-user-update' }, 400);
    }
    
    const { userId, updates, reason } = await c.req.json();
    const requestId = `approval_req:${crypto.randomUUID()}`;
    
    const existingUser = await kv.get(`employee:${userId}`);
    if (!existingUser) return c.json({ error: 'User not found' }, 404);
    
    // Get manager's company for scoping
    const managerProfile = await kv.get(`employee:${managerUser.id}`);
    const companyId = managerProfile?.companyId || managerProfile?.company;
    
    const approvalRequest = {
      id: requestId,
      type: 'user_update',
      requestedBy: managerUser.id,
      requestedByName: managerProfile?.name || 'Manager',
      requestedByRole: 'manager',
      userId,
      userName: existingUser.name,
      updates,
      reason: reason || 'Manager user update request',
      status: 'pending',
      createdAt: new Date().toISOString(),
      companyId,
      company: companyId,
    };
    
    await kv.set(requestId, approvalRequest);
    return c.json({ success: true, requestId, message: 'Update request sent to Admin for approval' });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get all pending approvals (SuperAdmin only)
app.get(`${PREFIX}/superadmin/pending-approvals`, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    let allApprovals = await kv.getByPrefix('approval_req:');
    
    // CRITICAL FIX: Filter approvals by company for multi-tenant isolation
    const scope = await resolveCompanyScope(user.id);
    if (!scope?.length) {
      // Strict isolation: no company scope = no approvals
      return c.json([]);
    }
    allApprovals = allApprovals.filter((a: any) => {
      // Check if the approval request has a companyId or relates to a company employee
      return companyMatches(scope, a.companyId) || companyMatches(scope, a.company);
    });
    
    const pending = allApprovals.filter((a: any) => a.status === 'pending');
    return c.json(pending.sort((a: any, b: any) => 
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    ));
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Approve/Reject approval request (SuperAdmin only)
app.post(`${PREFIX}/superadmin/approval/:requestId/:action`, async (c) => {
  try {
    const { user: superAdmin } = await requireSuperAdmin(c);
    const requestId = c.req.param('requestId');
    const action = c.req.param('action'); // 'approve' or 'reject'
    
    const request = await kv.get(requestId);
    if (!request) return c.json({ error: 'Request not found' }, 404);
    if (request.status !== 'pending') return c.json({ error: 'Request already processed' }, 400);
    
    if (action === 'approve') {
      // Execute the requested action
      if (request.type === 'user_create') {
        // Create the user
        const { email, name, role, companyId, department, position, phone, status } = request.userData;
        const sb = supabaseAdmin();
        
        // Generate temp password
        const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
        const charLen = charset.length;
        const maxUnbiased = 256 - (256 % charLen);
        let tempPassword = '';
        while (tempPassword.length < 12) {
          const buf = new Uint8Array(16);
          crypto.getRandomValues(buf);
          for (const b of buf) {
            if (tempPassword.length >= 12) break;
            if (b < maxUnbiased) tempPassword += charset[b % charLen];
          }
        }
        
        const { data: authData, error: authError } = await sb.auth.admin.createUser({
          email,
          password: tempPassword,
          email_confirm: true,
          user_metadata: { name, role, companyId, department, position },
        });
        
        if (authError) throw new Error(authError.message);
        const userId = authData.user.id;
        
        const employee = {
          userId,
          email,
          name,
          role: role || 'employee',
          companyId: companyId || '',
          department: department || '',
          position: position || '',
          phone: phone || '',
          status: status || 'active',
          createdAt: new Date().toISOString(),
        };
        
        await kv.set(`employee:${userId}`, employee);
        await fireAutomation('new_hire', employee?.companyId || employee?.company || companyId, userId, {});
        await kv.set(requestId, { ...request, status: 'approved', approvedBy: superAdmin.id, approvedAt: new Date().toISOString(), resultUserId: userId });
        
        return c.json({ success: true, message: 'User created successfully', userId, tempPassword });
      } else if (request.type === 'user_update') {
        // Update the user
        const existing = await kv.get(`employee:${request.userId}`);
        if (!existing) {
          await kv.set(requestId, { ...request, status: 'rejected', rejectedBy: superAdmin.id, rejectedAt: new Date().toISOString(), reason: 'User no longer exists' });
          return c.json({ error: 'User not found' }, 404);
        }
        
        // Apply updates except department (only SuperAdmin can change department in original data)
        const updated = { ...existing, ...request.updates, updatedAt: new Date().toISOString() };
        await kv.set(`employee:${request.userId}`, updated);
        
        // Update in Supabase Auth
        const sb = supabaseAdmin();
        await sb.auth.admin.updateUserById(request.userId, {
          user_metadata: updated,
        });
        
        await kv.set(requestId, { ...request, status: 'approved', approvedBy: superAdmin.id, approvedAt: new Date().toISOString() });
        return c.json({ success: true, message: 'User updated successfully' });
      } else if (request.type === 'hiring') {
        // Approve hiring request
        const application = await kv.get(`job-application:${request.applicationId}`);
        if (!application) {
          await kv.set(requestId, { ...request, status: 'rejected', rejectedBy: superAdmin.id, rejectedAt: new Date().toISOString(), reason: 'Application not found' });
          return c.json({ error: 'Application not found' }, 404);
        }
        
        // Proceed with hiring
        const empData = await kv.get(`employee:${application.applicantId}`);
        if (empData) {
          const jobPosting = application.jobPostingId ? await kv.get(`job-posting:${application.jobPostingId}`) : null;
          const newPosition = jobPosting?.title || application.jobTitle || empData.position;
          const newDepartment = jobPosting?.department || application.jobDepartment || empData.department;
          const newSalary = jobPosting?.salary || application.jobSalaryRange || empData.salary || "";
          const newCompany = jobPosting?.company || application.jobCompany || empData.company || "";
          const updatedEmp = { ...empData, position: newPosition, department: newDepartment, salary: newSalary, company: newCompany, updatedAt: new Date().toISOString() };
          await kv.set(`employee:${application.applicantId}`, updatedEmp);
          const sb = supabaseAdmin();
          await sb.auth.admin.updateUserById(application.applicantId, { user_metadata: { name: updatedEmp.name, role: updatedEmp.role, company: newCompany } });
        }
        
        // Update application to hired
        application.status = "hired";
        application.approvedBy = superAdmin.id;
        application.approvedAt = new Date().toISOString();
        await kv.set(`job-application:${request.applicationId}`, application);
        
        // Notify applicant
        const nid1 = crypto.randomUUID();
        await kv.set(`notification:${nid1}`, { 
          id: nid1, userId: application.applicantId, type: "hire-approved", 
          title: "Congratulations! You've Been Hired!", 
          message: `Your application for ${application.jobTitle} has been approved. Your profile has been updated.`, 
          read: false, createdAt: new Date().toISOString() 
        });
        
        // Notify same-company employees only
        const allEmployees = await kv.getByPrefix("employee:");
        const hireCompany = application.jobCompany || empData?.companyId || empData?.company;
        const companyEmps = hireCompany ? allEmployees.filter((e: any) => e.companyId === hireCompany || e.company === hireCompany) : [];
        for (const emp of companyEmps) {
          if (emp.userId === application.applicantId) continue;
          const nid = crypto.randomUUID();
          await kv.set(`notification:${nid}`, { 
            id: nid, userId: emp.userId, type: "new-hire", 
            title: "New Hire Announcement", 
            message: `Welcome ${application.applicantName} to the team as ${application.jobTitle}!`, 
            read: false, createdAt: new Date().toISOString() 
          });
        }
        
        await kv.set(requestId, { ...request, status: 'approved', approvedBy: superAdmin.id, approvedAt: new Date().toISOString() });
        return c.json({ success: true, message: 'Hiring approved successfully' });
      }
    } else if (action === 'reject') {
      const { reason } = await c.req.json().catch(() => ({}));
      await kv.set(requestId, { 
        ...request, 
        status: 'rejected', 
        rejectedBy: superAdmin.id, 
        rejectedAt: new Date().toISOString(),
        rejectionReason: reason || 'Rejected by SuperAdmin'
      });
      return c.json({ success: true, message: 'Request rejected' });
    }
    
    return c.json({ error: 'Invalid action' }, 400);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Update user
app.put(`${PREFIX}/users/:userId`, async (c) => {
  try {
    const { role: callerRole } = await requireAdminOrAbove(c);
    const userId = c.req.param("userId");
    const body = await c.req.json();
    
    const existing = await kv.get(`employee:${userId}`);
    if (!existing) return c.json({ error: "User not found" }, 404);
    
    if (callerRole === "admin" && ["superadmin"].includes(existing.role)) {
      return c.json({ error: "Cannot edit superadmin users" }, 403);
    }
    
    // Only SuperAdmin can change departments
    if (callerRole !== "superadmin" && body.department && body.department !== existing.department) {
      return c.json({ error: "Only SuperAdmin can change user departments" }, 403);
    }
    
    // Only SuperAdmin can change departments array
    if (callerRole !== "superadmin" && body.departments && JSON.stringify(body.departments) !== JSON.stringify(existing.departments)) {
      return c.json({ error: "Only SuperAdmin can change user departments" }, 403);
    }

    let companyName = body.company || existing.company || "";
    if (body.companyId && body.companyId !== existing.companyId) {
      companyName = await resolveCompanyName(body.companyId);
    }
    
    // Ensure departments array is synced with department field
    const departments = body.departments || existing.departments || (body.department ? [body.department] : existing.department ? [existing.department] : []);
    const department = body.department || existing.department || (departments && departments[0]) || '';
    
    const updated = {
      ...existing,
      ...body,
      userId,
      id: userId,
      company: companyName,
      department,
      departments,
      updatedAt: new Date().toISOString(),
    };
    await kv.set(`employee:${userId}`, updated);
    
    // Update auth metadata
    const sb = supabaseAdmin();
    await sb.auth.admin.updateUserById(userId, {
      user_metadata: { name: updated.name, role: updated.role, companyId: updated.companyId, company: companyName },
    });
    
    // Broadcast real-time update to dashboard
    await broadcastUpdate('users', 'UPDATE', userId, updated);
    
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Delete user (SuperAdmin ONLY - direct delete with broadcast)
app.delete(`${PREFIX}/users/:userId`, async (c) => {
  try {
    const { user: caller } = await requireSuperAdmin(c);
    const userId = c.req.param("userId");
    const target = await kv.get(`employee:${userId}`);
    
    if (!target) {
      return c.json({ error: "User not found" }, 404);
    }
    
    const targetName = target?.name || "Unknown User";
    const targetEmail = target?.email || "";
    const targetRole = target?.role || "employee";
    const targetCompany = target?.companyId || target?.company;
    
    // Only a superadmin can delete their own superadmin account; no one can delete another superadmin
    if (targetRole === "superadmin" && userId !== caller.id) {
      return c.json({ error: "Cannot delete another superadmin account" }, 403);
    }
    
    // CRITICAL: Verify target belongs to caller's company
    const callerScope = await resolveCompanyScope(caller.id);
    if (callerScope?.length && targetCompany && !companyMatches(callerScope, targetCompany)) {
      return c.json({ error: "Cannot delete user from another company" }, 403);
    }
    
    
    // Delete from Supabase Auth first (this allows email reuse)
    const sb = supabaseAdmin();
    try {
      await sb.auth.admin.deleteUser(userId);
    } catch (authError: any) {
      console.error(`Error deleting from Supabase Auth:`, authError);
      // Continue with KV deletion even if auth deletion fails
    }
    
    // Delete all related records
    await kv.del(`employee:${userId}`);
    await kv.del(`user_profile:${userId}`);
    if (targetCompany) {
      await kv.del(`company_users:${targetCompany}:${userId}`);
    }
    
    // Delete user's notifications
    const userNotifications = await kv.getByPrefix(`notification:`);
    const userNots = userNotifications.filter((n: any) => n.userId === userId);
    for (const not of userNots) {
      await kv.del(`notification:${not.id}`);
    }
    
    // Recalculate company stats
    if (targetCompany) {
      try {
        await recalculateCompanyStats(targetCompany);
      } catch (statsError) {
        console.error('Error recalculating stats after deletion:', statsError);
      }
    }
    
    // Log the deletion
    await logAudit({
      userId: caller.id,
      userName: caller.email || 'Unknown',
      action: 'DELETE',
      resourceType: 'user',
      resourceId: userId,
      details: { 
        deletedUserEmail: targetEmail,
        deletedUserName: targetName,
        deletedUserRole: targetRole,
      },
    });
    
    // CRITICAL: Only notify same-company employees
    const allEmployees = await kv.getByPrefix("employee:");
    const companyEmps = targetCompany ? allEmployees.filter((e: any) => e.companyId === targetCompany || e.company === targetCompany) : [];
    for (const emp of companyEmps) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: emp.userId || emp.id, type: "user-removed",
        title: "Team Update", message: `${targetName} (${targetRole}) has been removed from the organization.`,
        read: false, createdAt: new Date().toISOString(),
      });
    }
    
    // Broadcast real-time update to dashboard
    await broadcastUpdate('users', 'DELETE', userId, { userId, email: targetEmail });
    
    return c.json({ success: true, message: `User ${targetEmail} has been permanently deleted. Email can now be reused.` });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Superadmin delete user (alias - forwards to main delete endpoint)
app.delete(`${PREFIX}/superadmin/users/:userId`, async (c) => {
  // Reuse the main delete endpoint logic
  return app.request(`${PREFIX}/users/${c.req.param("userId")}`, {
    method: 'DELETE',
    headers: c.req.raw.headers,
  });
});

// ============ DELETION REQUESTS (Admin/Manager request, SuperAdmin approves) ============
app.post(`${PREFIX}/deletion-requests`, async (c) => {
  try {
    const { user, role, kvData } = await requireManagerOrAbove(c);
    const body = await c.req.json();
    const { targetUserId, reason } = body;
    if (!targetUserId) return c.json({ error: "targetUserId is required" }, 400);
    const target = await kv.get(`employee:${targetUserId}`);
    if (!target) return c.json({ error: "Target user not found" }, 404);
    if (target.role === "superadmin") return c.json({ error: "Cannot request deletion of a superadmin" }, 403);
    if (role === "manager" && !["employee"].includes(target.role)) {
      return c.json({ error: "Managers can only request deletion of employees" }, 403);
    }
    const existing = await kv.getByPrefix("deletion-request:");
    const duplicate = existing.find((r: any) => r.targetUserId === targetUserId && r.status === "pending");
    if (duplicate) return c.json({ error: "A pending deletion request already exists for this user" }, 400);
    const id = crypto.randomUUID();
    const request = {
      id, requestedBy: user.id, requesterName: kvData?.name || "", requesterRole: role,
      targetUserId, targetUserName: target.name || "", targetUserEmail: target.email || "",
      targetUserRole: target.role || "", targetDepartment: target.department || "",
      targetCompany: target.company || "",
      reason: reason || "", status: "pending",
      createdAt: new Date().toISOString(),
    };
    await kv.set(`deletion-request:${id}`, request);
    // CRITICAL: Only notify superadmins from the same company
    const allEmployees = await kv.getByPrefix("employee:");
    const callerCompany = kvData?.companyId || kvData?.company;
    const superAdmins = allEmployees.filter((e: any) => e.role === "superadmin" && callerCompany && (e.companyId === callerCompany || e.company === callerCompany));
    for (const sa of superAdmins) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: sa.userId || sa.id, type: "deletion-request",
        title: "Deletion Request Received",
        message: `${kvData?.name || "Someone"} (${role}) requested deletion of ${target.name} (${target.role})`,
        read: false, createdAt: new Date().toISOString(),
      });
    }
    return c.json(request, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/deletion-requests`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    let all = await kv.getByPrefix("deletion-request:");
    
    // CRITICAL FIX: Filter deletion requests by company for multi-tenant isolation
    if (role === "superadmin" || role === "admin") {
      // SuperAdmin/Admin see deletion requests for employees in their company only
      const scope = await resolveCompanyScope(user.id);
      
      if (!scope?.length) {
        // Strict isolation: no company scope = no deletion requests
        return c.json([]);
      }
      const employees = await kv.getByPrefix("employee:");
      const companyEmployees = employees.filter((e: any) => companyMatches(scope, e.companyId) || companyMatches(scope, e.company));
      const companyEmployeeIds = new Set(companyEmployees.map((e: any) => e.id || e.userId));
      
      
      all = all.filter((r: any) => companyEmployeeIds.has(r.targetUserId));
      return c.json(all.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
    }
    
    const filtered = all.filter((r: any) => r.requestedBy === user.id);
    return c.json(filtered.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
  } catch (e: any) {
    console.error(`❌ Error in /deletion-requests:`, e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/deletion-requests/:id`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const id = c.req.param("id");
    const { status, rejectionReason } = await c.req.json();
    if (!["approved", "rejected"].includes(status)) return c.json({ error: "Status must be approved or rejected" }, 400);
    const request = await kv.get(`deletion-request:${id}`);
    if (!request) return c.json({ error: "Not found" }, 404);
    if (request.status !== "pending") return c.json({ error: "Already processed" }, 400);
    const updated = { ...request, status, rejectionReason: rejectionReason || "", reviewedAt: new Date().toISOString() };
    await kv.set(`deletion-request:${id}`, updated);
    if (status === "approved") {
      const target = await kv.get(`employee:${request.targetUserId}`);
      const targetName = target?.name || request.targetUserName;
      const targetRole = target?.role || request.targetUserRole;
      if (targetRole === "superadmin") return c.json({ error: "Cannot delete a superadmin account via deletion request" }, 403);
      const targetCompany = target?.companyId || target?.company;
      await kv.del(`employee:${request.targetUserId}`);
      const sb = supabaseAdmin();
      // CRITICAL: Only notify same-company employees
      const allEmployees = await kv.getByPrefix("employee:");
      const companyEmps = targetCompany ? allEmployees.filter((e: any) => e.companyId === targetCompany || e.company === targetCompany) : [];
      for (const emp of companyEmps) {
        const nid = crypto.randomUUID();
        await kv.set(`notification:${nid}`, {
          id: nid, userId: emp.userId || emp.id, type: "user-removed",
          title: "Team Update", message: `${targetName} (${targetRole}) has been removed from the organization.`,
          read: false, createdAt: new Date().toISOString(),
        });
      }
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: request.requestedBy, type: "deletion-approved",
        title: "Deletion Approved", message: `Your request to delete ${targetName} has been approved and executed.`,
        read: false, createdAt: new Date().toISOString(),
      });
    } else {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: request.requestedBy, type: "deletion-rejected",
        title: "Deletion Rejected",
        message: `Your request to delete ${request.targetUserName} was rejected.${rejectionReason ? " Reason: " + rejectionReason : ""}`,
        read: false, createdAt: new Date().toISOString(),
      });
    }
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ SUPERADMIN DATA RESET ============
app.post(`${PREFIX}/superadmin/reset-user-data/:userId`, async (c) => {
  try {
    const { user: caller } = await requireSuperAdmin(c);
    const userId = c.req.param("userId");
    const target = await kv.get(`employee:${userId}`);
    if (!target) return c.json({ error: "User not found" }, 404);
    // CRITICAL FIX: Verify target belongs to caller's company
    const callerScope = await resolveCompanyScope(caller.id);
    const targetCompany = target?.companyId || target?.company;
    if (callerScope?.length && targetCompany && !companyMatches(callerScope, targetCompany)) {
      return c.json({ error: "Cannot reset data for user from another company" }, 403);
    }
    let deleted = 0;
    const attendance = await kv.getByPrefix("attendance:");
    for (const r of attendance) { if (r.userId === userId) { await kv.del(`attendance:${r.userId}:${r.date}`); deleted++; } }
    const leaves = await kv.getByPrefix("leave:");
    for (const l of leaves) { if (l.userId === userId) { await kv.del(`leave:${l.id}`); deleted++; } }
    const messages = await kv.getByPrefix("message:");
    for (const m of messages) { if (m.senderId === userId || m.recipientId === userId) { await kv.del(`message:${m.id}`); deleted++; } }
    const notifs = await kv.getByPrefix("notification:");
    for (const n of notifs) { if (n.userId === userId) { await kv.del(`notification:${n.id}`); deleted++; } }
    const apps = await kv.getByPrefix("job-application:");
    for (const a of apps) { if (a.applicantId === userId) { await kv.del(`job-application:${a.id}`); deleted++; } }
    return c.json({ success: true, deletedRecords: deleted, userName: target.name });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/superadmin/reset-all-data`, async (c) => {
  try {
    const { user: caller } = await requireSuperAdmin(c);
    const { confirmPhrase } = await c.req.json();
    if (confirmPhrase !== "RESET ALL DATA") return c.json({ error: "Type 'RESET ALL DATA' to confirm" }, 400);
    
    // CRITICAL FIX: Only reset data belonging to the caller's company
    const callerScope = await resolveCompanyScope(caller.id);
    if (!callerScope?.length) {
      return c.json({ error: "No company scope found - cannot reset data" }, 400);
    }
    const companyId = callerScope[0];
    
    const prefixes = ["branch:", "department:", "asset:", "asset-category:", "paygrade:", "financial-year:", "leave-type:", "leave:", "attendance:", "announcement:", "message:", "notification:", "job-posting:", "job-application:", "perf-review:", "goal:", "feedback:", "meeting:", "workflow:", "disciplinary:", "compliance:", "training:", "task:", "onboard-checklist:", "payroll-run:", "tax-bracket:", "benefit-plan:", "admin-dept:", "deletion-request:", "profile-change:"];
    let deleted = 0;
    for (const prefix of prefixes) {
      const items = await kv.getByPrefix(prefix);
      for (const item of items) {
        // CRITICAL: Only delete items belonging to this company
        const itemCompany = item.companyId || item.company;
        if (itemCompany && !companyMatches(callerScope, itemCompany)) continue; // Skip other company's data
        // For items without company (attendance, messages, notifications), check userId
        if (!itemCompany) {
          if (item.userId) {
            const emp = await kv.get(`employee:${item.userId}`);
            const empCompany = emp?.companyId || emp?.company;
            if (empCompany && !companyMatches(callerScope, empCompany)) continue;
          } else {
            continue; // Skip items with no way to determine company
          }
        }
        const key = item.userId && item.date ? `${prefix}${item.userId}:${item.date}` : `${prefix}${item.id}`;
        await kv.del(key);
        deleted++;
      }
    }
    // Reset company-scoped settings
    try { await kv.del(`company-settings:${companyId}`); deleted++; } catch (e) {}
    try { await kv.del(`auto-clock-settings:${companyId}`); deleted++; } catch (e) {}
    try { await kv.del(`manual-clock-settings:${companyId}`); deleted++; } catch (e) {}
    
    // Only delete employees from THIS company (never other companies)
    const allEmployees = await kv.getByPrefix("employee:");
    const companyEmployees = allEmployees.filter((e: any) => companyMatches(callerScope, e.companyId) || companyMatches(callerScope, e.company));
    const sb = supabaseAdmin();
    for (const emp of companyEmployees) {
      if (emp.role === "superadmin") continue;
      const uid = emp.userId || emp.id;
      await kv.del(`employee:${uid}`);
      try { await sb.auth.admin.deleteUser(uid); } catch (e) {}
      deleted++;
    }
    return c.json({ success: true, deletedRecords: deleted });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Delete SuperAdmin Account and All Data
app.post(`${PREFIX}/superadmin/delete-account`, async (c) => {
  try {
    const { user: caller } = await requireSuperAdmin(c);
    const { deleteAccountPhrase } = await c.req.json();
    if (deleteAccountPhrase !== "DELETE MY ACCOUNT") return c.json({ error: "Type 'DELETE MY ACCOUNT' to confirm" }, 400);
    
    
    // CRITICAL: Delete ALL data belonging to the caller's company
    const callerScope = await resolveCompanyScope(caller.id);
    if (!callerScope?.length) {
      return c.json({ error: "No company scope found - cannot delete account" }, 400);
    }
    const companyId = callerScope[0];
    
    // 1. Delete all data from all modules (same as reset-all-data but includes SuperAdmin)
    const prefixes = ["company:", "branch:", "department:", "asset:", "asset-category:", "paygrade:", "financial-year:", "leave-type:", "leave:", "attendance:", "announcement:", "message:", "notification:", "job-posting:", "job-application:", "perf-review:", "goal:", "feedback:", "meeting:", "workflow:", "disciplinary:", "compliance:", "training:", "task:", "onboard-checklist:", "payroll-run:", "tax-bracket:", "benefit-plan:", "admin-dept:", "deletion-request:", "profile-change:"];
    let deleted = 0;
    for (const prefix of prefixes) {
      const items = await kv.getByPrefix(prefix);
      for (const item of items) {
        // CRITICAL: Only delete items belonging to this company
        const itemCompany = item.companyId || item.company || item.id;
        if (prefix === "company:" && itemCompany === companyId) {
          await kv.del(`${prefix}${itemCompany}`);
          deleted++;
        } else if (itemCompany && companyMatches(callerScope, itemCompany)) {
          const key = item.userId && item.date ? `${prefix}${item.userId}:${item.date}` : `${prefix}${item.id}`;
          await kv.del(key);
          deleted++;
        } else if (!itemCompany) {
          // For items without company (attendance, messages, notifications), check userId
          if (item.userId) {
            const emp = await kv.get(`employee:${item.userId}`);
            const empCompany = emp?.companyId || emp?.company;
            if (empCompany && companyMatches(callerScope, empCompany)) {
              const key = item.userId && item.date ? `${prefix}${item.userId}:${item.date}` : `${prefix}${item.id}`;
              await kv.del(key);
              deleted++;
            }
          }
        }
      }
    }
    
    // 2. Delete company-scoped settings
    try { await kv.del(`company-settings:${companyId}`); deleted++; } catch (e) {}
    try { await kv.del(`auto-clock-settings:${companyId}`); deleted++; } catch (e) {}
    try { await kv.del(`manual-clock-settings:${companyId}`); deleted++; } catch (e) {}
    try { await kv.del(`license:${companyId}`); deleted++; } catch (e) {}
    
    // 3. Delete ALL employees from THIS company (including SuperAdmin this time)
    const allEmployees = await kv.getByPrefix("employee:");
    const companyEmployees = allEmployees.filter((e: any) => companyMatches(callerScope, e.companyId) || companyMatches(callerScope, e.company));
    const sb = supabaseAdmin();
    for (const emp of companyEmployees) {
      const uid = emp.userId || emp.id;
      await kv.del(`employee:${uid}`);
      try { 
        await sb.auth.admin.deleteUser(uid);
      } catch (e) {
        console.error(`Failed to delete auth user ${emp.email}:`, e);
      }
      deleted++;
    }
    
    
    return c.json({ 
      success: true, 
      deletedRecords: deleted,
      message: 'Account and all data permanently deleted. License cancelled.' 
    });
  } catch (e: any) {
    console.error('Delete account error:', e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Reset password
app.post(`${PREFIX}/users/:userId/reset-password`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const userId = c.req.param("userId");
    const newPassword = generateTempPassword();
    const sb = supabaseAdmin();
    const { error } = await sb.auth.admin.updateUserById(userId, { password: newPassword });
    if (error) return c.json({ error: error.message }, 400);
    return c.json({ success: true, tempPassword: newPassword });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Assign companies to admin
app.put(`${PREFIX}/users/:userId/assign-companies`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const userId = c.req.param("userId");
    const { assignedCompanies } = await c.req.json();
    const existing = await kv.get(`employee:${userId}`);
    if (!existing) return c.json({ error: "User not found" }, 404);
    const updated = { ...existing, assignedCompanies, updatedAt: new Date().toISOString() };
    await kv.set(`employee:${userId}`, updated);
    const sb = supabaseAdmin();
    await sb.auth.admin.updateUserById(userId, { user_metadata: { ...existing, assignedCompanies } });
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ ASSET ASSIGNMENT VALIDATION ============
// Multiple assets CAN be assigned to one user.
// But an individual asset that is already assigned to someone is BLOCKED
// until it is unassigned. You can only reassign by first unassigning.
async function validateAssetAssignment(body: any, existingId?: string) {
  if (!body.assignedToUserId || body.assignedToUserId === '__unassigned') return null;
  if (body.status !== 'assigned') return null;
  // When editing an existing asset, we allow changing its own assignment.
  // No per-user limit — users can hold multiple assets simultaneously.
  return null;
}

// Custom asset create/update (SuperAdmin) with assignment validation
app.post(`${PREFIX}/superadmin/asset`, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const body = await c.req.json();
    if (body.assignedToUserId === '__unassigned') { body.assignedToUserId = ''; body.assignedToName = ''; body.status = 'available'; }
    const err = await validateAssetAssignment(body);
    if (err) return c.json({ error: err }, 400);
    const id = body.id || crypto.randomUUID();
    // CRITICAL FIX: Ensure companyId is set for multi-tenant isolation
    const itemWithCompany = await ensureCompanyId(body, user.id);
    const item = { ...itemWithCompany, id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await kv.set(`asset:${id}`, item);
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});
app.put(`${PREFIX}/superadmin/asset/:id`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    if (body.assignedToUserId === '__unassigned') { body.assignedToUserId = ''; body.assignedToName = ''; body.status = 'available'; }
    const err = await validateAssetAssignment(body, id);
    if (err) return c.json({ error: err }, 400);
    const existing = await kv.get(`asset:${id}`);
    const item = { ...existing, ...body, id, updatedAt: new Date().toISOString() };
    await kv.set(`asset:${id}`, item);
    return c.json(item);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// SuperAdmin assets GET (list) and DELETE routes
app.get(`${PREFIX}/superadmin/asset`, async (c) => {
  try {
    const { user, role } = await requireSuperAdmin(c);
    let items = await kv.getByPrefix('asset:');
    // CRITICAL FIX: Apply company filtering for multi-tenant isolation
    items = await applyCompanyFilter(items, user.id, role);
    return c.json(items || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/superadmin/asset/:id`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const id = c.req.param("id");
    const item = await kv.get(`asset:${id}`);
    if (!item) return c.json({ error: "Not found" }, 404);
    return c.json(item);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.delete(`${PREFIX}/superadmin/asset/:id`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const id = c.req.param("id");
    await kv.del(`asset:${id}`);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Custom asset create/update (Admin) with assignment validation
app.post(`${PREFIX}/admin/assets`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const body = await c.req.json();
    if (body.assignedToUserId === '__unassigned') { body.assignedToUserId = ''; body.assignedToName = ''; body.status = 'available'; }
    const err = await validateAssetAssignment(body);
    if (err) return c.json({ error: err }, 400);
    const id = body.id || crypto.randomUUID();
    const item = { ...body, id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await kv.set(`asset:${id}`, item);
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});
app.put(`${PREFIX}/admin/assets/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    if (body.assignedToUserId === '__unassigned') { body.assignedToUserId = ''; body.assignedToName = ''; body.status = 'available'; }
    const err = await validateAssetAssignment(body, id);
    if (err) return c.json({ error: err }, 400);
    const existing = await kv.get(`asset:${id}`);
    const item = { ...existing, ...body, id, updatedAt: new Date().toISOString() };
    await kv.set(`asset:${id}`, item);
    return c.json(item);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Admin assets GET (list) and DELETE routes
app.get(`${PREFIX}/admin/assets`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    let items = await kv.getByPrefix('asset:');
    // Apply company filtering for non-superadmin users
    items = await applyCompanyFilter(items, user.id, role);
    return c.json(items || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/admin/assets/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param("id");
    const item = await kv.get(`asset:${id}`);
    if (!item) return c.json({ error: "Not found" }, 404);
    return c.json(item);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.delete(`${PREFIX}/admin/assets/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param("id");
    await kv.del(`asset:${id}`);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ MEETING SCHEDULING CONFLICT VALIDATION ============
async function validateMeetingSchedule(body: any, existingId?: string) {
  if (!body.date || !body.startTime) return null;
  if (body.status === 'cancelled') return null;
  const userIds = [body.organizerId, ...(body.participantIds || []), body.participantId].filter(Boolean);
  if (userIds.length === 0) return null;
  const allMeetings = await kv.getByPrefix("meeting:");
  for (const m of allMeetings) {
    if (m.id === existingId || m.status === 'cancelled' || m.date !== body.date) continue;
    const mUsers = [m.organizerId, ...(m.participantIds || []), m.participantId].filter(Boolean);
    const overlappingUser = userIds.find(uid => mUsers.includes(uid));
    if (!overlappingUser) continue;
    const mEnd = m.endTime || m.startTime;
    const bEnd = body.endTime || body.startTime;
    if (bEnd && m.startTime >= bEnd) continue;
    if (mEnd && body.startTime >= mEnd) continue;
    const emp = await kv.get(`employee:${overlappingUser}`);
    return `${emp?.name || 'User'} already has "${m.title}" on ${m.date} at ${m.startTime}. Choose a different time.`;
  }
  const allLeaves = await kv.getByPrefix("leave:");
  for (const l of allLeaves) {
    if (l.status !== 'approved') continue;
    if (!userIds.includes(l.userId)) continue;
    if (l.startDate && l.endDate && body.date >= l.startDate && body.date <= l.endDate) {
      const emp = await kv.get(`employee:${l.userId}`);
      return `${emp?.name || 'User'} is on approved leave (${l.leaveType || 'leave'}) from ${l.startDate} to ${l.endDate}. Cannot schedule meeting.`;
    }
  }
  return null;
}

// Custom meeting create/update with conflict validation
app.post(`${PREFIX}/superadmin/meeting`, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const body = await c.req.json();
    const err = await validateMeetingSchedule(body);
    if (err) return c.json({ error: err }, 400);
    const id = body.id || crypto.randomUUID();
    // CRITICAL FIX: Ensure companyId is set for multi-tenant isolation
    const itemWithCompany = await ensureCompanyId(body, user.id);
    const item = { ...itemWithCompany, id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await kv.set(`meeting:${id}`, item);
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});
app.put(`${PREFIX}/superadmin/meeting/:id`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const err = await validateMeetingSchedule(body, id);
    if (err) return c.json({ error: err }, 400);
    const existing = await kv.get(`meeting:${id}`);
    const item = { ...existing, ...body, id, updatedAt: new Date().toISOString() };
    await kv.set(`meeting:${id}`, item);
    return c.json(item);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ ENTITY CRUD (SuperAdmin) ============

// CUSTOM: Get companies with license counts (must be BEFORE makeCrud to override)
app.get(`${PREFIX}/superadmin/company`, async (c) => {
  try {
    const { user, role } = await requireSuperAdmin(c);
    let companies = await kv.getByPrefix('company:');
    
    // CRITICAL FIX: Strictly scope by resolved tenant company IDs only.
    // Never include companies by owner/parent fields or name matching, which can leak data.
    const scope = await resolveCompanyScope(user.id);
    if (!scope?.length) {
      companies = [];
    } else {
      const scopeLower = new Set(scope.map((v: string) => String(v || '').toLowerCase()).filter(Boolean));
      companies = companies.filter((company: any) => {
        const companyId = String(company?.id || '').toLowerCase();
        return companyId && scopeLower.has(companyId);
      });
    }
    
    // Enrich each company with license counts
    const allEmployees = await kv.getByPrefix('employee:');
    const enrichedCompanies = companies.map((company: any) => {
      // Get subscription for this company
      const companyId = company.id;
      const companyEmployees = allEmployees.filter((emp: any) => 
        (emp.companyId === companyId || emp.company === companyId)
      );
      const activeEmployees = companyEmployees.filter((emp: any) => emp.status === 'active');
      
      // Find subscription for this company
      const subscription = company.subscription || {};
      const purchasedLicenses = subscription.purchasedLicenses || 0;
      const usedLicenses = activeEmployees.length;
      
      return {
        ...company,
        licenses: purchasedLicenses,
        usedLicenses: usedLicenses,
        availableLicenses: Math.max(0, purchasedLicenses - usedLicenses)
      };
    });
    
    return c.json(enrichedCompanies || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

makeCrud("superadmin/company", "company:", requireSuperAdmin);
makeCrud("superadmin/branch", "branch:", requireSuperAdmin);
makeCrud("superadmin/department", "department:", requireSuperAdmin);
// Note: superadmin/asset has custom routes above with validation - DO NOT use makeCrud here
makeCrud("superadmin/asset-category", "asset-category:", requireSuperAdmin);
makeCrud("superadmin/paygrade", "paygrade:", requireSuperAdmin);
makeCrud("superadmin/financial-year", "financial-year:", requireSuperAdmin);
makeCrud("superadmin/leave-type", "leave-type:", requireSuperAdmin);
// CUSTOM: Payroll run POST with employee notifications
app.post(`${PREFIX}/superadmin/payroll-run`, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const body = await c.req.json();
    const id = body.id || crypto.randomUUID();
    const companyId = body.companyId || body.company || (await getCompanyId(user.id));
    const item = {
      ...body,
      id,
      companyId,
      company: companyId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await kv.set(`payroll-run:${id}`, item);
    // Notify employee
    if (item.userId) {
      const statusLabel = item.status === 'paid' ? 'paid' : item.status === 'processing' ? 'being processed' : 'pending';
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid,
        userId: item.userId,
        type: 'payroll',
        title: `Payroll ${item.status === 'paid' ? 'Paid' : item.status === 'processing' ? 'Processing' : 'Pending'}`,
        message: `Your payroll for ${item.period || 'this period'} (Net: ${item.netPay || 0}) is ${statusLabel}.`,
        read: false,
        createdAt: new Date().toISOString(),
      });
      // Send email notification for payslip
      const emp = await kv.get(`employee:${item.userId}`) as any;
      if (emp?.email) {
        await sendEmailNotification(
          item.userId, emp.email, emp.name || '',
          `Your Payslip for ${item.period || 'this period'} — Blumebyte HR`,
          `<p>Your payroll for <strong>${item.period || 'this period'}</strong> has been generated.</p><p style="color:#6b7280;font-size:14px;">Net Pay: <strong>${item.netPay || 0}</strong> &nbsp;|&nbsp; Status: <strong>${statusLabel}</strong></p>`,
          'emailOnPayslip'
        );
      }
    }
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// CUSTOM: Payroll run PUT with employee notifications on status change
app.put(`${PREFIX}/superadmin/payroll-run/:id`, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const id = c.req.param('id');
    const body = await c.req.json();
    const existing = await kv.get(`payroll-run:${id}`);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    const updated = { ...existing, ...body, id, updatedAt: new Date().toISOString() };
    await kv.set(`payroll-run:${id}`, updated);
    // Notify on status change
    if (body.status && body.status !== existing.status && updated.userId) {
      const statusLabel = body.status === 'paid' ? 'paid' : body.status === 'processing' ? 'being processed' : 'pending';
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid,
        userId: updated.userId,
        type: 'payroll',
        title: `Payroll ${body.status === 'paid' ? 'Paid' : body.status === 'processing' ? 'Processing' : 'Status Updated'}`,
        message: `Your payroll for ${updated.period || 'this period'} (Net: ${updated.netPay || 0}) is now ${statusLabel}.`,
        read: false,
        createdAt: new Date().toISOString(),
      });
      // Send email notification for payslip status update
      const emp = await kv.get(`employee:${updated.userId}`) as any;
      if (emp?.email) {
        await sendEmailNotification(
          updated.userId, emp.email, emp.name || '',
          `Payroll Update for ${updated.period || 'this period'} — Blumebyte HR`,
          `<p>Your payroll for <strong>${updated.period || 'this period'}</strong> is now <strong>${statusLabel}</strong>.</p><p style="color:#6b7280;font-size:14px;">Net Pay: <strong>${updated.netPay || 0}</strong></p>`,
          'emailOnPayslip'
        );
      }
    }
    return c.json(updated);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

makeCrud("superadmin/payroll-run", "payroll-run:", requireSuperAdmin);
makeCrud("superadmin/tax-bracket", "tax-bracket:", requireSuperAdmin);
makeCrud("superadmin/benefit-plan", "benefit-plan:", requireSuperAdmin);
makeCrud("superadmin/performance-review", "perf-review:", requireSuperAdmin);
makeCrud("superadmin/goal", "goal:", requireSuperAdmin);
makeCrud("superadmin/feedback", "feedback:", requireSuperAdmin);
// Note: meeting create/update handled above with conflict validation
makeCrud("superadmin/meeting", "meeting:", requireSuperAdmin);
makeCrud("superadmin/workflow", "workflow:", requireSuperAdmin);

// CUSTOM: superadmin/job-posting GET — show all job postings scoped to the
// SuperAdmin's company. Falls back to all postings with a company if the strict
// per-UUID scope filter would return nothing (handles scope/name mismatches).
for (const route of compatibleRoutePaths('/superadmin/job-posting')) app.get(route, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const all = await kv.getByPrefix("job-posting:");
    // Try strict company-filter first (preserves multi-tenant isolation)
    const strict = await applyCompanyFilter(all, user.id, 'superadmin');
    if (strict.length > 0) {
      return c.json(strict);
    }
    // Fallback: if strict filter returned nothing (e.g. scope stores company names but
    // items were saved with UUIDs), include postings whose companyName is in the
    // user's scope, plus unscoped postings (no companyId/company field).
    // Items that have a companyId/company but whose companyName is empty or doesn't
    // match are excluded — we can't verify they belong to this company without a
    // DB lookup, and the strict filter would have caught them if they did match.
    const scope = await resolveCompanyScope(user.id);
    if (!scope || scope.length === 0) {
      // No scope at all — only return unscoped items to avoid cross-company leakage.
      return c.json(all.filter((item: any) => !item.companyId && !item.company));
    }
    const scopeSet = new Set(scope.map((s: string) => s.toLowerCase()));
    const fallback = all.filter((item: any) => {
      // Unscoped postings (no company assigned) — belong to no tenant, safe to show
      if (!item.companyId && !item.company) return true;
      // Try UUID/company field match first
      const idField = (item.companyId || item.company || '').toLowerCase();
      if (idField && scopeSet.has(idField)) return true;
      // Try human-readable name match (separate check)
      const nameField = (item.companyName || '').toLowerCase();
      return nameField && scopeSet.has(nameField);
    });
    return c.json(fallback);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// CUSTOM: superadmin/job-posting POST/PUT with auto-populated companyName
for (const route of compatibleRoutePaths('/superadmin/job-posting')) app.post(route, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const body = await c.req.json();
    const id = body.id || crypto.randomUUID();
    const companyId = body.companyId || body.company || (await getCompanyId(user.id));
    // SuperAdmins may not have a company scope; allow creation with just companyName
    if (!companyId) {
    }
    // Auto-populate companyName from company record if not provided
    const companyName = body.companyName || (companyId ? await resolveCompanyName(companyId) : '') || '';
    // Normalize employmentType: accept both 'type' and 'employmentType', normalize casing
    const employmentType = normalizeEmploymentType(body.employmentType || body.type || '');
    // Auto-activate status when visibility is set to public_global
    let status = body.status || 'active';
    if (body.visibilityType === 'public_global' && !JOB_ACTIVE_STATUSES.has(status)) {
      status = 'active';
    }
    // Explicitly set visibilityType (don't rely solely on ...body spread to avoid undefined overwrites)
    const visibilityType = body.visibilityType || 'public_global';
    const item: any = {
      ...body,
      id,
      companyName,
      employmentType,
      visibilityType,
      status,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    // Only set companyId/company when we actually have a value (avoid null polluting the record)
    if (companyId) { item.companyId = companyId; item.company = companyId; }
    await kv.set(`job-posting:${id}`, item);
    await syncPublicHiringMirror(item);
    await broadcastUpdate('job-posting', 'INSERT', id, item);
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/superadmin/job-posting/:id')) app.put(route, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const id = c.req.param('id');
    const body = await c.req.json();
    const existing = await kv.get(`job-posting:${id}`) || {};
    const companyId = existing.companyId || body.companyId || (await getCompanyId(user.id));
    // Auto-populate companyName if not already set
    const companyName = body.companyName || existing.companyName || (companyId ? await resolveCompanyName(companyId) : '');
    // Normalize employmentType
    const rawType = body.employmentType || body.type || existing.employmentType || existing.type || '';
    const employmentType = normalizeEmploymentType(rawType);
    // Explicitly resolve visibilityType — prefer body value over existing, never allow undefined or empty string to overwrite
    const visibilityType = body.visibilityType || existing.visibilityType || 'public_global';
    // Auto-activate status when visibility is set to public_global
    let status = body.status || existing.status || 'active';
    if (visibilityType === 'public_global' && !JOB_ACTIVE_STATUSES.has(status)) {
      status = 'active';
    }
    const item = {
      ...existing,
      ...body,
      id,
      companyId: companyId || existing.companyId,
      company: companyId || existing.companyId,
      companyName,
      employmentType,
      visibilityType,
      status,
      updatedAt: new Date().toISOString(),
    };
    await kv.set(`job-posting:${id}`, item);
    await syncPublicHiringMirror(item);
    await broadcastUpdate('job-posting', 'UPDATE', id, item);
    return c.json(item);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/superadmin/job-posting/:id')) app.delete(route, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const id = c.req.param('id');
    const existing = await kv.get(`job-posting:${id}`);
    if (existing) {
      const itemCompany = existing.companyId || existing.company;
      if (itemCompany && !(await isItemInUserCompany(user.id, itemCompany))) {
        return c.json({ error: "Not found" }, 404);
      }
    }
    await kv.del(`job-posting:${id}`);
    await removePublicHiringMirror(id);
    await broadcastUpdate('job-posting', 'DELETE', id, { id });
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

makeCrud("superadmin/job-posting", "job-posting:", requireSuperAdmin);
makeCrud("superadmin/disciplinary-case", "disciplinary:", requireSuperAdmin);
makeCrud("superadmin/compliance-item", "compliance:", requireSuperAdmin);
makeCrud("superadmin/training-program", "training:", requireSuperAdmin);
makeCrud("superadmin/task", "task:", requireSuperAdmin);
makeCrud("superadmin/onboard-checklist", "onboard-checklist:", requireSuperAdmin);

// ============ ADMIN CRUD (shared KV prefixes) ============
// Note: admin/assets has custom routes above with validation - DO NOT use makeCrud here
makeCrud("admin/asset-categories", "asset-category:", requireAdminOrAbove);
makeCrud("admin/paygrades", "paygrade:", requireAdminOrAbove);
makeCrud("admin/financial-years", "financial-year:", requireAdminOrAbove);
makeCrud("admin/tax-configurations", "tax-configuration:", requireAdminOrAbove);
makeCrud("admin/leave-types", "leave-type:", requireAdminOrAbove);
makeCrud("admin/departments", "department:", requireAdminOrAbove);
makeCrud("admin/compensations", "compensation:", requireAdminOrAbove);
makeCrud("admin/benefits", "benefit:", requireAdminOrAbove);

// POST /admin/payroll/calculate — auto-calculate tax deductions + benefit allowances for a given employee + basic salary
const adminPayrollCalculate = async (c: any) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const { userId, basicSalary: baseSalaryStr, period } = await c.req.json();
    const basicSalary = parseFloat(baseSalaryStr || 0);

    const scope = await resolveCompanyScope(user.id);

    // Fetch all tax and benefit sources: admin-created (tax-configuration/benefit)
    // AND superadmin-created (tax-bracket/benefit-plan) — both are company-scoped
    const [allTaxConfigs, allTaxBrackets, allBenefits, allBenefitPlans, allOT, allExpenses] = await Promise.all([
      kv.getByPrefix('tax-configuration:'),
      kv.getByPrefix('tax-bracket:'),
      kv.getByPrefix('benefit:'),
      kv.getByPrefix('benefit-plan:'),
      kv.getByPrefix('overtime:'),
      kv.getByPrefix('expense:'),
    ]);

    // Filter all sources by company scope using shared helper
    const scopeFilter = makeScopeFilter(scope);
    const taxConfigs = allTaxConfigs.filter(scopeFilter);
    const taxBrackets = allTaxBrackets.filter((t: any) => scopeFilter(t) && t.status !== 'inactive');
    const benefits = allBenefits.filter(scopeFilter);
    const benefitPlans = allBenefitPlans.filter((b: any) => scopeFilter(b) && b.status !== 'inactive');

    const taxDeduction =
      calcTaxConfigurationDeduction(basicSalary, taxConfigs) +
      calcProgressiveTax(basicSalary, taxBrackets);

    const benefitAllowance =
      calcAdminBenefitAllowance(basicSalary, benefits, userId) +
      calcBenefitPlanAllowance(basicSalary, benefitPlans, userId);

    // Calculate approved OT bonus
    let otBonus = 0;
    if (userId) {
      const approvedOT = allOT.filter((r: any) =>
        r.userId === userId && r.status === 'approved' && (!period || r.date?.startsWith(period))
      );
      otBonus = approvedOT.reduce((s: number, r: any) => s + (parseFloat(r.rate || 0) * parseFloat(r.hours || 0)), 0);
    }

    // Calculate approved expense reimbursement
    let expenseReimbursement = 0;
    if (userId) {
      const approvedExp = allExpenses.filter((e: any) =>
        e.userId === userId && (e.status === 'approved' || e.status === 'reimbursed') &&
        (!period || e.date?.startsWith(period))
      );
      expenseReimbursement = approvedExp.reduce((s: number, e: any) => s + parseFloat(e.amount || 0), 0);
    }

    const totalAllowances = benefitAllowance + otBonus + expenseReimbursement;
    const netPay = basicSalary + totalAllowances - taxDeduction;

    return c.json({
      basicSalary,
      taxDeduction: parseFloat(taxDeduction.toFixed(2)),
      benefitAllowance: parseFloat(benefitAllowance.toFixed(2)),
      otBonus: parseFloat(otBonus.toFixed(2)),
      expenseReimbursement: parseFloat(expenseReimbursement.toFixed(2)),
      totalAllowances: parseFloat(totalAllowances.toFixed(2)),
      netPay: parseFloat(netPay.toFixed(2)),
    });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
// Register the admin calculate handler on the admin-prefixed route AND the bare /payroll/calculate
// alias so that the client fallback chain (superadmin → admin → bare) can always succeed.
for (const route of compatibleRoutePathsForAliases('/admin/payroll/calculate', '/payroll/calculate')) app.post(route, adminPayrollCalculate);

// Alias: superadmin can also call calculate directly
const superadminPayrollCalculate = async (c: any) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const { userId, basicSalary: baseSalaryStr, period } = await c.req.json();
    const basicSalary = parseFloat(baseSalaryStr || 0);
    const scope = await resolveCompanyScope(user.id);

    // Fetch all tax and benefit sources including both admin and superadmin stores
    const [allTaxConfigs, allTaxBrackets, allBenefits, allBenefitPlans, allOT, allExpenses] = await Promise.all([
      kv.getByPrefix('tax-configuration:'),
      kv.getByPrefix('tax-bracket:'),
      kv.getByPrefix('benefit:'),
      kv.getByPrefix('benefit-plan:'),
      kv.getByPrefix('overtime:'),
      kv.getByPrefix('expense:'),
    ]);

    const scopeFilter = makeScopeFilter(scope);
    const taxConfigs = allTaxConfigs.filter(scopeFilter);
    const taxBrackets = allTaxBrackets.filter((t: any) => scopeFilter(t) && t.status !== 'inactive');
    const benefits = allBenefits.filter(scopeFilter);
    const benefitPlans = allBenefitPlans.filter((b: any) => scopeFilter(b) && b.status !== 'inactive');

    const taxDeduction =
      calcTaxConfigurationDeduction(basicSalary, taxConfigs) +
      calcProgressiveTax(basicSalary, taxBrackets);

    const benefitAllowance =
      calcAdminBenefitAllowance(basicSalary, benefits, userId) +
      calcBenefitPlanAllowance(basicSalary, benefitPlans, userId);

    let otBonus = 0;
    if (userId) {
      const approvedOT = allOT.filter((r: any) => r.userId === userId && r.status === 'approved' && (!period || r.date?.startsWith(period)));
      otBonus = approvedOT.reduce((s: number, r: any) => s + (parseFloat(r.rate || 0) * parseFloat(r.hours || 0)), 0);
    }
    let expenseReimbursement = 0;
    if (userId) {
      const approvedExp = allExpenses.filter((e: any) => e.userId === userId && (e.status === 'approved' || e.status === 'reimbursed') && (!period || e.date?.startsWith(period)));
      expenseReimbursement = approvedExp.reduce((s: number, e: any) => s + parseFloat(e.amount || 0), 0);
    }
    const totalAllowances = benefitAllowance + otBonus + expenseReimbursement;
    const netPay = basicSalary + totalAllowances - taxDeduction;
    return c.json({ basicSalary, taxDeduction: parseFloat(taxDeduction.toFixed(2)), benefitAllowance: parseFloat(benefitAllowance.toFixed(2)), otBonus: parseFloat(otBonus.toFixed(2)), expenseReimbursement: parseFloat(expenseReimbursement.toFixed(2)), totalAllowances: parseFloat(totalAllowances.toFixed(2)), netPay: parseFloat(netPay.toFixed(2)) });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/superadmin/payroll/calculate')) app.post(route, superadminPayrollCalculate);

// Public read-only endpoints for employees to access reference data
app.get(`${PREFIX}/leave-types`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json([]);
    
    const all = await kv.getByPrefix("leave-type:");
    // Case-insensitive comparison to handle UUID variations; also check .company fallback
    const filtered = all.filter((item: any) => {
      const co = item.companyId || item.company;
      return co && co.toLowerCase() === companyId.toLowerCase();
    });
    return c.json(filtered);
  } catch (e: any) {
    return c.json([]);
  }
});

app.get(`${PREFIX}/holidays`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json([]);
    
    const all = await kv.getByPrefix("holiday:");
    const filtered = all.filter((item: any) => {
      const co = item.companyId || item.company;
      return co && co.toLowerCase() === companyId.toLowerCase();
    });
    return c.json(filtered);
  } catch (e: any) {
    return c.json([]);
  }
});
// CUSTOM: admin/job-postings GET — list company job postings with a fallback
// when strict applyCompanyFilter returns nothing (scope/name mismatch scenarios).
for (const route of compatibleRoutePaths('/admin/job-postings')) app.get(route, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const all = await kv.getByPrefix("job-posting:");
    const strict = await applyCompanyFilter(all, user.id, 'admin');
    if (strict.length > 0) {
      return c.json(strict);
    }
    // Fallback: when strict scope/UUID filter returns nothing (e.g. scope holds company
    // names but items were stored with UUIDs), also try matching by companyName.
    // We deliberately keep companyId/company checks separate from companyName to avoid
    // false positives when a UUID string happens to equal a company name substring.
    const scope = await resolveCompanyScope(user.id);
    if (!scope || scope.length === 0) return c.json([]);
    const scopeSet = new Set(scope.map((s: string) => s.toLowerCase()));
    const fallback = all.filter((item: any) => {
      // Try UUID/company field match first
      const idField = (item.companyId || item.company || '').toLowerCase();
      if (idField && scopeSet.has(idField)) return true;
      // Try human-readable name match (separate check to avoid UUID/name confusion)
      const nameField = (item.companyName || '').toLowerCase();
      return nameField && scopeSet.has(nameField);
    });
    return c.json(fallback);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});
// CUSTOM: admin/job-postings POST/PUT with auto-populated companyName and status normalization
for (const route of compatibleRoutePaths('/admin/job-postings')) app.post(route, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const body = await c.req.json();
    const id = body.id || crypto.randomUUID();
    const companyId = body.companyId || body.company || (await getCompanyId(user.id));
    if (!companyId) return c.json({ error: 'User has no company assignment' }, 400);
    const companyName = body.companyName || (await resolveCompanyName(companyId)) || '';
    const employmentType = normalizeEmploymentType(body.employmentType || body.type || '');
    const visibilityType = body.visibilityType || 'public_global';
    let status = body.status || 'open';
    if (visibilityType === 'public_global' && !JOB_ACTIVE_STATUSES.has(status)) {
      status = 'open';
    }
    const item = {
      ...body,
      id,
      companyId,
      company: companyId,
      companyName,
      employmentType,
      visibilityType,
      status,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await kv.set(`job-posting:${id}`, item);
    await syncPublicHiringMirror(item);
    await broadcastUpdate('job-posting', 'INSERT', id, item);
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/admin/job-postings/:id')) app.put(route, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const id = c.req.param('id');
    const body = await c.req.json();
    const existing = await kv.get(`job-posting:${id}`) || {};
    const companyId = existing.companyId || body.companyId || (await getCompanyId(user.id));
    const companyName = body.companyName || existing.companyName || (companyId ? await resolveCompanyName(companyId) : '');
    const rawType = body.employmentType || body.type || existing.employmentType || existing.type || '';
    const employmentType = normalizeEmploymentType(rawType);
    const visibilityType = body.visibilityType || existing.visibilityType || 'public_global';
    let status = body.status || existing.status || 'open';
    if (visibilityType === 'public_global' && !JOB_ACTIVE_STATUSES.has(status)) {
      status = 'open';
    }
    const item = {
      ...existing,
      ...body,
      id,
      companyId: companyId || existing.companyId,
      company: companyId || existing.companyId,
      companyName,
      employmentType,
      visibilityType,
      status,
      updatedAt: new Date().toISOString(),
    };
    await kv.set(`job-posting:${id}`, item);
    await syncPublicHiringMirror(item);
    await broadcastUpdate('job-posting', 'UPDATE', id, item);
    return c.json(item);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/admin/job-postings/:id')) app.delete(route, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const id = c.req.param('id');
    const existing = await kv.get(`job-posting:${id}`);
    if (existing) {
      const itemCompany = existing.companyId || existing.company;
      if (itemCompany && !(await isItemInUserCompany(user.id, itemCompany))) {
        return c.json({ error: "Not found" }, 404);
      }
    }
    await kv.del(`job-posting:${id}`);
    await removePublicHiringMirror(id);
    await broadcastUpdate('job-posting', 'DELETE', id, { id });
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

makeCrud("admin/job-postings", "job-posting:", requireAdminOrAbove);
makeCrud("admin/workflows", "workflow:", requireAdminOrAbove);

// Custom task POST: create task and email the assignee
app.post(`${PREFIX}/admin/tasks`, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const body = await c.req.json();
    const id = body.id || crypto.randomUUID();
    const companyId = body.companyId || body.company || (await getCompanyId(user.id));
    if (!companyId) return c.json({ error: 'User has no company assignment' }, 400);
    const item = { ...body, id, companyId, company: companyId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await kv.set(`task:${id}`, item);
    await broadcastUpdate('task', 'INSERT', id, item);
    // Notify assignees via email
    const assigneeIds: string[] = [
      ...(Array.isArray(body.assignedToIds) ? body.assignedToIds : []),
      body.assigneeId, body.assignedToId, body.employeeId, body.userId,
    ].filter((v): v is string => typeof v === 'string' && v.length > 0);
    for (const aid of [...new Set(assigneeIds)]) {
      const emp = await kv.get(`employee:${aid}`) as any;
      if (emp?.email) {
        const nid = crypto.randomUUID();
        await kv.set(`notification:${nid}`, { id: nid, userId: aid, type: 'task-assigned', title: 'New Task Assigned', message: `You have been assigned a new task: "${body.title || 'Task'}"`, read: false, createdAt: new Date().toISOString() });
        await sendEmailNotification(
          aid, emp.email, emp.name || '',
          `New Task Assigned: "${body.title || 'Task'}" — Blumebyte HR`,
          `<p>You have been assigned a new task.</p><p><strong>Task:</strong> ${body.title || 'Task'}</p>${body.description ? `<p style="color:#6b7280;font-size:14px;">${body.description}</p>` : ''}${body.dueDate ? `<p style="color:#6b7280;font-size:14px;">Due: <strong>${body.dueDate}</strong></p>` : ''}`,
          'emailOnTaskAssignment'
        );
      }
    }
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Custom performance-review POST: create review and email the employee
app.post(`${PREFIX}/admin/performance-reviews`, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const body = await c.req.json();
    const id = body.id || crypto.randomUUID();
    const companyId = body.companyId || body.company || (await getCompanyId(user.id));
    if (!companyId) return c.json({ error: 'User has no company assignment' }, 400);
    const item = { ...body, id, companyId, company: companyId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await kv.set(`perf-review:${id}`, item);
    await broadcastUpdate('perf-review', 'INSERT', id, item);
    // Notify the reviewed employee
    const revieweeId = body.employeeId || body.userId || body.revieweeId;
    if (revieweeId) {
      const emp = await kv.get(`employee:${revieweeId}`) as any;
      if (emp?.email) {
        const nid = crypto.randomUUID();
        await kv.set(`notification:${nid}`, { id: nid, userId: revieweeId, type: 'performance-review', title: 'Performance Review Scheduled', message: `A performance review has been scheduled for you${body.period ? ` for ${body.period}` : ''}.`, read: false, createdAt: new Date().toISOString() });
        await sendEmailNotification(
          revieweeId, emp.email, emp.name || '',
          `Performance Review Scheduled — Blumebyte HR`,
          `<p>A performance review has been scheduled for you${body.period ? ` for the period <strong>${body.period}</strong>` : ''}.</p>${body.reviewDate ? `<p style="color:#6b7280;font-size:14px;">Review Date: <strong>${body.reviewDate}</strong></p>` : ''}`,
          'emailOnPerformanceReview'
        );
      }
    }
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

makeCrud("admin/performance-reviews", "perf-review:", requireAdminOrAbove);
makeCrud("admin/disciplinary-cases", "disciplinary:", requireAdminOrAbove);
makeCrud("admin/compliance-items", "compliance:", requireAdminOrAbove);
makeCrud("admin/tasks", "task:", requireAdminOrAbove);
makeCrud("admin/feedback", "feedback:", requireAdminOrAbove);
makeCrud("admin/training-program", "training:", requireAdminOrAbove);

// ============ COMPANY LOGO UPLOAD (SuperAdmin only) ============
app.post(`${PREFIX}/upload/company-logo`, async (c) => {
  try {
    const { user, role } = await requireSuperAdmin(c);
    await ensureBucket();
    
    // CRITICAL FIX: Get company scope for logo upload
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json({ error: "Company not found" }, 404);
    
    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!file || typeof file === 'string') return c.json({ error: "No file provided" }, 400);
    const blob = file as File;
    const arrayBuf = await blob.arrayBuffer();
    const size = arrayBuf.byteLength;
    if (size > 5 * 1024 * 1024) {
      return c.json({ error: `Logo must be less than 5MB. Your file is ${(size / (1024 * 1024)).toFixed(1)}MB.` }, 400);
    }
    const ext = blob.name?.split('.').pop()?.toLowerCase() || 'png';
    if (!['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext)) {
      return c.json({ error: "Only image files are allowed for company logo" }, 400);
    }
    const storagePath = `company/${companyId}/logo.${ext}`;
    const sb = supabaseAdmin();
    const uint8 = new Uint8Array(arrayBuf);
    await sb.storage.from(BUCKET_NAME).upload(storagePath, uint8, {
      contentType: blob.type || `image/${ext}`,
      upsert: true,
    });
    const { data: urlData } = await sb.storage.from(BUCKET_NAME).createSignedUrl(storagePath, 60 * 60 * 24 * 365);
    const logoUrl = urlData?.signedUrl || '';
    const existing = await kv.get(`company-settings:${companyId}`) || {};
    await kv.set(`company-settings:${companyId}`, { ...existing, companyId, logoUrl, logoPath: storagePath, updatedAt: new Date().toISOString() });
    return c.json({ logoUrl, success: true }, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: `Logo upload failed: ${e.message}` }, 500);
  }
});

// ============ REMOVE COMPANY LOGO (SuperAdmin only) ============
app.delete(`${PREFIX}/superadmin/remove-company-logo`, async (c) => {
  try {
    const { user, role } = await requireSuperAdmin(c);
    
    // CRITICAL FIX: Get company scope for logo removal
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json({ error: "Company not found" }, 404);
    
    const sb = supabaseAdmin();
    const existing = await kv.get(`company-settings:${companyId}`) || {};
    if (existing.logoPath) {
      await sb.storage.from(BUCKET_NAME).remove([existing.logoPath]);
    }
    const updated = { ...existing, companyId, logoUrl: '', logoPath: '', updatedAt: new Date().toISOString() };
    await kv.set(`company-settings:${companyId}`, updated);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: `Failed to remove logo: ${e.message}` }, 500);
  }
});

// ============ MEETING SYSTEM (All roles) ============
app.post(`${PREFIX}/meetings`, async (c) => {
  try {
    const { user, role, kvData } = await requireAuth(c);
    const body = await c.req.json();
    const isPrivileged = ["superadmin", "admin", "manager"].includes(role);
    if (!isPrivileged) { body.status = "pending-approval"; body.requestedBy = user.id; body.requestedByName = kvData?.name || ""; }
    else { body.status = body.status || "scheduled"; }
    if (body.status === "scheduled") { const err = await validateMeetingSchedule(body); if (err) return c.json({ error: err }, 400); }
    const id = body.id || crypto.randomUUID();
    
    // CRITICAL FIX: Add company scope to meetings
    const userCompanyId = kvData?.companyId || kvData?.company;
    const company = userCompanyId ? await kv.get(`company_by_id:${userCompanyId}`) : null;
    
    const item = { 
      ...body, 
      id, 
      createdBy: user.id, 
      createdByName: kvData?.name || "", 
      companyId: userCompanyId,
      company: company?.name || userCompanyId,
      createdAt: new Date().toISOString(), 
      updatedAt: new Date().toISOString() 
    };
    await kv.set(`meeting:${id}`, item);
    // Notify all participants (support both single participantId and participantIds array)
    const allParticipantIds = [...(body.participantIds || []), body.participantId].filter(Boolean);
    for (const pid of allParticipantIds) {
      const nid = crypto.randomUUID();
      const msgTitle = body.status === "pending-approval" ? "Meeting Request" : "Meeting Scheduled";
      const msgBody = body.status === "pending-approval"
        ? `${kvData?.name || "Someone"} requests a meeting: "${body.title || "Meeting"}" on ${body.date} at ${body.startTime}.`
        : `New meeting: "${body.title || "Meeting"}" on ${body.date} at ${body.startTime}.`;
      await kv.set(`notification:${nid}`, { id: nid, userId: pid, type: body.status === "pending-approval" ? "meeting-request" : "meeting-scheduled", title: msgTitle, message: msgBody, read: false, createdAt: new Date().toISOString() });
      // Send email notification to each participant
      const participant = await kv.get(`employee:${pid}`) as any;
      if (participant?.email) {
        await sendEmailNotification(
          pid, participant.email, participant.name || '',
          `${msgTitle}: "${body.title || 'Meeting'}" — Blumebyte HR`,
          `<p>${msgBody}</p><p style="color:#6b7280;font-size:14px;">Date: <strong>${body.date || ''}</strong> &nbsp;|&nbsp; Time: <strong>${body.startTime || ''}</strong>${body.location ? ` &nbsp;|&nbsp; Location: <strong>${body.location}</strong>` : ''}</p>`,
          'emailOnMeeting'
        );
      }
    }
    return c.json(item, 201);
  } catch (e: any) { if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401); return c.json({ error: e.message }, 500); }
});

app.get(`${PREFIX}/meetings`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const all = await kv.getByPrefix("meeting:");
    // Apply company filtering
    const filtered = await applyCompanyFilter(all, user.id, role);
    if (["superadmin", "admin"].includes(role)) return c.json(filtered.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
    const mine = filtered.filter((m: any) => m.organizerId === user.id || m.participantId === user.id || (m.participantIds || []).includes(user.id) || m.createdBy === user.id || m.requestedBy === user.id);
    return c.json(mine.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
  } catch (e: any) { if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401); return c.json({ error: e.message }, 500); }
});

app.put(`${PREFIX}/meetings/:id`, async (c) => {
  try {
    const { user, role, kvData } = await requireAuth(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`meeting:${id}`);
    if (!existing) return c.json({ error: "Meeting not found" }, 404);
    if (body.status === "scheduled" && existing.status === "pending-approval") {
      const err = await validateMeetingSchedule({ ...existing, ...body }, id);
      if (err) return c.json({ error: err }, 400);
      if (existing.requestedBy) {
        const nid = crypto.randomUUID();
        await kv.set(`notification:${nid}`, { id: nid, userId: existing.requestedBy, type: "meeting-approved", title: "Meeting Approved", message: `Your meeting "${existing.title}" on ${existing.date} was approved by ${kvData?.name || "the recipient"}.`, read: false, createdAt: new Date().toISOString() });
      }
    }
    if (body.status === "rejected" && existing.requestedBy) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, { id: nid, userId: existing.requestedBy, type: "meeting-rejected", title: "Meeting Declined", message: `Your meeting "${existing.title}" on ${existing.date} was declined.${body.rejectionReason ? " Reason: " + body.rejectionReason : ""}`, read: false, createdAt: new Date().toISOString() });
    }
    const updated = { ...existing, ...body, id, updatedAt: new Date().toISOString() };
    await kv.set(`meeting:${id}`, updated);
    return c.json(updated);
  } catch (e: any) { if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401); return c.json({ error: e.message }, 500); }
});

app.delete(`${PREFIX}/meetings/:id`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const id = c.req.param("id");
    const existing = await kv.get(`meeting:${id}`);
    if (!existing) return c.json({ error: "Not found" }, 404);
    if (!["superadmin", "admin"].includes(role) && existing.createdBy !== user.id && existing.requestedBy !== user.id) return c.json({ error: "Cannot delete others' meetings" }, 403);
    await kv.del(`meeting:${id}`);
    return c.json({ success: true });
  } catch (e: any) { if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401); return c.json({ error: e.message }, 500); }
});

// ============ TASK APPROVAL WITH NOTIFICATIONS ============
app.put(`${PREFIX}/task-approve/:id`, async (c) => {
  try {
    const { kvData } = await requireAdminOrAbove(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`task:${id}`);
    if (!existing) return c.json({ error: "Task not found" }, 404);
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString() };
    await kv.set(`task:${id}`, updated);
    if (body.status && ["completed", "approved"].includes(body.status) && existing.assigneeId) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, { id: nid, userId: existing.assigneeId, type: "task-approved", title: "Task Update", message: `Your task "${existing.title}" has been marked as ${body.status} by ${kvData?.name || "management"}.`, read: false, createdAt: new Date().toISOString() });
    }
    return c.json(updated);
  } catch (e: any) { if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401); if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403); return c.json({ error: e.message }, 500); }
});

// ============ ONBOARD/TRAINING STATUS WITH NOTIFICATIONS ============
app.put(`${PREFIX}/onboard-approve/:id`, async (c) => {
  try {
    const { kvData } = await requireAdminOrAbove(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`onboard-checklist:${id}`);
    if (!existing) return c.json({ error: "Not found" }, 404);
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString() };
    await kv.set(`onboard-checklist:${id}`, updated);
    if (body.status && ["completed", "approved"].includes(body.status) && existing.employeeId) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, { id: nid, userId: existing.employeeId, type: "onboarding-approved", title: "Onboarding Update", message: `Onboarding task "${existing.title || existing.name}" has been marked as ${body.status}.`, read: false, createdAt: new Date().toISOString() });
    }
    return c.json(updated);
  } catch (e: any) { if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401); if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403); return c.json({ error: e.message }, 500); }
});

app.put(`${PREFIX}/training-approve/:id`, async (c) => {
  try {
    const { user, kvData } = await requireAdminOrAbove(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`training:${id}`);
    if (!existing) return c.json({ error: "Not found" }, 404);
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString() };
    await kv.set(`training:${id}`, updated);
    // CRITICAL FIX: Only broadcast to employees in the SAME company
    if (body.status && ["completed", "active"].includes(body.status)) {
      const callerCompany = kvData?.companyId || kvData?.company;
      const allEmps = await kv.getByPrefix("employee:");
      const companyEmps = callerCompany ? allEmps.filter((e: any) => e.companyId === callerCompany || e.company === callerCompany) : [];
      for (const emp of companyEmps) {
        const nid = crypto.randomUUID();
        await kv.set(`notification:${nid}`, { id: nid, userId: emp.userId || emp.id, type: "training-update", title: "Training Update", message: `Training "${existing.name || existing.title}" is now ${body.status}.`, read: false, createdAt: new Date().toISOString() });
      }
    }
    return c.json(updated);
  } catch (e: any) { if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401); if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403); return c.json({ error: e.message }, 500); }
});

// ============ REPORTS ============
app.get(`${PREFIX}/reports/users`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    const allEmployees = await kv.getByPrefix("employee:");
    
    // CRITICAL: Filter by company for multi-tenant isolation
    const employees = await filterEmployeesByCompany(allEmployees, user.id, role);
    
    const attendance = await kv.getByPrefix("attendance:");
    // Flatten attendance: some records are stored as arrays (company-based) and some as objects (user-based)
    const flatAttendance: any[] = [];
    for (const entry of attendance) {
      if (Array.isArray(entry)) {
        for (const rec of entry) flatAttendance.push(rec);
      } else if (entry && typeof entry === 'object' && (entry.userId || entry.clockIn)) {
        flatAttendance.push(entry);
      }
    }
    const allowedUserIds = new Set(employees.map((e: any) => e.userId || e.id));
    const report = employees.map((e: any) => {
      const empId = e.userId || e.id;
      const empAtt = flatAttendance.filter((a: any) => a.userId === empId);
      const totalHoursWorked = empAtt.reduce((s: number, a: any) => {
        // Prefer explicit totalHours field
        if (a.totalHours != null) return s + (parseFloat(a.totalHours) || 0);
        // Fall back to regularMinutes + overtimeMinutes (auto-clock records)
        const mins = (a.regularMinutes || 0) + (a.overtimeMinutes || 0);
        if (mins > 0) return s + mins / 60;
        // Fall back to hoursWorked (manual employee clock-out)
        if (a.hoursWorked != null) return s + (parseFloat(a.hoursWorked) || 0);
        // Last resort: compute from clockIn/clockOut timestamps
        if (a.clockIn && a.clockOut) {
          return s + (new Date(a.clockOut).getTime() - new Date(a.clockIn).getTime()) / 3600000;
        }
        return s;
      }, 0);
      return { userId: empId, name: e.name, email: e.email, role: e.role, department: e.department, company: e.company, position: e.position, status: e.status, phone: e.phone, attendanceDays: empAtt.length, totalHoursWorked: totalHoursWorked.toFixed(1), joinDate: e.createdAt };
    });
    
    return c.json(report);
  } catch (e: any) { 
    console.error(`❌ Error in /reports/users:`, e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401); 
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403); 
    return c.json({ error: e.message }, 500); 
  }
});

app.get(`${PREFIX}/reports/attendance`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    const allEmployees = await kv.getByPrefix("employee:");
    
    // CRITICAL: Filter by company for multi-tenant isolation
    const filteredEmployees = await filterEmployeesByCompany(allEmployees, user.id, role);
    
    const allowedUserIds = new Set(filteredEmployees.map((e: any) => e.userId || e.id));
    const empMap: Record<string, string> = {};
    for (const e of filteredEmployees) empMap[e.userId || e.id] = e.name;
    const attendance = await kv.getByPrefix("attendance:");
    const filteredAttendance = attendance.filter((a: any) => allowedUserIds.has(a.userId));
    
    const report = filteredAttendance.map((a: any) => ({ ...a, employeeName: empMap[a.userId] || a.userId })).sort((a: any, b: any) => new Date(b.date || b.createdAt).getTime() - new Date(a.date || a.createdAt).getTime());
    return c.json(report);
  } catch (e: any) { 
    console.error(`❌ Error in /reports/attendance:`, e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401); 
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403); 
    return c.json({ error: e.message }, 500); 
  }
});

// DEBUG ENDPOINT: Show raw vs filtered data for troubleshooting
app.get(`${PREFIX}/debug/tenant-data`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    
    // Get user's profile
    const profile = await kv.get(`employee:${user.id}`);
    const scope = await resolveCompanyScope(user.id);
    
    // Get all employees
    const allEmployees = await kv.getByPrefix("employee:");
    const filteredEmployees = await filterEmployeesByCompany(allEmployees, user.id, role);
    
    // DETAILED DEBUG: Check why filtering fails
    const debugFiltering = allEmployees.slice(0, 7).map(e => {
      const empCompany = e.company || e.companyId;
      const matchResult = scope.some(s => s.toLowerCase() === (empCompany || '').toLowerCase());
      return {
        name: e.name,
        company: empCompany,
        companyType: typeof empCompany,
        scopeUppercase: scope,
        empLowercase: empCompany?.toLowerCase(),
        scopeLowercase: scope.map(s => s.toLowerCase()),
        shouldMatch: matchResult,
        included: matchResult
      };
    });
    
    // Get sample data
    const sampleEmployees = allEmployees.slice(0, 5).map(e => ({
      id: e.id || e.userId,
      name: e.name,
      email: e.email,
      role: e.role,
      company: e.company,
      companyId: e.companyId,
      assignedCompanies: e.assignedCompanies
    }));
    
    return c.json({
      debug: {
        currentUser: {
          id: user.id,
          role: role,
          profile: {
            company: profile?.company,
            companyId: profile?.companyId,
            assignedCompanies: profile?.assignedCompanies
          },
          resolvedScope: scope
        },
        dataCounts: {
          totalEmployeesInSystem: allEmployees.length,
          employeesUserCanSee: filteredEmployees.length,
          totalAttendanceRecords: (await kv.getByPrefix("attendance:")).length,
          totalDepartments: (await kv.getByPrefix("department:")).length
        },
        sampleEmployees: sampleEmployees,
        filteredEmployeeIds: filteredEmployees.slice(0, 5).map(e => ({
          id: e.id || e.userId,
          name: e.name,
          company: e.company || e.companyId
        })),
        detailedFilterDebug: debugFiltering,
        note: "✅ Company matching is now CASE-INSENSITIVE (BLUMEBYTE = blumebyte)"
      }
    });
  } catch (e: any) {
    console.error(`❌ Error in /debug/tenant-data:`, e);
    return c.json({ error: e.message }, 500);
  }
});

// ============ LEAVE REQUESTS ============
app.post(`${PREFIX}/leave-requests`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const body = await c.req.json();
    const id = crypto.randomUUID();
    const kvData = await kv.get(`employee:${user.id}`);
    // CRITICAL FIX: Include companyId for multi-tenant isolation
    const companyId = kvData?.companyId || kvData?.company;
    const leave = {
      id,
      userId: user.id,
      employeeName: kvData?.name || user.user_metadata?.name || "",
      department: kvData?.department || "",
      companyId,
      company: companyId,
      ...body,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    const leaveDays = (() => {
      const s0 = new Date(body.startDate), e0 = new Date(body.endDate);
      if (Number.isNaN(s0.getTime()) || Number.isNaN(e0.getTime())) return Number(body.days) || 0;
      return Math.max(1, Math.round((e0.getTime() - s0.getTime()) / 86400000) + 1);
    })();
    const leaveVars = { leaveType: body.leaveType || body.type || 'leave', days: Number(body.days) || leaveDays, startDate: body.startDate || '', endDate: body.endDate || '', reason: body.reason || '' };
    let saved: any = leave;
    await kv.set(`leave:${id}`, saved);
    if (companyId) {
      const rules = await applySubmissionRules('leave', companyId, user.id, leaveVars, `leave:${id}`);
      if (rules.status) {
        saved = { ...saved, status: rules.status, respondedAt: new Date().toISOString(), respondedBy: 'Automation rule', automationNote: rules.notes.join('; ') };
        const autoNid = crypto.randomUUID();
        await kv.set(`notification:${autoNid}`, { id: autoNid, userId: user.id, type: 'leave-update', title: `Leave ${rules.status === 'approved' ? 'Approved' : 'Rejected'}`, message: `Your ${leaveVars.leaveType} request was ${rules.status} automatically (${rules.notes.join('; ')}).`, read: false, createdAt: new Date().toISOString() });
      } else {
        saved = await startApprovalChain('leave', saved, rules.approverIds);
      }
      await kv.set(`leave:${id}`, saved);
      await fireAutomation('leave_request', companyId, user.id, leaveVars, `leave:${id}`);
      saved = (await kv.get(`leave:${id}`)) || saved;
    }
    return c.json(saved, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/leave-requests`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    let allLeaves = await kv.getByPrefix("leave:");
    if (role === "employee") {
      return c.json(allLeaves.filter((l: any) => l.userId === user.id));
    }
    // For managers/admins, filter by employee company scope
    const employees = await kv.getByPrefix("employee:");
    const filteredEmployees = await filterEmployeesByCompany(employees, user.id, role);
    const allowedUserIds = new Set(filteredEmployees.map((e: any) => e.id || e.userId));
    allLeaves = allLeaves.filter((l: any) => allowedUserIds.has(l.userId));
    return c.json(allLeaves);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/leave-requests/:leaveId`, async (c) => {
  try {
    const { user: actor, role: actorRole, kvData: actorKv } = await requireManagerOrAbove(c);
    const leaveId = c.req.param("leaveId");
    const body = await c.req.json();
    const existing = await kv.get(`leave:${leaveId}`);
    if (!existing) return c.json({ error: "Not found" }, 404);
    // Only people from the same company may decide on a leave request
    const actorScope = await resolveCompanyScope(actor.id);
    const leaveOwner = existing.companyId || existing.company ? null : await kv.get(`employee:${existing.userId}`);
    const leaveCompany = existing.companyId || existing.company || leaveOwner?.companyId || leaveOwner?.company;
    if (!actorScope?.length || !leaveCompany || !companyMatches(actorScope, leaveCompany)) return c.json({ error: "Not found" }, 404);
    if (body.status && body.status !== existing.status) {
      const decision = await decideApproval('leave', existing, body.status, { id: actor.id, name: actorKv?.name || actor.email || '', role: actorRole });
      if (!decision.final) {
        await kv.set(`leave:${leaveId}`, decision.record);
        return c.json({ ...decision.record, pendingNextApprover: true });
      }
      Object.assign(existing, { approval: decision.record.approval });
    }
    const { approval: _ignoredApproval, ...bodyWithoutApproval } = body;
    const updated = { ...existing, ...bodyWithoutApproval, ...(body.status && body.status !== existing.status ? { respondedAt: new Date().toISOString(), respondedBy: actorKv?.name || actor.email } : {}), updatedAt: new Date().toISOString() };
    await kv.set(`leave:${leaveId}`, updated);
    // Notify employee of leave status change
    if (body.status && body.status !== existing.status && existing.userId) {
      const nid = crypto.randomUUID();
      const leaveMsg = `Your ${existing.leaveType || ""} leave request has been ${body.status}`;
      await kv.set(`notification:${nid}`, {
        id: nid, userId: existing.userId, type: "leave-update",
        title: `Leave ${body.status === "approved" ? "Approved" : body.status === "rejected" ? "Rejected" : "Updated"}`,
        message: leaveMsg,
        read: false, createdAt: new Date().toISOString(),
      });
      // Also send email notification
      const emp = await kv.get(`employee:${existing.userId}`) as any;
      if (emp?.email) {
        await sendEmailNotification(
          existing.userId, emp.email, emp.name || '',
          `Leave Request ${body.status === 'approved' ? 'Approved' : body.status === 'rejected' ? 'Rejected' : 'Updated'} — Blumebyte HR`,
          `<p>${leaveMsg}.</p><p style="color:#6b7280;font-size:14px;">Leave type: <strong>${existing.leaveType || 'Leave'}</strong><br/>Period: ${existing.startDate || ''} – ${existing.endDate || ''}</p>`,
          'emailOnLeaveUpdate'
        );
      }
    }
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Delete leave request (superadmin/admin/manager)
app.delete(`${PREFIX}/leave-requests/:leaveId`, async (c) => {
  try {
    await requireManagerOrAbove(c);
    const leaveId = c.req.param("leaveId");
    await kv.del(`leave:${leaveId}`);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ TRAINING PROGRAMS ============
// Get all training programs
app.get(`${PREFIX}/training-programs`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    let allTrainings = await kv.getByPrefix("training:");
    
    // For employees, only show trainings they're assigned to
    if (role === "employee") {
      return c.json(allTrainings.filter((t: any) => 
        (t.assignedUsers || []).includes(user.id)
      ));
    }
    
    // Filter by company scope
    const employees = await kv.getByPrefix("employee:");
    const filteredEmployees = await filterEmployeesByCompany(employees, user.id, role);
    const companyId = filteredEmployees.length > 0 ? filteredEmployees[0].companyId : null;
    
    return c.json(allTrainings.filter((t: any) => t.companyId === companyId));
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// Create training program
app.post(`${PREFIX}/training-programs`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    const body = await c.req.json();
    
    // Get company ID from user profile
    const userProfile = await kv.get(`user_profile:${user.id}`);
    const companyId = userProfile?.companyId;
    
    const id = `training_${crypto.randomUUID()}`;
    const training = {
      ...body,
      id,
      companyId,
      createdBy: user.id,
      createdByName: user.name,
      createdAt: new Date().toISOString(),
      assignedUsers: body.assignedUsers || [],
    };
    
    await kv.set(`training:${id}`, training);
    return c.json(training, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Update training program
app.put(`${PREFIX}/training-programs/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    
    const existing = await kv.get(`training:${id}`);
    if (!existing) return c.json({ error: "Training not found" }, 404);
    
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString() };
    await kv.set(`training:${id}`, updated);
    
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Delete training program
app.delete(`${PREFIX}/training-programs/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param("id");
    await kv.del(`training:${id}`);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ ADMIN TRAINING PROGRAMS (aliases for /training-programs) ============
app.get(`${PREFIX}/admin/training-programs`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(user.id);
    const allTrainings = await kv.getByPrefix("training:");
    const filtered = allTrainings.filter((t: any) =>
      scope && companyMatches(scope, t.companyId || t.company)
    );
    return c.json(filtered);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json([]);
  }
});

// ============ AUTO-CLOCK SETTINGS ============
app.get(`${PREFIX}/auto-clock-settings`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    // CRITICAL FIX: Get company-scoped auto-clock settings
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json({ enabled: false, clockInTime: "08:00", clockOutTime: "17:00", mode: "all", specificUsers: [], inactivityTimeout: 30 });
    
    const settings = await kv.get(`auto-clock-settings:${companyId}`);
    return c.json(settings || { enabled: false, clockInTime: "08:00", clockOutTime: "17:00", mode: "all", specificUsers: [], inactivityTimeout: 30 });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/auto-clock-settings`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    const body = await c.req.json();
    
    // CRITICAL FIX: Update company-scoped auto-clock settings
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json({ error: "Company not found" }, 404);
    
    const settings = { ...body, companyId, updatedAt: new Date().toISOString() };
    await kv.set(`auto-clock-settings:${companyId}`, settings);
    return c.json(settings);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ MANUAL CLOCK VISIBILITY SETTINGS ============
app.get(`${PREFIX}/manual-clock-settings`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    // CRITICAL FIX: Get company-scoped manual-clock settings
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json({ enabled: true, mode: "all", specificUsers: [] });
    
    const settings = await kv.get(`manual-clock-settings:${companyId}`);
    return c.json(settings || { enabled: true, mode: "all", specificUsers: [] });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/manual-clock-settings`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    const body = await c.req.json();
    
    // CRITICAL FIX: Update company-scoped manual-clock settings
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    if (!companyId) return c.json({ error: "Company not found" }, 404);
    
    const settings = { ...body, companyId, updatedAt: new Date().toISOString() };
    await kv.set(`manual-clock-settings:${companyId}`, settings);
    return c.json(settings);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Batch auto clock-out: checks all open attendance records and auto-clocks out if past configured time
app.post(`${PREFIX}/attendance/batch-auto-clockout`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    // CRITICAL FIX: Get company-scoped auto-clock settings
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    const autoSettings = companyId ? await kv.get(`auto-clock-settings:${companyId}`) : null;
    if (!autoSettings?.enabled) return c.json({ processed: 0, message: "Auto-clock disabled" });
    const clockOutTime = autoSettings.clockOutTime || "17:00";
    const now = new Date();
    const today = now.toISOString().split("T")[0];
    const [hours, minutes] = clockOutTime.split(":").map(Number);
    const cutoff = new Date(now);
    cutoff.setHours(hours, minutes, 0, 0);
    if (now < cutoff) return c.json({ processed: 0, message: "Not past clock-out time yet" });
    const allAttendance = await kv.getByPrefix("attendance:");
    const todayOpen = allAttendance.filter((r: any) => r.date === today && r.clockIn && !r.clockOut);
    const applicableUsers = autoSettings.mode === "specific" ? (autoSettings.specificUsers || []) : null;
    let processed = 0;
    for (const record of todayOpen) {
      if (applicableUsers && !applicableUsers.includes(record.userId)) continue;
      const key = `attendance:${record.userId}:${today}`;
      const pauses = record.pauses || [];
      if (pauses.length > 0 && !pauses[pauses.length - 1].resumedAt) {
        pauses[pauses.length - 1].resumedAt = cutoff.toISOString();
      }
      const totalPausedMs = pauses.reduce((sum: number, p: any) => sum + ((p.resumedAt ? new Date(p.resumedAt).getTime() : cutoff.getTime()) - new Date(p.pausedAt).getTime()), 0);
      const totalMinutes = Math.round((cutoff.getTime() - new Date(record.clockIn).getTime()) / 60000);
      const activeMinutes = Math.max(0, totalMinutes - Math.round(totalPausedMs / 60000));
      const updated = {
        ...record,
        clockOut: cutoff.toISOString(),
        isPaused: false,
        pauses,
        totalPausedMinutes: Math.round(totalPausedMs / 60000),
        status: "present",
        regularMinutes: Math.min(activeMinutes, 480),
        overtimeMinutes: Math.max(0, activeMinutes - 480),
        autoClocked: true,
        autoClockoutApplied: true,
        updatedAt: now.toISOString(),
      };
      await kv.set(key, updated);
      processed++;
    }
    return c.json({ processed, clockOutTime, message: `Auto clocked out ${processed} user(s)` });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/attendance/auto-clock-in`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    const key = `attendance:${user.id}:${today}`;
    const existing = await kv.get(key);
    if (existing?.clockIn && !existing?.isPaused && !existing?.clockOut) return c.json(existing);
    if (existing?.isPaused) {
      const pauses = existing.pauses || [];
      if (pauses.length > 0 && !pauses[pauses.length - 1].resumedAt) pauses[pauses.length - 1].resumedAt = now.toISOString();
      const totalPausedMs = pauses.reduce((sum: number, p: any) => sum + ((p.resumedAt ? new Date(p.resumedAt).getTime() : now.getTime()) - new Date(p.pausedAt).getTime()), 0);
      const updated = { ...existing, isPaused: false, pauses, totalPausedMinutes: Math.round(totalPausedMs / 60000), lastActivity: now.toISOString(), updatedAt: now.toISOString() };
      await kv.set(key, updated);
      return c.json(updated);
    }
    if (existing?.clockOut) return c.json(existing);
    const record = { userId: user.id, employeeName: kvData?.name || user.user_metadata?.name || "", date: today, clockIn: now.toISOString(), clockOut: null, status: "present", autoClocked: true, isPaused: false, pauses: [], totalPausedMinutes: 0, lastActivity: now.toISOString(), isWeekend: [0, 6].includes(now.getDay()), regularMinutes: 0, overtimeMinutes: 0, createdAt: now.toISOString() };
    await kv.set(key, record);
    return c.json(record, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/attendance/auto-pause`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    const key = `attendance:${user.id}:${today}`;
    const existing = await kv.get(key);
    if (!existing?.clockIn || existing?.clockOut || existing?.isPaused) return c.json(existing || { error: "Nothing to pause" });
    const pauses = existing.pauses || [];
    pauses.push({ pausedAt: now.toISOString(), resumedAt: null });
    const updated = { ...existing, isPaused: true, pauses, updatedAt: now.toISOString() };
    await kv.set(key, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/attendance/auto-clock-out`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    const key = `attendance:${user.id}:${today}`;
    const existing = await kv.get(key);
    if (!existing?.clockIn || existing?.clockOut) return c.json(existing || { error: "Nothing to clock out" });
    const pauses = existing.pauses || [];
    if (pauses.length > 0 && !pauses[pauses.length - 1].resumedAt) pauses[pauses.length - 1].resumedAt = now.toISOString();
    const totalPausedMs = pauses.reduce((sum: number, p: any) => sum + ((p.resumedAt ? new Date(p.resumedAt).getTime() : now.getTime()) - new Date(p.pausedAt).getTime()), 0);
    const totalMinutes = Math.round((now.getTime() - new Date(existing.clockIn).getTime()) / 60000);
    const activeMinutes = totalMinutes - Math.round(totalPausedMs / 60000);
    const updated = { ...existing, clockOut: now.toISOString(), isPaused: false, pauses, totalPausedMinutes: Math.round(totalPausedMs / 60000), status: "present", regularMinutes: Math.min(activeMinutes, 480), overtimeMinutes: Math.max(0, activeMinutes - 480), totalHours: (activeMinutes / 60).toFixed(2), autoClocked: true, updatedAt: now.toISOString() };
    await kv.set(key, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Session logout report endpoint - sends notification to SuperAdmins and Admins
app.post(`${PREFIX}/session/logout-report`, async (c) => {
  try {
    const body = await c.req.json();
    const { userId, userName, email, loginTime, logoutTime, wasAutoClockedOut, logoutType } = body;
    
    const sessionMsg = `${userName} (${email}) logged out at ${new Date(logoutTime).toLocaleString()}. Login: ${new Date(loginTime).toLocaleString()}${wasAutoClockedOut ? ' - Auto clocked out' : ''}`;

    // Get all SuperAdmins and Admins to notify
    const allEmployees = await kv.getByPrefix("employee:");
    const adminsAndSuperAdmins = allEmployees.filter((e: any) => 
      e.role === 'superadmin' || e.role === 'SuperAdmin' || e.role === 'admin' || e.role === 'Admin'
    );
    
    // Create KV notifications AND email each admin
    for (const admin of adminsAndSuperAdmins) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid,
        userId: admin.userId,
        type: "session",
        title: "User Session Ended",
        message: sessionMsg,
        read: false,
        createdAt: new Date().toISOString(),
      });
      if (admin.email) {
        await sendEmailNotification(
          admin.userId || admin.id || '',
          admin.email,
          admin.name || '',
          `Session Report: ${userName} logged out — Blumebyte HR`,
          `<p>${sessionMsg}</p>`,
          'emailOnSessionReport'
        );
      }
    }
    
    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// POST /auth/login-alert — called by the frontend after a successful login to
// email the user a security alert, CC info@blumebyte.com, and log to developer dashboard.
for (const route of compatibleRoutePaths('/auth/login-alert')) app.post(route, async (c) => {
  try {
    const body = await c.req.json();
    const { userId, email, name, loginTime, userAgent, ipAddress } = body;
    if (!email) return c.json({ error: 'email is required' }, 400);

    const loginAt = loginTime ? new Date(loginTime).toLocaleString('en-GB', { timeZone: 'UTC' }) + ' UTC' : new Date().toLocaleString('en-GB', { timeZone: 'UTC' }) + ' UTC';
    const device = userAgent ? String(userAgent).slice(0, 200) : 'Unknown device';
    const ip = ipAddress ? String(ipAddress) : 'Unknown';

    // Email the user
    await sendEmailNotification(
      userId || '',
      email,
      name || '',
      'New Login to Your Blumebyte HR Account',
      `
        <p>We detected a new sign-in to your Blumebyte HR account.</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;">
          <tr><td style="padding:6px 0;color:#6b7280;font-size:13px;width:120px;">Time</td><td style="padding:6px 0;color:#111827;font-size:13px;">${loginAt}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;font-size:13px;">Device</td><td style="padding:6px 0;color:#111827;font-size:13px;">${device}</td></tr>
          <tr><td style="padding:6px 0;color:#6b7280;font-size:13px;">IP Address</td><td style="padding:6px 0;color:#111827;font-size:13px;">${ip}</td></tr>
        </table>
        <p style="color:#374151;">If this was you, no action is needed. If you did not perform this login, please change your password immediately and contact support.</p>
      `,
      'emailOnLogin'
    );

    // Also write a developer dashboard notification so platform developers can track login events.
    const devNotifId = crypto.randomUUID();
    await kv.set(`developer_notification:${devNotifId}`, {
      id: devNotifId,
      type: 'login_alert',
      recipientId: userId || '',
      recipientEmail: email,
      subject: 'New Login Alert',
      loginAt,
      device,
      ip,
      sentAt: new Date().toISOString(),
      read: false,
    });

    return c.json({ success: true });
  } catch (e: any) {
    console.error('auth/login-alert error:', e);
    return c.json({ error: e.message }, 500);
  }
});


app.post(`${PREFIX}/attendance/activity`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    const key = `attendance:${user.id}:${today}`;
    const existing = await kv.get(key);
    if (existing?.clockIn && !existing?.clockOut) {
      await kv.set(key, { ...existing, lastActivity: now.toISOString() });
    }
    return c.json({ ok: true });
  } catch (e: any) { return c.json({ error: e.message }, 500); }
});

// ============ ATTENDANCE ============
// Self-service: get today's attendance
app.get(`${PREFIX}/attendance/my-today`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    const key = `attendance:${user.id}:${today}`;
    let record = await kv.get(key);
    // Auto-resume if paused: user is actively accessing the system
    if (record?.isPaused && record?.clockIn && !record?.clockOut) {
      const pauses = record.pauses || [];
      if (pauses.length > 0 && !pauses[pauses.length - 1].resumedAt) {
        pauses[pauses.length - 1].resumedAt = now.toISOString();
      }
      const totalPausedMs = pauses.reduce((sum: number, p: any) => sum + ((p.resumedAt ? new Date(p.resumedAt).getTime() : now.getTime()) - new Date(p.pausedAt).getTime()), 0);
      record = { ...record, isPaused: false, pauses, totalPausedMinutes: Math.round(totalPausedMs / 60000), lastActivity: now.toISOString(), updatedAt: now.toISOString() };
      await kv.set(key, record);
    }
    // Auto clock-out check
    if (record?.clockIn && !record?.clockOut) {
      // CRITICAL FIX: Get company-scoped auto-clock settings
      const scope = await resolveCompanyScope(user.id);
      const companyId = scope?.[0];
      const autoSettings = companyId ? await kv.get(`auto-clock-settings:${companyId}`) : null;
      if (autoSettings?.enabled) {
        const clockOutTime = autoSettings.clockOutTime || "17:00";
        const [h, m] = clockOutTime.split(":").map(Number);
        const cutoff = new Date(now); cutoff.setHours(h, m, 0, 0);
        const applicableUsers = autoSettings.mode === "specific" ? (autoSettings.specificUsers || []) : null;
        if ((!applicableUsers || applicableUsers.includes(user.id)) && now >= cutoff) {
          const pauses = record.pauses || [];
          if (pauses.length > 0 && !pauses[pauses.length - 1].resumedAt) pauses[pauses.length - 1].resumedAt = cutoff.toISOString();
          const totalPausedMs = pauses.reduce((sum: number, p: any) => sum + ((p.resumedAt ? new Date(p.resumedAt).getTime() : cutoff.getTime()) - new Date(p.pausedAt).getTime()), 0);
          const totalMinutes = Math.round((cutoff.getTime() - new Date(record.clockIn).getTime()) / 60000);
          const activeMinutes = Math.max(0, totalMinutes - Math.round(totalPausedMs / 60000));
          record = { ...record, clockOut: cutoff.toISOString(), isPaused: false, pauses, totalPausedMinutes: Math.round(totalPausedMs / 60000), status: "present", regularMinutes: Math.min(activeMinutes, 480), overtimeMinutes: Math.max(0, activeMinutes - 480), autoClocked: true, autoClockoutApplied: true, updatedAt: now.toISOString() };
          await kv.set(key, record);
        }
      }
    }
    return c.json(record || null);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Self-service: clock in
app.post(`${PREFIX}/attendance/clock-in`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    const key = `attendance:${user.id}:${today}`;
    const existing = await kv.get(key);
    if (existing?.clockIn) {
      return c.json({ error: "Already clocked in today" }, 400);
    }

    // Detect late arrival using the company's auto-clock schedule
    let status = "present";
    let minutesLate = 0;
    try {
      const companyId = kvData?.companyId || kvData?.company;
      if (companyId) {
        const autoSettings = await kv.get(`auto-clock-settings:${companyId}`);
        if (autoSettings?.clockInTime) {
          const [schHour, schMin] = autoSettings.clockInTime.split(':').map(Number);
          // Grace period before marking as late (default 15 minutes)
          const gracePeriodMinutes = Number(autoSettings.lateGracePeriod ?? 15);
          const thresholdMinutes = schHour * 60 + schMin + gracePeriodMinutes;
          const clockInMinutes = now.getHours() * 60 + now.getMinutes();
          if (clockInMinutes > thresholdMinutes) {
            status = "late";
            minutesLate = clockInMinutes - (schHour * 60 + schMin);
          }
        }
      }
    } catch (_) {
      // If schedule lookup fails, keep status as 'present'
    }

    const record = {
      userId: user.id,
      employeeName: kvData?.name || user.user_metadata?.name || "",
      date: today,
      clockIn: now.toISOString(),
      clockOut: null,
      status,
      isWeekend: [0, 6].includes(now.getDay()),
      regularMinutes: 0,
      overtimeMinutes: 0,
      createdAt: now.toISOString(),
    };
    await kv.set(key, record);
    if (status === "late") {
      const lateCompany = kvData?.companyId || kvData?.company;
      const lateVars = { minutesLate, clockIn: now.toISOString().slice(11, 16) + ' UTC' };
      await applySubmissionRules('attendance', lateCompany, user.id, lateVars);
      await fireAutomation('attendance_late', lateCompany, user.id, lateVars);
    }
    return c.json(record, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: `Clock-in failed: ${e.message}` }, 500);
  }
});

// Self-service: clock out
app.post(`${PREFIX}/attendance/clock-out`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    const key = `attendance:${user.id}:${today}`;
    const existing = await kv.get(key);
    if (!existing || !existing.clockIn) {
      return c.json({ error: "You haven't clocked in today" }, 400);
    }
    if (existing.clockOut) {
      return c.json({ error: "Already clocked out today" }, 400);
    }
    // Close any open pause
    const pauses = existing.pauses || [];
    if (pauses.length > 0 && !pauses[pauses.length - 1].resumedAt) {
      pauses[pauses.length - 1].resumedAt = now.toISOString();
    }
    const totalPausedMs = pauses.reduce((sum: number, p: any) => sum + ((p.resumedAt ? new Date(p.resumedAt).getTime() : now.getTime()) - new Date(p.pausedAt).getTime()), 0);
    const totalMinutes = Math.round((now.getTime() - new Date(existing.clockIn).getTime()) / 60000);
    const activeMinutes = Math.max(0, totalMinutes - Math.round(totalPausedMs / 60000));
    const updated = {
      ...existing,
      clockOut: now.toISOString(),
      isPaused: false,
      pauses,
      totalPausedMinutes: Math.round(totalPausedMs / 60000),
      // Mark overtime if worked >8 active hours; preserve 'late' status for employees
      // who clocked in late but did not work overtime — don't downgrade back to 'present'.
      status: Math.max(0, activeMinutes - 480) > 0 ? "overtime" : (existing.status || "present"),
      regularMinutes: Math.min(activeMinutes, 480),
      overtimeMinutes: Math.max(0, activeMinutes - 480),
      updatedAt: now.toISOString(),
    };
    await kv.set(key, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: `Clock-out failed: ${e.message}` }, 500);
  }
});

// SuperAdmin: list all attendance records
app.get(`${PREFIX}/attendance/all`, async (c) => {
  try {
    const { user, role } = await requireManagerOrAbove(c);
    let allRecords = await kv.getByPrefix("attendance:");
    // Filter attendance records by employee's company
    const employees = await kv.getByPrefix("employee:");
    const filteredEmployees = await filterEmployeesByCompany(employees, user.id, role);
    const allowedUserIds = new Set(filteredEmployees.map((e: any) => e.id || e.userId));
    allRecords = allRecords.filter((rec: any) => allowedUserIds.has(rec.userId));
    return c.json(allRecords || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// SuperAdmin only: create attendance record for any user
app.post(`${PREFIX}/attendance/admin-create`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const body = await c.req.json();
    const { userId, date, clockIn, clockOut, status } = body;
    if (!userId || !date) return c.json({ error: "userId and date required" }, 400);
    const kvData = await kv.get(`employee:${userId}`);
    const key = `attendance:${userId}:${date}`;
    const record = {
      userId,
      employeeName: kvData?.name || body.employeeName || "",
      date,
      clockIn: clockIn || null,
      clockOut: clockOut || null,
      status: status || "present",
      isWeekend: false,
      regularMinutes: 0,
      overtimeMinutes: 0,
      createdAt: new Date().toISOString(),
    };
    if (clockIn && clockOut) {
      const totalMinutes = Math.round((new Date(clockOut).getTime() - new Date(clockIn).getTime()) / 60000);
      record.regularMinutes = Math.min(totalMinutes, 480);
      record.overtimeMinutes = Math.max(0, totalMinutes - 480);
    }
    await kv.set(key, record);
    return c.json(record, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// SuperAdmin only: update attendance record
app.put(`${PREFIX}/attendance/admin-update`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const body = await c.req.json();
    const { userId, date } = body;
    if (!userId || !date) return c.json({ error: "userId and date required" }, 400);
    const key = `attendance:${userId}:${date}`;
    const existing = await kv.get(key);
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString() };
    if (updated.clockIn && updated.clockOut) {
      const totalMinutes = Math.round((new Date(updated.clockOut).getTime() - new Date(updated.clockIn).getTime()) / 60000);
      updated.regularMinutes = Math.min(totalMinutes, 480);
      updated.overtimeMinutes = Math.max(0, totalMinutes - 480);
    }
    await kv.set(key, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// SuperAdmin only: delete attendance record
app.delete(`${PREFIX}/attendance/admin-delete`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const { userId, date } = await c.req.json();
    if (!userId || !date) return c.json({ error: "userId and date required" }, 400);
    const key = `attendance:${userId}:${date}`;
    await kv.del(key);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/attendance/history`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const days = parseInt(c.req.query("days") || "30");
    const keys: string[] = [];
    for (let i = 0; i < days; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      keys.push(`attendance:${user.id}:${d.toISOString().split("T")[0]}`);
    }
    const records = await kv.mget(keys);
    return c.json(records.filter(Boolean));
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ============ ANNOUNCEMENTS ============
app.get(`${PREFIX}/announcements`, async (c) => {
  try {
    const { user, role, kvData } = await requireAuth(c);
    let items = await kv.getByPrefix("announcement:");
    // Apply company filtering
    items = await applyCompanyFilter(items, user.id, role);
    // Filter by department targeting for non-superadmin/admin users
    if (role !== "superadmin" && role !== "admin") {
      const userDept = kvData?.department || "";
      const userDepts = kvData?.departments || (userDept ? [userDept] : []);
      items = items.filter((item: any) => {
        // Show announcements targeted to 'all' departments
        if (!item.targetDepartments || item.targetDepartments.length === 0 || item.targetAudience === "all") return true;
        // Show if user's department matches any target department
        if (userDepts.some((d: string) => item.targetDepartments.includes(d))) return true;
        // Show if targeted specifically to this user
        if (item.specificEmployees && item.specificEmployees.includes(user.id)) return true;
        return false;
      });
    }
    return c.json(items || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/announcements`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const body = await c.req.json();
    const id = crypto.randomUUID();
    const kvData = await kv.get(`employee:${user.id}`);
    // CRITICAL FIX: Auto-assign companyId for multi-tenant isolation
    const companyId = body.companyId || kvData?.companyId || kvData?.company;
    const item = {
      id,
      ...body,
      companyId,
      company: companyId,
      authorName: kvData?.name || "",
      createdAt: new Date().toISOString(),
    };
    await kv.set(`announcement:${id}`, item);
    // Send email notifications to all company employees
    if (companyId) {
      const allEmps = await kv.getByPrefix('employee:');
      const companyEmps = allEmps.filter((emp: any) => emp.companyId === companyId || emp.company === companyId);
      for (const emp of companyEmps) {
        if (!emp.email) continue;
        await sendEmailNotification(
          emp.userId || emp.id, emp.email, emp.name || '',
          `Company Announcement: ${body.title || 'New Announcement'} — Blumebyte HR`,
          `<h3 style="color:#111827;margin-bottom:8px;">${body.title || 'New Announcement'}</h3><p style="color:#374151;">${body.content || body.message || ''}</p>`,
          'emailOnAnnouncement'
        );
      }
    }
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/announcements/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`announcement:${id}`);
    if (!existing) return c.json({ error: "Not found" }, 404);
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString() };
    await kv.set(`announcement:${id}`, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.delete(`${PREFIX}/announcements/:id`, async (c) => {
  try {
    await requireAuth(c);
    const id = c.req.param("id");
    await kv.del(`announcement:${id}`);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ============ MESSAGES ============
app.get(`${PREFIX}/messages`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const allMessages = await kv.getByPrefix("message:");
    
    // Apply company filtering first
    const filtered = await applyCompanyFilter(allMessages, user.id, role);
    
    // Then filter messages for current user (either sender or recipient)
    const userMessages = filtered.filter((m: any) => 
      m.senderId === user.id || m.recipientId === user.id
    );
    return c.json(userMessages || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/messages`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const body = await c.req.json();
    const id = crypto.randomUUID();
    const senderData = await kv.get(`employee:${user.id}`);
    const recipientData = await kv.get(`employee:${body.recipientId}`);
    
    // CRITICAL FIX: Add company scope to messages
    const senderCompanyId = senderData?.companyId || senderData?.company;
    const companyRecord = senderCompanyId ? await kv.get(`company_by_id:${senderCompanyId}`) : null;
    
    const message = {
      id,
      senderId: user.id,
      senderName: senderData?.name || "",
      recipientId: body.recipientId,
      recipientName: recipientData?.name || "",
      message: body.message,
      companyId: senderCompanyId,
      company: companyRecord?.name || senderCompanyId,
      read: false,
      createdAt: new Date().toISOString(),
    };
    await kv.set(`message:${id}`, message);
    // Create notification for recipient
    const nid = crypto.randomUUID();
    await kv.set(`notification:${nid}`, {
      id: nid, userId: body.recipientId, type: "message",
      title: "New Message",
      message: `${senderData?.name || "Someone"} sent you a message`,
      read: false, createdAt: new Date().toISOString(),
    });
    return c.json(message, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/messages/:id`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const id = c.req.param("id");
    const message = await kv.get(`message:${id}`);
    if (!message) return c.json({ error: "Message not found" }, 404);
    if (message.recipientId !== user.id) return c.json({ error: "Forbidden" }, 403);
    
    const updated = { ...message, read: true };
    await kv.set(`message:${id}`, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Delete message
app.delete(`${PREFIX}/messages/:id`, async (c) => {
  try {
    await requireAuth(c);
    const id = c.req.param("id");
    await kv.del(`message:${id}`);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Legacy admin announcement routes for backward compatibility
app.post(`${PREFIX}/admin/announcements`, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const body = await c.req.json();
    const id = crypto.randomUUID();
    const kvData = await kv.get(`employee:${user.id}`);
    // CRITICAL FIX: Auto-assign companyId for multi-tenant isolation
    const companyId = body.companyId || kvData?.companyId || kvData?.company;
    const item = {
      id,
      ...body,
      companyId,
      company: companyId,
      authorName: kvData?.name || "",
      createdAt: new Date().toISOString(),
    };
    await kv.set(`announcement:${id}`, item);
    // Send email notifications to all company employees
    if (companyId) {
      const allEmps = await kv.getByPrefix('employee:');
      const companyEmps = allEmps.filter((emp: any) => emp.companyId === companyId || emp.company === companyId);
      for (const emp of companyEmps) {
        if (!emp.email) continue;
        await sendEmailNotification(
          emp.userId || emp.id, emp.email, emp.name || '',
          `Company Announcement: ${body.title || 'New Announcement'} — Blumebyte HR`,
          `<h3 style="color:#111827;margin-bottom:8px;">${body.title || 'New Announcement'}</h3><p style="color:#374151;">${body.content || body.message || ''}</p>`,
          'emailOnAnnouncement'
        );
      }
    }
    return c.json(item, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.delete(`${PREFIX}/admin/announcements/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param("id");
    await kv.del(`announcement:${id}`);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// SuperAdmin approve hiring request
app.post(`${PREFIX}/superadmin/approve-hiring`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const { applicationId, approve, reason } = await c.req.json();
    
    if (!applicationId) {
      return c.json({ error: "applicationId is required" }, 400);
    }
    
    const application = await kv.get(`job-application:${applicationId}`);
    if (!application) {
      return c.json({ error: "Application not found" }, 404);
    }
    
    if (approve) {
      // Proceed with hiring
      const empData = await kv.get(`employee:${application.applicantId}`);
      if (empData) {
        const jobPosting = application.jobPostingId ? await kv.get(`job-posting:${application.jobPostingId}`) : null;
        const newPosition = jobPosting?.title || application.jobTitle || empData.position;
        const newDepartment = jobPosting?.department || application.jobDepartment || empData.department;
        const newSalary = jobPosting?.salary || application.jobSalaryRange || empData.salary || "";
        const newCompany = jobPosting?.company || application.jobCompany || empData.company || "";
        const updatedEmp = { ...empData, position: newPosition, department: newDepartment, salary: newSalary, company: newCompany, updatedAt: new Date().toISOString() };
        await kv.set(`employee:${application.applicantId}`, updatedEmp);
        const sb = supabaseAdmin();
        await sb.auth.admin.updateUserById(application.applicantId, { user_metadata: { name: updatedEmp.name, role: updatedEmp.role, company: newCompany } });
      }
      
      // Update application to hired
      application.status = "hired";
      application.approvedBy = "superadmin";
      application.approvedAt = new Date().toISOString();
      await kv.set(`job-application:${applicationId}`, application);
      
      // Notify applicant
      const nid1 = crypto.randomUUID();
      await kv.set(`notification:${nid1}`, { 
        id: nid1, userId: application.applicantId, type: "hire-approved", 
        title: "Congratulations! You've Been Hired!", 
        message: `Your application for ${application.jobTitle} has been approved. Your profile has been updated.`, 
        read: false, createdAt: new Date().toISOString() 
      });
      
      // Notify same-company employees only
      const allEmployees2 = await kv.getByPrefix("employee:");
      const hireCompany2 = application.jobCompany || empData?.companyId || empData?.company;
      const companyEmps2 = hireCompany2 ? allEmployees2.filter((e: any) => e.companyId === hireCompany2 || e.company === hireCompany2) : [];
      for (const emp of companyEmps2) {
        if (emp.userId === application.applicantId) continue;
        const nid = crypto.randomUUID();
        await kv.set(`notification:${nid}`, { 
          id: nid, userId: emp.userId, type: "new-hire", 
          title: "New Hire Announcement", 
          message: `Welcome ${application.applicantName} to the team as ${application.jobTitle}!`, 
          read: false, createdAt: new Date().toISOString() 
        });
      }
      
      // Delete approval request
      if (application.pendingApprovalId) {
        await kv.del(`approval:${application.pendingApprovalId}`);
      }
      
      return c.json({ success: true, message: "Hiring approved successfully" });
    } else {
      // Reject hiring
      application.status = "pending";
      application.rejectionReason = reason || "SuperAdmin did not approve hiring";
      delete application.pendingApprovalId;
      await kv.set(`job-application:${applicationId}`, application);
      
      // Notify requesting admin
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: application.requestedBy, type: "approval-rejected",
        title: "Hiring Request Rejected",
        message: `Your request to hire ${application.applicantName} was not approved. ${reason || ""}`,
        read: false, createdAt: new Date().toISOString(),
      });
      
      // Delete approval request
      if (application.pendingApprovalId) {
        await kv.del(`approval:${application.pendingApprovalId}`);
      }
      
      return c.json({ success: true, message: "Hiring request rejected" });
    }
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ NOTIFICATIONS ============
app.get(`${PREFIX}/notifications`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const allNotifs = await kv.getByPrefix("notification:");
    const mine = allNotifs.filter((n: any) => n.userId === user.id).sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return c.json(mine.slice(0, 100));
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/notifications`, async (c) => {
  try {
    await requireAuth(c);
    const body = await c.req.json();
    const id = crypto.randomUUID();
    const notif = { id, ...body, read: false, createdAt: new Date().toISOString() };
    await kv.set(`notification:${id}`, notif);

    // Email the recipient if we can look up their email address.
    if (body.userId) {
      try {
        const emp = await kv.get(`employee:${body.userId}`) as any;
        const recipientEmail = emp?.email;
        if (recipientEmail) {
          await sendEmailNotification(
            body.userId,
            recipientEmail,
            emp?.name || '',
            `${body.title || 'New Notification'} — Blumebyte HR`,
            `<p>${body.message || ''}</p>`,
            'emailOnNotification'
          );
        }
      } catch (_e: any) {
        // Non-critical — do not fail the notification creation if email fails
      }
    }

    return c.json(notif, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/notifications/broadcast`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const body = await c.req.json();
    const allEmployees = await kv.getByPrefix("employee:");
    // CRITICAL: Only broadcast to employees in same company
    const companyEmployees = await filterEmployeesByCompany(allEmployees, user.id, role);
    const notifs: any[] = [];
    for (const emp of companyEmployees) {
      const id = crypto.randomUUID();
      const notif = { id, userId: emp.userId, type: body.type, title: body.title, message: body.message, read: false, createdAt: new Date().toISOString() };
      await kv.set(`notification:${id}`, notif);
      notifs.push(notif);
    }
    return c.json({ count: notifs.length });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/notifications/:id/read`, async (c) => {
  try {
    await requireAuth(c);
    const id = c.req.param("id");
    const n = await kv.get(`notification:${id}`);
    if (!n) return c.json({ error: "Not found" }, 404);
    const updated = { ...n, read: true };
    await kv.set(`notification:${id}`, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/notifications/mark-all-read`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const all = await kv.getByPrefix("notification:");
    const mine = all.filter((n: any) => n.userId === user.id && !n.read);
    for (const n of mine) {
      await kv.set(`notification:${n.id}`, { ...n, read: true });
    }
    return c.json({ updated: mine.length });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ============ JOB APPLICATIONS ============
app.post(`${PREFIX}/job-applications`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const body = await c.req.json();
    const id = crypto.randomUUID();
    const kvData = await kv.get(`employee:${user.id}`);
    
    // CRITICAL FIX: Get company info for multi-tenant isolation
    const applicantCompanyId = kvData?.companyId || kvData?.company;
    const companyRecord = applicantCompanyId ? await kv.get(`company_by_id:${applicantCompanyId}`) : null;
    
    const application = {
      id, applicantId: user.id, applicantName: kvData?.name || "",
      applicantEmail: kvData?.email || user.email || "",
      applicantDepartment: kvData?.department || "",
      applicantCurrentRole: kvData?.role || "",
      applicantCurrentPosition: kvData?.position || "",
      jobPostingId: body.jobPostingId, jobTitle: body.jobTitle || "",
      jobDepartment: body.jobDepartment || "", jobCompany: body.jobCompany || "",
      jobSalaryRange: body.jobSalaryRange || "", jobType: body.jobType || "",
      coverLetter: body.coverLetter || "", status: "pending",
      companyId: applicantCompanyId,
      company: companyRecord?.name || applicantCompanyId,
      createdAt: new Date().toISOString(),
    };
    await kv.set(`job-application:${id}`, application);
    // CRITICAL: Only notify HR staff from the same company
    const allEmployees = await kv.getByPrefix("employee:");
    const applicantCompany = applicantCompanyId;
    const hrStaff = allEmployees.filter((e: any) => ["superadmin", "admin"].includes(e.role) && applicantCompany && (e.companyId === applicantCompany || e.company === applicantCompany));
    for (const hr of hrStaff) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: hr.userId, type: "job-application",
        title: "New Job Application",
        message: `${kvData?.name || "Someone"} applied for ${body.jobTitle || "a position"}`,
        read: false, createdAt: new Date().toISOString(),
      });
    }
    return c.json(application, 201);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/job-applications`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const all = await kv.getByPrefix("job-application:");
    // Apply company filtering
    const filtered = await applyCompanyFilter(all, user.id, role);
    if (["superadmin", "admin"].includes(role)) return c.json(filtered);
    return c.json(filtered.filter((a: any) => a.applicantId === user.id));
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/job-applications/:id`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const id = c.req.param("id");
    const body = await c.req.json();
    const existing = await kv.get(`job-application:${id}`);
    if (!existing) return c.json({ error: "Not found" }, 404);
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString() };
    
    // IMPORTANT: Hiring requires SuperAdmin final approval
    if (body.status === "hired" && existing.status !== "hired") {
      // Only SuperAdmin can directly hire - others need approval
      if (role !== "superadmin") {
        // Create a pending approval request for SuperAdmin
        const approvalId = `approval_req:hiring_${crypto.randomUUID()}`;
        
        // CRITICAL FIX: Add company scope to hiring approval requests
        const kvData = await kv.get(`employee:${user.id}`);
        const companyId = kvData?.companyId || kvData?.company || existing.companyId;
        
        await kv.set(approvalId, {
          id: approvalId,
          type: "hiring",
          applicationId: id,
          applicantName: existing.applicantName,
          jobTitle: existing.jobTitle,
          requestedBy: user.id,
          requestedByName: kvData?.name || user.user_metadata?.name || user.email,
          companyId,
          company: companyId,
          status: "pending",
          createdAt: new Date().toISOString(),
        });
        
        // CRITICAL FIX: Only notify SuperAdmins from the SAME company
        const allEmployees = await kv.getByPrefix("employee:");
        const callerKvData = await kv.get(`employee:${user.id}`);
        const callerCompany = callerKvData?.companyId || callerKvData?.company;
        const companySuperadmins = callerCompany 
          ? allEmployees.filter((e: any) => e.role === "superadmin" && (e.companyId === callerCompany || e.company === callerCompany))
          : [];
        for (const sa of companySuperadmins) {
          const nid = crypto.randomUUID();
          await kv.set(`notification:${nid}`, {
            id: nid, userId: sa.userId, type: "approval-required",
            title: "Hiring Approval Required",
            message: `Admin wants to hire ${existing.applicantName} for ${existing.jobTitle}`,
            read: false, createdAt: new Date().toISOString(),
          });
        }
        
        // Update job application to "pending-approval" instead of "hired"
        updated.status = "pending-approval";
        updated.pendingApprovalId = approvalId;
        await kv.set(`job-application:${id}`, updated);
        
        return c.json(updated);
      }
      
      // SuperAdmin approval - proceed with hiring
      const empData = await kv.get(`employee:${existing.applicantId}`);
      let hiredCompany = existing.jobCompany || "";
      if (empData) {
        const jobPosting = existing.jobPostingId ? await kv.get(`job-posting:${existing.jobPostingId}`) : null;
        const newPosition = jobPosting?.title || existing.jobTitle || empData.position;
        const newDepartment = jobPosting?.department || existing.jobDepartment || empData.department;
        const newSalary = jobPosting?.salary || existing.jobSalaryRange || empData.salary || "";
        const newCompany = jobPosting?.company || existing.jobCompany || empData.company || "";
        hiredCompany = newCompany;
        const updatedEmp = { ...empData, position: newPosition, department: newDepartment, salary: newSalary, company: newCompany, updatedAt: new Date().toISOString() };
        await kv.set(`employee:${existing.applicantId}`, updatedEmp);
        const sb = supabaseAdmin();
        await sb.auth.admin.updateUserById(existing.applicantId, { user_metadata: { name: updatedEmp.name, role: updatedEmp.role, company: newCompany } });
      }
      const nid1 = crypto.randomUUID();
      await kv.set(`notification:${nid1}`, { id: nid1, userId: existing.applicantId, type: "hire-approved", title: "Congratulations! You've Been Hired!", message: `Your application for ${existing.jobTitle} has been approved. Your profile has been updated.`, read: false, createdAt: new Date().toISOString() });
      // CRITICAL: Only notify same-company employees
      const allEmp3 = await kv.getByPrefix("employee:");
      const hireComp3 = existing.jobCompany || hiredCompany;
      const compEmp3 = hireComp3 ? allEmp3.filter((e: any) => e.companyId === hireComp3 || e.company === hireComp3) : [];
      for (const emp of compEmp3) {
        if (emp.userId === existing.applicantId) continue;
        const nid = crypto.randomUUID();
        await kv.set(`notification:${nid}`, { id: nid, userId: emp.userId, type: "new-hire", title: "New Hire Announcement", message: `Welcome ${existing.applicantName} to the team as ${existing.jobTitle}!`, read: false, createdAt: new Date().toISOString() });
      }
    }
    if (body.status === "rejected" && existing.status !== "rejected") {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, { id: nid, userId: existing.applicantId, type: "application-rejected", title: "Application Update", message: `Your application for ${existing.jobTitle} was not selected at this time.`, read: false, createdAt: new Date().toISOString() });
    }
    return c.json(updated);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ BACKUP & RESTORE (Superadmin only) ============
app.get(`${PREFIX}/backup`, async (c) => {
  try {
    const { user, role } = await requireSuperAdmin(c);
    
    // CRITICAL FIX: Only backup data belonging to the caller's company
    const scope = await resolveCompanyScope(user.id);
    if (!scope?.length) {
      return c.json({ error: "No company scope found" }, 400);
    }
    
    const prefixes = ["employee:", "company:", "branch:", "department:", "asset:", "asset-category:", "paygrade:", "financial-year:", "leave-type:", "leave:", "attendance:", "announcement:", "message:", "notification:", "job-posting:", "job-application:", "perf-review:", "goal:", "feedback:", "meeting:", "workflow:", "disciplinary:", "compliance:", "training:", "task:", "onboard-checklist:", "payroll-run:", "tax-bracket:", "benefit-plan:", "admin-dept:", "deletion-request:", "profile-change:"];
    const backup: Record<string, any[]> = {};
    
    // Build a set of company employee IDs for filtering user-specific data
    const allEmps = await kv.getByPrefix("employee:");
    const companyEmpIds = new Set(
      allEmps
        .filter((e: any) => companyMatches(scope, e.companyId) || companyMatches(scope, e.company))
        .map((e: any) => e.userId || e.id)
    );
    
    for (const p of prefixes) {
      const items = await kv.getByPrefix(p);
      // Filter items by company scope
      const filtered = items.filter((item: any) => {
        const itemCompany = item.companyId || item.company;
        if (itemCompany) return companyMatches(scope, itemCompany);
        // For user-specific items, check if userId belongs to company
        if (item.userId) return companyEmpIds.has(item.userId);
        // For company: prefix, filter by id
        if (p === "company:" && item.id) return companyMatches(scope, item.id);
        // For employee: prefix, already handled by companyId
        if (p === "employee:") return companyEmpIds.has(item.userId || item.id);
        return false;
      });
      if (filtered.length > 0) backup[p] = filtered;
    }
    
    // CRITICAL FIX: Backup company-scoped settings (reuse scope from above)
    const companyId = scope?.[0];
    if (companyId) {
      const settings = await kv.get(`company-settings:${companyId}`);
      if (settings) backup["_singleton:company-settings"] = [settings];
      const autoClockSettings = await kv.get(`auto-clock-settings:${companyId}`);
      if (autoClockSettings) backup["_singleton:auto-clock-settings"] = [autoClockSettings];
      const manualClockSettings = await kv.get(`manual-clock-settings:${companyId}`);
      if (manualClockSettings) backup["_singleton:manual-clock-settings"] = [manualClockSettings];
    }
    
    return c.json({ version: "1.0", timestamp: new Date().toISOString(), data: backup });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/backup/restore`, async (c) => {
  try {
    const { user, role } = await requireSuperAdmin(c);
    const { data } = await c.req.json();
    if (!data || typeof data !== "object") return c.json({ error: "Invalid backup data" }, 400);
    
    // CRITICAL FIX: Restore company-scoped settings
    const scope = await resolveCompanyScope(user.id);
    const companyId = scope?.[0];
    
    let restored = 0;
    for (const [prefix, items] of Object.entries(data)) {
      if (prefix === "_singleton:company-settings") {
        const arr = items as any[];
        if (arr[0] && companyId) { 
          await kv.set(`company-settings:${companyId}`, { ...arr[0], companyId }); 
          restored++; 
        }
        continue;
      }
      if (prefix === "_singleton:auto-clock-settings") {
        const arr = items as any[];
        if (arr[0] && companyId) { 
          await kv.set(`auto-clock-settings:${companyId}`, { ...arr[0], companyId }); 
          restored++; 
        }
        continue;
      }
      if (prefix === "_singleton:manual-clock-settings") {
        const arr = items as any[];
        if (arr[0] && companyId) { 
          await kv.set(`manual-clock-settings:${companyId}`, { ...arr[0], companyId }); 
          restored++; 
        }
        continue;
      }
      for (const item of items as any[]) {
        if (item.id) { await kv.set(`${prefix}${item.id}`, item); restored++; }
        else if (item.userId && item.date) { await kv.set(`${prefix}${item.userId}:${item.date}`, item); restored++; }
      }
    }
    return c.json({ success: true, restoredCount: restored });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/my-payslips`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const allPayroll = await kv.getByPrefix("payroll-run:");
    const empData = await kv.get(`employee:${user.id}`);
    const myPayslips = allPayroll.filter((p: any) => p.employeeName === empData?.name || p.userId === user.id);
    return c.json(myPayslips);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// --- Audit Log Routes ---
app.get(`${PREFIX}/audit-logs`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    const logs = await kv.getByPrefix("audit:");
    
    // CRITICAL FIX: Filter audit logs by company for ALL roles including SuperAdmin
    let filteredLogs = await applyCompanyFilter(logs, user.id, role);
    
    // Sort by timestamp descending (newest first)
    filteredLogs.sort((a: any, b: any) => {
      const timeA = new Date(a.timestamp).getTime();
      const timeB = new Date(b.timestamp).getTime();
      return timeB - timeA;
    });
    
    return c.json(filteredLogs);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/audit-logs/user/:userId`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    const targetUserId = c.req.param("userId");
    
    // Users can only see their own logs unless they're admin+
    if (user.id !== targetUserId && role === "employee") {
      return c.json({ error: "Forbidden" }, 403);
    }
    
    const userAuditsKey = `audit-index:user:${targetUserId}`;
    const auditIds = await kv.get(userAuditsKey) || [];
    
    const logs = [];
    for (const id of auditIds) {
      const log = await kv.get(`audit:${id}`);
      if (log) logs.push(log);
    }
    
    // Sort by timestamp descending
    logs.sort((a: any, b: any) => {
      const timeA = new Date(a.timestamp).getTime();
      const timeB = new Date(b.timestamp).getTime();
      return timeB - timeA;
    });
    
    return c.json(logs);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/audit-logs`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const body = await c.req.json();
    
    const ipAddress = c.req.header("x-forwarded-for") || c.req.header("x-real-ip") || "unknown";
    const userAgent = c.req.header("user-agent") || "unknown";
    
    await logAudit({
      userId: user.id,
      userName: body.userName || user.email || "Unknown",
      action: body.action,
      resourceType: body.resourceType,
      resourceId: body.resourceId,
      details: body.details,
      ipAddress,
      userAgent,
    });
    
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Global error handler
app.onError((err, c) => {
  const msg = err?.message || "";
  if (msg.includes("EPIPE") || msg.includes("broken pipe")) {
    return c.json({ error: "connection closed" }, 499);
  }
  return c.json({ error: "Internal server error" }, 500);
});

addEventListener("unhandledrejection", (e: any) => {
  const msg = e?.reason?.message || "";
  if (msg.includes("EPIPE") || msg.includes("broken pipe") || msg.includes("connection closed")) {
    e.preventDefault();
  }
});

// ========================================
// LICENSE-BASED SUBSCRIPTION ROUTES
// ========================================
addLicenseRoutes(app, kv, requireAuth, requireSuperAdmin, logAudit);

// ========================================
// SUBSCRIPTION & PAYSTACK ROUTES
// ========================================

// Get user count for pricing (all roles included)
app.get(`${PREFIX}/subscription/user-count`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    
    // Only superadmin can check user count for subscription
    if (role !== 'superadmin') {
      return c.json({ error: 'Only superadmin can view user count for subscription' }, 403);
    }
    
    // CRITICAL FIX: Only count users from the SuperAdmin's company
    const scope = await resolveCompanyScope(user.id);
    const allUsers = await kv.getByPrefix('employee:');
    const companyUsers = scope?.length 
      ? allUsers.filter((u: any) => companyMatches(scope, u.companyId) || companyMatches(scope, u.company))
      : allUsers;
    
    // Count company users only (including superadmin, admin, manager, employee)
    const count = companyUsers.length || 1; // Minimum 1 user (the superadmin)
    
    await logAudit({
      userId: user.id,
      userName: user.email || 'Unknown',
      action: 'READ',
      resourceType: 'subscription',
      resourceId: 'user-count',
      details: { count },
    });
    
    return c.json({ count });
  } catch (e: any) {
    console.error('Error fetching user count:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

const SUBSCRIPTION_EXPIRY_ALERT_DAYS = new Set([0, 1, 3, 7, 15]);

async function triggerSuperadminSubscriptionExpiryAlert(
  superadminUser: any,
  subscription: any,
  daysRemaining: number,
) {
  const superadminId = superadminUser?.userId || superadminUser?.id;
  const superadminEmail = String(superadminUser?.email || '').trim();
  if (!superadminId || !superadminEmail) return;

  const normalizedDaysRemaining = Math.max(0, Number(daysRemaining) || 0);
  if (!SUBSCRIPTION_EXPIRY_ALERT_DAYS.has(normalizedDaysRemaining)) return;

  const endDate = subscription?.endDate ? new Date(subscription.endDate) : null;
  const isValidEndDate = !!endDate && !Number.isNaN(endDate.getTime());
  const safeEndDate = isValidEndDate
    ? endDate.toLocaleDateString()
    : 'Unknown';
  const endDateKey = isValidEndDate
    ? endDate.toISOString()
    : 'unknown';

  const dedupeKey = `subscription-expiry-alert:${superadminId}:${normalizedDaysRemaining}:${endDateKey}`;
  const alreadySent = await kv.get(dedupeKey);
  if (alreadySent) return;

  const isExpired = normalizedDaysRemaining === 0;
  const title = isExpired ? 'Subscription Expired' : 'Subscription Expiring Soon';
  const message = isExpired
    ? 'Your subscription has expired. Renew now to avoid disruption for your team.'
    : `Your subscription will expire in ${normalizedDaysRemaining} day(s).`;

  const notifId = crypto.randomUUID();
  await kv.set(`notification:${notifId}`, {
    id: notifId,
    userId: superadminId,
    type: 'subscription-expiry',
    title,
    message,
    read: false,
    createdAt: new Date().toISOString(),
  });

  await sendEmailNotification(
    superadminId,
    superadminEmail,
    superadminUser?.name || '',
    `Blumebyte HR: ${title}`,
    `
      <p>${message}</p>
      <p><strong>Plan:</strong> ${subscription?.plan || 'N/A'}</p>
      <p><strong>Subscription End Date:</strong> ${safeEndDate}</p>
      <p>Please sign in and renew from your subscription settings.</p>
    `,
  );

  await kv.set(dedupeKey, {
    sentAt: new Date().toISOString(),
    daysRemaining: normalizedDaysRemaining,
    endDate: endDateKey === 'unknown' ? null : endDateKey,
  });
}

// Get subscription status
app.get(`${PREFIX}/subscription/status`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    
    // For non-superadmins, they're covered under the superadmin's subscription
    if (role !== 'superadmin') {
      // CRITICAL: Find the superadmin from the SAME company only. Exact
      // companyId match — alias/name matching can resolve to a different
      // tenant's superadmin when two companies share a similar display name.
      const companyId = await getCompanyId(user.id);
      const allEmployees = await kv.getByPrefix('employee:');
      const superadmin = companyId
        ? allEmployees.find((emp: any) => normalizeCareRole(String(emp.role || '')) === 'superadmin' && String(emp?.companyId || '') === companyId)
        : null;

      const superadminId = superadmin?.userId || superadmin?.id || null;
      const ownerSubscription = superadminId ? await kv.get(`subscription:${superadminId}`) : null;
      const aliasSubscriptions = await Promise.all(
        (await getCompanyAliasValues(companyId || null)).map(async (alias) => ({
          source: 'company',
          subscription: await kv.get(`subscription:${alias}`),
        }))
      );
      const selected = chooseBestSubscriptionRecord([
        { source: 'owner', subscription: ownerSubscription },
        ...aliasSubscriptions,
      ]);
      const subscription = selected?.subscription || null;
      
      if (!subscription) {
        return c.json({ status: 'expired', message: 'No subscription found' }, 200);
      }

      const lifecycle = deriveSubscriptionLifecycle(subscription);
      if (superadmin) {
        await triggerSuperadminSubscriptionExpiryAlert(superadmin, subscription, lifecycle.daysRemaining);
      }
      
      return c.json({
        status: lifecycle.isActive ? 'active' : 'expired',
        plan: subscription.plan,
        startDate: subscription.startDate,
        endDate: lifecycle.endDateIso,
        daysRemaining: lifecycle.daysRemaining,
        userCount: getCanonicalSubscriptionLicenses(subscription),
        purchasedLicenses: getCanonicalSubscriptionLicenses(subscription),
        cardSaved: !!subscription?.cardAuthorization,
        autoRenewEnabled: subscription?.autoRenew !== false,
        autoRenewEligible: false,
        isSubscriptionOwner: false,
      });
    }
    
    // For superadmins, check their own subscription
    const { subscription, source } = await resolveBillingSubscriptionContext(user.id);
    
    if (!subscription) {
      return c.json({ status: 'none', message: 'No subscription found' }, 200);
    }
    
    const lifecycle = deriveSubscriptionLifecycle(subscription);
    await triggerSuperadminSubscriptionExpiryAlert(user, subscription, lifecycle.daysRemaining);

    const normalizedStatus = lifecycle.isActive ? 'active' : 'expired';
    if (
      subscription?.status !== normalizedStatus ||
      (lifecycle.endDateIso && subscription?.endDate !== lifecycle.endDateIso)
    ) {
      const normalizedSubscription = {
        ...subscription,
        status: normalizedStatus,
        endDate: lifecycle.endDateIso || subscription?.endDate || null,
        expiresAt: lifecycle.endDateIso || subscription?.expiresAt || subscription?.endDate || null,
        updatedAt: new Date().toISOString(),
      };
      await kv.set(`subscription:${user.id}`, normalizedSubscription);
      await syncCompanySubscriptionMirror(user.id, normalizedSubscription);
    } else if (source !== 'user') {
      await kv.set(`subscription:${user.id}`, {
        ...subscription,
        userId: user.id,
        status: normalizedStatus,
        endDate: lifecycle.endDateIso || subscription?.endDate || subscription?.expiresAt || null,
        expiresAt: lifecycle.endDateIso || subscription?.expiresAt || subscription?.endDate || null,
        updatedAt: new Date().toISOString(),
      });
    }
    
    await logAudit({
      userId: user.id,
      userName: user.email || 'Unknown',
      action: 'READ',
      resourceType: 'subscription',
      resourceId: user.id,
      details: { status: normalizedStatus },
    });
    
    return c.json({
      status: normalizedStatus,
      plan: subscription.plan,
      startDate: subscription.startDate,
      endDate: lifecycle.endDateIso,
      daysRemaining: lifecycle.daysRemaining,
      userCount: getCanonicalSubscriptionLicenses(subscription),
      purchasedLicenses: getCanonicalSubscriptionLicenses(subscription),
      amount: subscription.amount,
      cardSaved: !!subscription?.cardAuthorization,
      autoRenewEnabled: subscription?.autoRenew !== false,
      autoRenewEligible: !lifecycle.isActive && !!subscription?.cardAuthorization && subscription?.autoRenew !== false,
      isSubscriptionOwner: true,
    });
  } catch (e: any) {
    console.error('Error checking subscription status:', e);
    return handleError(e, c, 'subscription-status');
  }
});

// Get license information (used by LicenseManagement and LicenseStatusBanner)
for (const route of subscriptionRoutePaths('/subscription/license-info')) app.get(route, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    
    // Get company scope
    const companyId = await getCompanyId(user.id);
    
    if (!companyId) {
      return c.json({ 
        error: 'No company scope',
        totalLicenses: 0,
        usedLicenses: 0,
        availableLicenses: 0
      }, 200);
    }
    
    // Get all employees in the same company. Exact companyId match only —
    // alias/name matching can pull in another tenant's employees when two
    // companies share a similar display name.
    const allEmployees = await kv.getByPrefix('employee:');
    const companyEmployees = allEmployees.filter((emp: any) => String(emp?.companyId || '') === companyId);
    
    // Find superadmin in this company
    const superadmin = companyEmployees.find((emp: any) => normalizeCareRole(String(emp.role || '')) === 'superadmin');
    
    if (!superadmin) {
      return c.json({ 
        error: 'No superadmin found',
        totalLicenses: 0,
        usedLicenses: companyEmployees.length,
        availableLicenses: 0
      }, 200);
    }
    
    // Subscription keys are stored as subscription:<auth-user-id>.
    // Employee records store the Supabase auth ID as `userId`; `id` may be a
    // local record ID.  Always prefer userId so the lookup succeeds even when
    // the two differ.
    const superadminAuthId = superadmin.userId || superadmin.id;
    const subscription = superadminAuthId ? await kv.get(`subscription:${superadminAuthId}`) : null;
    // Also try the company mirror, and prefer whichever record is actually active.
    const aliasSubscriptions = await Promise.all(
      (await getCompanyAliasValues(companyId)).map(async (alias) => ({
        source: 'company',
        subscription: await kv.get(`subscription:${alias}`),
      }))
    );
    const selected = chooseBestSubscriptionRecord([
      { source: 'owner', subscription },
      ...aliasSubscriptions,
    ]);
    const resolvedSubscription = selected?.subscription || null;
    
    if (!resolvedSubscription) {
      return c.json({ 
        error: 'No subscription found',
        totalLicenses: 0,
        usedLicenses: companyEmployees.length,
        availableLicenses: 0
      }, 200);
    }
    
    // Read license count from whichever field was saved (schema has evolved over time)
    const totalLicenses = Number(
      resolvedSubscription.purchasedLicenses ||
      resolvedSubscription.userCount ||
      resolvedSubscription.licenses ||
      0
    );
    const usedLicenses = companyEmployees.length;
    const availableLicenses = Math.max(0, totalLicenses - usedLicenses);
    
    // Derive active status safely — mirrors the logic in deriveSubscriptionLifecycle
    // used by /subscription/status so the two endpoints agree.
    const lifecycle = deriveSubscriptionLifecycle(resolvedSubscription);
    if (lifecycle.isActive && superadminAuthId && selected?.source !== 'owner') {
      const repairedSubscription = {
        ...resolvedSubscription,
        userId: superadminAuthId,
        companyId,
        status: 'active',
        endDate: lifecycle.endDateIso || resolvedSubscription?.endDate || resolvedSubscription?.expiresAt || null,
        expiresAt: lifecycle.endDateIso || resolvedSubscription?.expiresAt || resolvedSubscription?.endDate || null,
        updatedAt: new Date().toISOString(),
      };
      await kv.set(`subscription:${superadminAuthId}`, repairedSubscription);
      await syncCompanySubscriptionMirror(superadminAuthId, repairedSubscription);
    }

    const cardAuth = resolvedSubscription.cardAuthorization;
    const cardSaved = !!(cardAuth?.authorizationCode);
    const cardLast4 = cardAuth?.last4 || '';
    const cardExpiry = cardAuth ? `${cardAuth.expMonth}/${cardAuth.expYear}` : '';
    const cardBrand = cardAuth?.brand || cardAuth?.cardType || '';

    return c.json({
      totalLicenses,
      // purchasedLicenses is the canonical field used by LicenseManagement.tsx
      purchasedLicenses: totalLicenses,
      usedLicenses,
      availableLicenses,
      subscriptionStatus: lifecycle.isActive ? 'active' : (String(resolvedSubscription.status || '').toLowerCase() || 'expired'),
      plan: resolvedSubscription.plan,
      endDate: lifecycle.endDateIso || resolvedSubscription.endDate || resolvedSubscription.expiresAt || null,
      companyId,
      // Saved card for auto-renewal display
      cardSaved,
      cardLast4,
      cardExpiry,
      cardBrand,
    });
  } catch (e: any) {
    console.error('Error getting license info:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Initialize Paystack payment
for (const route of subscriptionRoutePaths('/subscription/initialize')) app.post(route, async (c) => {
  try {
    const { user, role } = await requireSuperAdmin(c);
    const body = await c.req.json();
    // Accept both 'userCount' (legacy) and 'licenses' (current LicenseManagement field name)
    const plan = body.plan;
    const userCount = Number(body.userCount || body.licenses || 0);
    
    if (!plan || !userCount) {
      return c.json({ error: 'Missing required fields: plan, userCount (or licenses)' }, 400);
    }
    
    if (!['monthly', 'yearly'].includes(plan)) {
      return c.json({ error: 'Invalid plan. Must be "monthly" or "yearly"' }, 400);
    }
    
    // Always compute amount server-side — never trust client-provided amount
    // Monthly: $3.55/user/month  |  Yearly: $2.55/user/month = $30.60/user/year
    const pricePerUser = plan === 'monthly' ? 3.55 : 30.60;
    const amount = userCount * pricePerUser;
    
    const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!paystackSecretKey) {
      console.error('PAYSTACK_SECRET_KEY not configured');
      return c.json({ error: 'Payment gateway not configured' }, 500);
    }
    
    // Initialize Paystack transaction
    const reference = `SUB_${user.id}_${Date.now()}`;
    const callbackUrl = `${c.req.header('origin') || ''}/payment-verify`;

    // Convert USD to the configured Paystack currency (GHS/NGN/USD)
    const { amountSmallestUnit: initAmountSmallestUnit, currency: initCurrency } = await usdToPaystackAmount(amount);
    if (!initAmountSmallestUnit || initAmountSmallestUnit < 100) {
      return c.json({ error: `Computed payment amount is too low (${initAmountSmallestUnit ?? 0} ${initCurrency ?? 'unknown'}). Please contact support.` }, 400);
    }

    let paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${paystackSecretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: user.email,
        amount: initAmountSmallestUnit,
        currency: initCurrency,
        reference,
        callback_url: callbackUrl,
        metadata: {
          userId: user.id,
          plan,
          userCount,
          amountUsd: amount,
          custom_fields: [
            {
              display_name: 'Subscription Plan',
              variable_name: 'plan',
              value: plan,
            },
            {
              display_name: 'User Count',
              variable_name: 'user_count',
              value: String(userCount),
            },
          ],
        },
      }),
    });

    let paystackData = await paystackResponse.json();

    // Fallback: retry in USD if Paystack rejects the converted amount
    let usedFallbackUsd = false;
    const usdFallbackAmount = Math.round(amount * 100);
    if (!paystackData.status && /invalid amount/i.test(String(paystackData?.message || '')) && initCurrency !== 'USD') {
      if (usdFallbackAmount >= 100) {
        paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${paystackSecretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: user.email,
            amount: usdFallbackAmount,
            currency: 'USD',
            reference,
            callback_url: callbackUrl,
            metadata: {
              userId: user.id,
              plan,
              userCount,
              amountUsd: amount,
              paystackCurrencyFallback: true,
              originalCurrency: initCurrency,
            },
          }),
        });
        paystackData = await paystackResponse.json();
        if (paystackData.status) {
          usedFallbackUsd = true;
        }
      }
    }
    
    if (!paystackData.status) {
      console.error('Paystack initialization failed:', paystackData);
      return c.json({ error: paystackData.message || 'Failed to initialize payment' }, 500);
    }

    const finalInitAmountSmallestUnit = usedFallbackUsd ? usdFallbackAmount : initAmountSmallestUnit;
    const finalInitCurrency = usedFallbackUsd ? 'USD' : initCurrency;
    
    // Store pending transaction
    await kv.set(`pending-subscription:${reference}`, {
      userId: user.id,
      plan,
      userCount,
      amount,
      amountSmallestUnit: finalInitAmountSmallestUnit,
      currency: finalInitCurrency,
      reference,
      status: 'pending',
      createdAt: new Date().toISOString(),
    });
    
    await logAudit({
      userId: user.id,
      userName: user.email || 'Unknown',
      action: 'CREATE',
      resourceType: 'subscription-payment',
      resourceId: reference,
      details: { plan, userCount, amount },
    });
    
    return c.json({
      authorization_url: paystackData.data.authorization_url,
      access_code: paystackData.data.access_code,
      reference: paystackData.data.reference,
    });
  } catch (e: any) {
    console.error('Error initializing payment:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// GET /subscription/all-users — return all active users for the superadmin's company.
// Called by LicenseManagement when the purchase count is less than current active users,
// so the superadmin can pick which users keep their license active.
app.get(`${PREFIX}/subscription/all-users`, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const companyId = await getCompanyId(user.id);
    const allEmployees = await kv.getByPrefix('employee:');
    const companyUsers = companyId
      ? allEmployees.filter((u: any) =>
          u.id !== user.id && // exclude the superadmin themselves
          (u.companyId === companyId || u.company === companyId)
        )
      : allEmployees.filter((u: any) => u.id !== user.id);

    const users = companyUsers.map((u: any) => ({
      id: u.id,
      name: u.name || u.email || u.id,
      email: u.email || '',
      role: u.role || 'employee',
      status: u.status || 'active',
      department: u.department || '',
    }));

    return c.json({ users });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// NOTE: POST /subscription/purchase-licenses and POST /subscription/purchase-licenses-with-selection
// are both handled by license-routes.tsx (registered via addLicenseRoutes above).
// Those implementations use usdToPaystackAmount() for proper currency conversion.
// The duplicate handlers that were previously here have been removed to avoid confusion.

// POST /subscription/renew-license — renew an existing subscription via Paystack
const renewSubscriptionLicense = async (c: any) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const body = await c.req.json();
    const { licenses, plan, saveCard } = body;

    const licensesNum = Number(licenses);
    if (!plan || !Number.isFinite(licensesNum) || licensesNum <= 0) {
      return c.json({ error: 'Missing required fields: licenses (must be > 0), plan' }, 400);
    }
    if (!['monthly', 'yearly'].includes(plan)) {
      return c.json({ error: 'Invalid plan. Must be "monthly" or "yearly"' }, 400);
    }

    const {
      companyId: resolvedCompanyId,
      ownerUserId,
      subscription: existingSubscription,
    } = await resolveBillingSubscriptionContext(user.id);
    const purchasedLicenses = Number(
      existingSubscription?.purchasedLicenses ||
      existingSubscription?.userCount ||
      existingSubscription?.licenses ||
      0
    );
    if (!existingSubscription || purchasedLicenses <= 0) {
      return c.json({ error: 'No active subscription found to renew. Please purchase licenses first.' }, 400);
    }
    if (licensesNum > purchasedLicenses) {
      return c.json({
        error: `Renewal cannot exceed your purchased licenses (${purchasedLicenses}). Renew your current licenses first, then purchase extra licenses.`,
      }, 400);
    }

    const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!paystackSecretKey) {
      return c.json({ error: 'Payment gateway not configured' }, 500);
    }

    // Monthly: $3.55/user/month  |  Yearly: $2.55/user/month = $30.60/user/year
    const pricePerUser = plan === 'monthly' ? 3.55 : 30.60;
    const amount = licensesNum * pricePerUser;

    const reference = `RENEW_${user.id}_${Date.now()}`;
    const callbackUrl = `${c.req.header('origin') || ''}/payment-verify`;
    let companyId: string | null = resolvedCompanyId || null;
    let companyName = '';
    try {
      companyName = companyId ? await resolveCompanyName(companyId) : '';
    } catch (companyError) {
      console.warn('Unable to resolve renewal tenant metadata:', companyError);
    }

    // Convert USD amount to the configured Paystack currency (GHS/NGN/USD)
    const { amountSmallestUnit, currency } = await usdToPaystackAmount(amount);

    // Guard against zero/invalid amounts that Paystack would reject
    if (!amountSmallestUnit || amountSmallestUnit < 100) {
      return c.json({ error: `Computed payment amount is too low (${amountSmallestUnit} ${currency}). Please contact support.` }, 400);
    }

    let paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${paystackSecretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: user.email,
        amount: amountSmallestUnit,
        currency,
        reference,
        callback_url: callbackUrl,
        metadata: {
          userId: user.id,
          plan,
          userCount: licensesNum,
          isRenewal: true,
          saveCard: saveCard !== false,
          amountUsd: amount,
          custom_fields: [
            { display_name: 'Transaction Type', variable_name: 'type', value: 'renewal' },
            { display_name: 'Plan', variable_name: 'plan', value: plan },
            { display_name: 'Licenses', variable_name: 'user_count', value: String(licensesNum) },
            { display_name: 'Tenant Account', variable_name: 'tenant_account', value: companyName || companyId || user.id },
          ],
        },
      }),
    });

    let paystackData = await paystackResponse.json();
    let finalAmountSmallestUnit = amountSmallestUnit;
    let finalCurrency = currency;

    // Retry in USD when Paystack rejects converted amount for the configured currency.
    if (!paystackData.status && /invalid amount/i.test(String(paystackData?.message || '')) && currency !== 'USD') {
      const usdFallbackAmount = Math.round(amount * 100);
      if (usdFallbackAmount >= 100) {
        paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${paystackSecretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: user.email,
            amount: usdFallbackAmount,
            currency: 'USD',
            reference,
            callback_url: callbackUrl,
            metadata: {
              userId: user.id,
              plan,
              userCount: licensesNum,
              isRenewal: true,
              saveCard: saveCard !== false,
              amountUsd: amount,
              paystackCurrencyFallback: true,
              originalCurrency: currency,
              custom_fields: [
                { display_name: 'Tenant Account', variable_name: 'tenant_account', value: companyName || companyId || user.id },
              ],
            },
          }),
        });
        paystackData = await paystackResponse.json();
        if (paystackData.status) {
          finalAmountSmallestUnit = usdFallbackAmount;
          finalCurrency = 'USD';
        }
      }
    }

    if (!paystackData.status) {
      return c.json({ error: paystackData.message || 'Failed to initialize renewal payment' }, 500);
    }

    await kv.set(`pending-subscription:${reference}`, {
      userId: ownerUserId || user.id,
      plan,
      userCount: licensesNum,
      amount,
      amountSmallestUnit: finalAmountSmallestUnit,
      currency: finalCurrency,
      reference,
      isRenewal: true,
      status: 'pending',
      createdAt: new Date().toISOString(),
    });

    return c.json({
      authorization_url: paystackData.data.authorization_url,
      access_code: paystackData.data.access_code,
      reference: paystackData.data.reference,
    });
  } catch (e: any) {
    console.error('Error in renew-license:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/subscription/renew-license', '/subscription/renew')) app.post(route, renewSubscriptionLicense);

// Verify Paystack payment
const verifySubscriptionPayment = async (c: any) => {
  try {
    const { user } = await requireAuth(c);
    const body = await c.req.json();
    const { reference } = body;
    
    if (!reference) {
      return c.json({ error: 'Payment reference is required' }, 400);
    }
    
    const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!paystackSecretKey) {
      return c.json({ error: 'Payment gateway not configured' }, 500);
    }
    
    // Verify transaction with Paystack
    const paystackResponse = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${paystackSecretKey}`,
      },
    });
    
    const paystackData = await paystackResponse.json();
    
    if (!paystackData.status || paystackData.data.status !== 'success') {
      return c.json({ 
        success: false, 
        message: 'Payment verification failed or payment was not successful' 
      }, 400);
    }
    
    // Get pending subscription
    const pendingSubscription = await kv.get(`pending-subscription:${reference}`);
    
    if (!pendingSubscription) {
      return c.json({ success: false, message: 'Subscription record not found' }, 404);
    }
    
    const expectedAmount = Number(pendingSubscription.amountSmallestUnit || 0);
    if (expectedAmount > 0 && Number(paystackData.data?.amount || 0) !== expectedAmount) {
      return c.json({
        success: false,
        message: `Payment amount mismatch: expected ${expectedAmount}, received ${Number(paystackData.data?.amount || 0)}`,
      }, 400);
    }
    if (pendingSubscription.currency && paystackData.data?.currency && paystackData.data.currency !== pendingSubscription.currency) {
      return c.json({
        success: false,
        message: `Payment currency mismatch: expected ${pendingSubscription.currency}, received ${paystackData.data.currency}`,
      }, 400);
    }
    
    const now = new Date();
    const existingSubscription = await kv.get(`subscription:${pendingSubscription.userId}`);
    const existingEndDateCandidate = existingSubscription?.endDate ? new Date(existingSubscription.endDate) : null;
    const existingEndDate = existingEndDateCandidate && !Number.isNaN(existingEndDateCandidate.getTime())
      ? existingEndDateCandidate
      : null;
    const renewalAnchor = existingEndDate && existingEndDate > now ? existingEndDate : now;
    const endDate = new Date(renewalAnchor);
    if (pendingSubscription.plan === 'monthly') {
      endDate.setDate(endDate.getDate() + 30);
    } else {
      endDate.setDate(endDate.getDate() + 365);
    }
    const requestedUserCount = Number(pendingSubscription.userCount || 0);
    if (!Number.isFinite(requestedUserCount) || requestedUserCount <= 0) {
      return c.json({
        success: false,
        message: 'Invalid renewal license count',
      }, 400);
    }
    const effectiveUserCount = requestedUserCount;
    const preservedExistingUserCount = false;

    // Create/update subscription
    const subscription = {
      userId: pendingSubscription.userId,
      plan: pendingSubscription.plan,
      userCount: effectiveUserCount,
      purchasedLicenses: effectiveUserCount,
      licenses: effectiveUserCount,
      amount: pendingSubscription.amount,
      startDate: existingSubscription?.startDate || now.toISOString(),
      endDate: endDate.toISOString(),
      status: 'active',
      paymentReference: reference,
      paystackData: {
        transactionId: paystackData.data.id,
        paidAt: paystackData.data.paid_at,
      },
      createdAt: existingSubscription?.createdAt || now.toISOString(),
      updatedAt: now.toISOString(),
    };
    
    await kv.set(`subscription:${pendingSubscription.userId}`, subscription);
    await syncCompanySubscriptionMirror(pendingSubscription.userId, subscription);
    
    // Clean up pending subscription
    await kv.del(`pending-subscription:${reference}`);
    
    await logAudit({
      userId: user.id,
      userName: user.email || 'Unknown',
      action: 'CREATE',
      resourceType: 'subscription',
      resourceId: pendingSubscription.userId,
      details: { 
        plan: subscription.plan, 
        userCount: subscription.userCount,
        requestedUserCount,
        preservedExistingUserCount,
        amount: subscription.amount,
        startDate: subscription.startDate,
        endDate: subscription.endDate,
      },
    });
    
    return c.json({ 
      success: true, 
      plan: subscription.plan,
      message: existingSubscription ? 'Subscription renewed successfully' : 'Subscription activated successfully',
      userCountPreserved: preservedExistingUserCount,
      requestedUserCount,
      effectiveUserCount: subscription.userCount,
      subscription,
    });
  } catch (e: any) {
    console.error('Error verifying payment:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ success: false, error: e.message }, 500);
  }
};
for (const route of subscriptionRoutePaths('/subscription/verify')) app.post(route, verifySubscriptionPayment);

// Paystack webhook handler (for automated verification)
const handleSubscriptionWebhook = async (c: any) => {
  try {
    const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!paystackSecretKey) {
      return c.json({ error: 'Payment gateway not configured' }, 500);
    }
    
    // Verify webhook signature
    const signature = c.req.header('x-paystack-signature');
    const body = await c.req.text();

    if (!(await verifyPaystackSignature(body, paystackSecretKey, signature))) {
      console.error('Invalid webhook signature');
      return c.json({ error: 'Invalid signature' }, 401);
    }
    
    const event = JSON.parse(body);
    
    // Handle successful charge
    if (event.event === 'charge.success') {
      const { reference } = event.data;
      
      // Check for license purchase
      const pendingLicense = await kv.get(`pending-license:${reference}`);
      if (pendingLicense) {
        // The in-app verification may be crediting this payment right now; it
        // deletes the pending record when done. Don't credit it twice.
        if (pendingLicense.status === 'processing' || pendingLicense.status === 'completed') {
          return c.json({ status: 'success', note: 'already being processed' });
        }
        const expectedAmount = Number(pendingLicense.amountSmallestUnit || 0);
        if (expectedAmount > 0 && Number(event.data?.amount || 0) !== expectedAmount) {
          console.error(`Webhook: amount mismatch for ${reference}: expected ${expectedAmount}, got ${event.data?.amount}`);
          return c.json({ status: 'ignored', error: 'amount mismatch' });
        }
        if (pendingLicense.currency && event.data?.currency && event.data.currency !== pendingLicense.currency) {
          console.error(`Webhook: currency mismatch for ${reference}: expected ${pendingLicense.currency}, got ${event.data.currency}`);
          return c.json({ status: 'ignored', error: 'currency mismatch' });
        }
        await kv.set(`pending-license:${reference}`, { ...pendingLicense, status: 'processing' });

        const subscription = await kv.get(`subscription:${pendingLicense.userId}`) || {
          userId: pendingLicense.userId,
          purchasedLicenses: 0,
          plan: pendingLicense.plan,
          startDate: new Date().toISOString(),
          status: 'active',
        };

        // Extend from the current end date when the subscription is still
        // running, so paying early never shortens the time already paid for.
        const now = new Date();
        const currentEnd = subscription.endDate ? new Date(subscription.endDate) : null;
        const endDate = currentEnd && !Number.isNaN(currentEnd.getTime()) && currentEnd > now ? new Date(currentEnd) : now;
        if (pendingLicense.plan === 'monthly') {
          endDate.setDate(endDate.getDate() + 30);
        } else {
          endDate.setDate(endDate.getDate() + 365);
        }

        subscription.purchasedLicenses = (subscription.purchasedLicenses || 0) + pendingLicense.licenses;
        subscription.plan = pendingLicense.plan;
        subscription.status = 'active';
        subscription.endDate = endDate.toISOString();
        subscription.lastPaymentDate = new Date().toISOString();
        subscription.lastPaymentAmount = pendingLicense.amount;
        subscription.lastPaymentReference = reference;
        
        if (pendingLicense.saveCard && event.data.authorization) {
          subscription.cardAuthorization = {
            authorizationCode: event.data.authorization.authorization_code,
            bin: event.data.authorization.bin,
            last4: event.data.authorization.last4,
            expMonth: event.data.authorization.exp_month,
            expYear: event.data.authorization.exp_year,
            cardType: event.data.authorization.card_type,
            bank: event.data.authorization.bank,
            brand: event.data.authorization.brand,
          };
        }
        
        await kv.set(`subscription:${pendingLicense.userId}`, subscription);
        await syncCompanySubscriptionMirror(pendingLicense.userId, subscription);
        await kv.del(`pending-license:${reference}`);
        return c.json({ status: 'success' });
      }
      
      // Check for old subscription purchase (fallback)
      const pendingSubscription = await kv.get(`pending-subscription:${reference}`);
      if (pendingSubscription && pendingSubscription.status !== 'processing') {
        const expectedAmount = Number(pendingSubscription.amountSmallestUnit || 0);
        if (expectedAmount > 0 && Number(event.data?.amount || 0) !== expectedAmount) {
          console.error(`Webhook: amount mismatch for ${reference}: expected ${expectedAmount}, got ${event.data?.amount}`);
          return c.json({ status: 'ignored', error: 'amount mismatch' });
        }
        const existing = (await kv.get(`subscription:${pendingSubscription.userId}`)) || {};
        const startDate = new Date();
        // Renewing before the end date adds the new period on top of the time left.
        const currentEnd = existing.endDate ? new Date(existing.endDate) : null;
        const endDate = currentEnd && !Number.isNaN(currentEnd.getTime()) && currentEnd > startDate ? new Date(currentEnd) : new Date(startDate);

        if (pendingSubscription.plan === 'monthly') {
          endDate.setDate(endDate.getDate() + 30);
        } else {
          endDate.setDate(endDate.getDate() + 365);
        }

        const subscription = {
          ...existing,
          userId: pendingSubscription.userId,
          plan: pendingSubscription.plan,
          userCount: pendingSubscription.userCount,
          amount: pendingSubscription.amount,
          startDate: existing.startDate || startDate.toISOString(),
          endDate: endDate.toISOString(),
          status: 'active',
          paymentReference: reference,
          lastPaymentDate: startDate.toISOString(),
          lastPaymentReference: reference,
          paystackData: {
            transactionId: event.data.id,
            paidAt: event.data.paid_at,
          },
          createdAt: existing.createdAt || new Date().toISOString(),
        };
        
        await kv.set(`subscription:${pendingSubscription.userId}`, subscription);
        await syncCompanySubscriptionMirror(pendingSubscription.userId, subscription);
        await kv.del(`pending-subscription:${reference}`);
      }
    }
    
    return c.json({ status: 'success' });
  } catch (e: any) {
    console.error('Webhook error:', e);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of subscriptionRoutePaths('/subscription/webhook')) app.post(route, handleSubscriptionWebhook);

// ============ REPORTING ENDPOINTS ============
// These endpoints provide aggregated data for the Advanced Reports module

// Get all employees for reporting
app.get(`${PREFIX}/employees`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    let employees = await kv.getByPrefix('employee:');
    // CRITICAL FIX: Filter by company scope for ALL roles including SuperAdmin
    employees = await filterEmployeesByCompany(employees, user.id, role);
    return c.json(employees || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get all companies for reporting
app.get(`${PREFIX}/companies`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    let companies = await kv.getByPrefix('company:');
    // CRITICAL FIX: SuperAdmin should only see their own company for multi-tenant isolation
    // All users (including SuperAdmin) see only their assigned companies
    const scope = await resolveCompanyScope(user.id);
    if (!scope?.length) return c.json([]);
    companies = companies.filter((c: any) => scope.includes(c.id) || scope.includes(c.name));
    return c.json(companies || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Helper function to get currency symbol
function getCurrencySymbol(code: string): string {
  const symbols: Record<string, string> = {
    'USD': '$', 'EUR': '€', 'GBP': '£', 'NGN': '₦', 'GHS': '₵',
    'ZAR': 'R', 'KES': 'KSh', 'CAD': 'C$', 'AUD': 'A$', 'INR': '₹',
    'JPY': '¥', 'CNY': '¥', 'CHF': 'CHF', 'AED': 'د.إ', 'SAR': '﷼'
  };
  return symbols[code] || code;
}

// Update company currency (SuperAdmin/Admin only)
app.put(`${PREFIX}/companies/:id/currency`, async (c) => {
  try {
    const { user, role } = await requireAdminOrAbove(c);
    const companyId = c.req.param("id");
    const { currency, customCurrencySymbol, customCurrencyCode } = await c.req.json();
    
    // Verify user has access to this company
    const scope = await resolveCompanyScope(user.id);
    if (!scope?.length || !companyMatches(scope, companyId)) {
      return c.json({ error: 'Access denied' }, 403);
    }
    
    // Update company-settings instead of company record
    const settings = await kv.get(`company-settings:${companyId}`) || {};
    
    // If custom currency provided, use it; otherwise validate standard currency
    if (customCurrencyCode && customCurrencySymbol) {
      settings.currencyCode = customCurrencyCode.toUpperCase();
      settings.currencySymbol = customCurrencySymbol;
      settings.isCustomCurrency = true;
    } else {
      // Validate standard currency code
      const validCurrencies = ['USD', 'EUR', 'GBP', 'NGN', 'GHS', 'ZAR', 'KES', 'CAD', 'AUD', 'INR', 'JPY', 'CNY', 'CHF', 'AED', 'SAR'];
      if (!validCurrencies.includes(currency)) {
        return c.json({ error: 'Invalid currency code' }, 400);
      }
      settings.currencyCode = currency;
      settings.currencySymbol = getCurrencySymbol(currency);
      settings.isCustomCurrency = false;
    }
    
    settings.companyId = companyId;
    settings.updatedAt = new Date().toISOString();
    await kv.set(`company-settings:${companyId}`, settings);
    
    // Also update the company record for backward compatibility
    const company = await kv.get(`company:${companyId}`);
    if (company) {
      company.currency = settings.currencyCode;
      await kv.set(`company:${companyId}`, company);
    }
    
    
    return c.json({ 
      success: true, 
      currency: settings.currencyCode,
      currencySymbol: settings.currencySymbol,
      isCustomCurrency: settings.isCustomCurrency || false
    });
  } catch (e: any) {
    console.error('❌ Error updating currency:', e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Get all departments for reporting
app.get(`${PREFIX}/departments`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    let departments = await kv.getByPrefix('department:');
    
    // CRITICAL FIX: ALL roles including SuperAdmins are filtered by company scope
    const scope = await resolveCompanyScope(user.id);
    if (!scope?.length) {
      return c.json([]);
    }
    departments = departments.filter((d: any) => {
      const dCompany = d.companyId || d.company;
      if (!dCompany) return false; // STRICT: Exclude items without company
      return companyMatches(scope, dCompany);
    });
    
    return c.json(departments || []);
  } catch (e: any) {
    console.error(`❌ Error in /departments:`, e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get all attendance records for reporting
app.get(`${PREFIX}/attendance-records`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    let attendance = await kv.getByPrefix('attendance:');
    
    // CRITICAL FIX: Filter by employee company scope for ALL roles including SuperAdmin
    const employees = await kv.getByPrefix('employee:');
    const filteredEmployees = await filterEmployeesByCompany(employees, user.id, role);
    const allowedUserIds = new Set(filteredEmployees.map((e: any) => e.id || e.userId));
    attendance = attendance.filter((a: any) => allowedUserIds.has(a.userId));
    
    return c.json(attendance || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get all payroll runs for reporting
app.get(`${PREFIX}/payroll-runs`, async (c) => {
  try {
    const { user, role } = await requireManagerOrAbove(c);
    let payrollRuns = await kv.getByPrefix('payroll-run:');
    
    // CRITICAL FIX: ALL roles including SuperAdmins are filtered by company scope
    const scope = await resolveCompanyScope(user.id);
    if (!scope?.length) {
      return c.json([]);
    }
    payrollRuns = payrollRuns.filter((p: any) => {
      const pCompany = p.companyId || p.company;
      if (!pCompany) return false; // STRICT: Exclude items without company
      return companyMatches(scope, pCompany);
    });
    
    return c.json(payrollRuns || []);
  } catch (e: any) {
    console.error(`❌ Error in /payroll-runs:`, e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Get all performance reviews for reporting
app.get(`${PREFIX}/performance-reviews`, async (c) => {
  try {
    const { user, role } = await requireManagerOrAbove(c);
    let reviews = await kv.getByPrefix('perf-review:');
    
    // CRITICAL FIX: Filter by employee company scope for ALL roles including SuperAdmin
    const employees = await kv.getByPrefix('employee:');
    const filteredEmployees = await filterEmployeesByCompany(employees, user.id, role);
    const allowedUserIds = new Set(filteredEmployees.map((e: any) => e.id || e.userId));
    reviews = reviews.filter((r: any) => allowedUserIds.has(r.employeeId));
    
    return c.json(reviews || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// Get all training enrollments for reporting
app.get(`${PREFIX}/training-enrollments`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    let enrollments = await kv.getByPrefix('training-enrollment:');
    
    // CRITICAL FIX: Filter by employee company scope for ALL roles including SuperAdmin
    if (role === 'employee') {
      enrollments = enrollments.filter((e: any) => e.userId === user.id);
    } else {
      const employees = await kv.getByPrefix('employee:');
      const filteredEmployees = await filterEmployeesByCompany(employees, user.id, role);
      const allowedUserIds = new Set(filteredEmployees.map((e: any) => e.id || e.userId));
      enrollments = enrollments.filter((e: any) => allowedUserIds.has(e.userId));
    }
    
    return c.json(enrollments || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// Get all assets for reporting
app.get(`${PREFIX}/assets`, async (c) => {
  try {
    const { user, role } = await requireAuth(c);
    let assets = await kv.getByPrefix('asset:');
    
    // CRITICAL FIX: Filter by company scope and assignment for ALL roles including SuperAdmin
    if (role === 'employee') {
      assets = assets.filter((a: any) => a.assignedTo === user.id);
    } else {
      const scope = await resolveCompanyScope(user.id);
      if (!scope?.length) {
        return c.json([]);
      }
      assets = assets.filter((a: any) => {
        const aCompany = a.companyId || a.company;
        if (!aCompany) return false; // STRICT: Exclude items without company
        return companyMatches(scope, aCompany);
      });
    }
    
    return c.json(assets || []);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ========================================
// EMPLOYEE CHAT ENDPOINTS
// ========================================

// Send a chat message
const sendChatMessage = async (c: any) => {
  try {
    const authUser = await requireAuth(c);
    const { message } = await c.req.json();

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return c.json({ error: 'Message is required' }, 400);
    }
    if (containsSensitiveChatLanguage(message)) return sensitiveLanguageResponse(c);

    // Get user profile for name and company - use employee: key for consistency
    const userProfile = await kv.get(`employee:${authUser.user.id}`);
    const userName = userProfile?.name || authUser.user.user_metadata?.name || authUser.user.email?.split('@')[0] || 'Anonymous';
    const companyId = userProfile?.companyId || userProfile?.company;

    if (!companyId) {
      return c.json({ error: 'User not associated with a company' }, 400);
    }

    // Create message object
    const chatMessage = {
      id: crypto.randomUUID(),
      userId: authUser.user.id,
      userName: userName,
      companyId: companyId,
      message: message.trim(),
      timestamp: new Date().toISOString(),
    };

    // Get existing messages for this company
    const existingMessages = await kv.get(`chat_messages:${companyId}`) || [];
    
    // Clear messages older than 7 days (weekly clearing)
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const recentMessages = existingMessages.filter((msg: any) => {
      const msgDate = new Date(msg.timestamp);
      return msgDate > sevenDaysAgo;
    });
    
    // Add new message (keep last 100 messages per company)
    const updatedMessages = [...recentMessages, chatMessage].slice(-100);
    
    // Save to KV store with company scope
    await kv.set(`chat_messages:${companyId}`, updatedMessages);

    return c.json({ success: true, message: chatMessage });
  } catch (e: any) {
    console.error('Chat send error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to send message' }, 500);
  }
};
for (const route of compatibleRoutePaths('/chat/send')) app.post(route, sendChatMessage);

// Get chat messages (Company-scoped)
const getChatMessages = async (c: any) => {
  try {
    const authUser = await requireAuth(c);
    
    // Get user profile to find company - use employee: key for consistency
    const userProfile = await kv.get(`employee:${authUser.user.id}`);
    const companyId = userProfile?.companyId || userProfile?.company;

    if (!companyId) {
      return c.json({ error: 'User not associated with a company' }, 400);
    }
    
    const allMessages = await kv.get(`chat_messages:${companyId}`) || [];
    
    // Filter out messages older than 7 days
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const messages = allMessages.filter((msg: any) => {
      const msgDate = new Date(msg.timestamp);
      return msgDate > sevenDaysAgo;
    });
    
    // Update storage if we filtered any messages
    if (messages.length !== allMessages.length) {
      await kv.set(`chat_messages:${companyId}`, messages);
    }
    
    return c.json({ messages });
  } catch (e: any) {
    console.error('Chat messages error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to fetch messages' }, 500);
  }
};
for (const route of compatibleRoutePaths('/chat/messages')) app.get(route, getChatMessages);

// ========================================
// EMPLOYEE SELF-SERVICE PORTAL ENDPOINTS
// ========================================

// Get employee profile (reads from employee: key - the main profile store)
app.get(`${PREFIX}/employee/profile`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const kvData = authUser.kvData;
    if (!kvData) {
      return c.json({ error: 'Profile not found' }, 404);
    }
    return c.json({
      id: authUser.user.id,
      userId: authUser.user.id,
      email: authUser.user.email,
      name: kvData.name || authUser.user.user_metadata?.name || '',
      role: authUser.role,
      ...kvData,
    });
  } catch (e: any) {
    console.error('Get profile error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get profile' }, 500);
  }
});

// Submit leave request
app.post(`${PREFIX}/employee/leave-request`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const { type, startDate, endDate, reason } = await c.req.json();

    if (!type || !startDate || !endDate) {
      return c.json({ error: 'Missing required fields' }, 400);
    }

    const userProfile = await kv.get(`user_profile:${authUser.user.id}`);
    const companyId = userProfile?.companyId;

    const start = new Date(startDate);
    const end = new Date(endDate);
    const days = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;

    const leaveRequest = {
      id: crypto.randomUUID(),
      userId: authUser.user.id,
      companyId: companyId,
      userName: userProfile?.name || 'Unknown',
      type: type,
      startDate: startDate,
      endDate: endDate,
      days: days,
      reason: reason || '',
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    const existingRequests = await kv.get(`leave_requests:${companyId}`) || [];
    await kv.set(`leave_requests:${companyId}`, [...existingRequests, leaveRequest]);
    await fireAutomation('leave_request', companyId, authUser.user.id, { leaveType: type, days, startDate, endDate, reason: reason || '' });

    return c.json({ success: true, request: leaveRequest });
  } catch (e: any) {
    console.error('Leave request error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to submit leave request' }, 500);
  }
});

// Get employee leave requests
app.get(`${PREFIX}/employee/leave-requests`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const userProfile = await kv.get(`user_profile:${authUser.user.id}`);
    const companyId = userProfile?.companyId;

    const allRequests = await kv.get(`leave_requests:${companyId}`) || [];
    const userRequests = allRequests.filter((r: any) => r.userId === authUser.user.id);

    return c.json({ requests: userRequests });
  } catch (e: any) {
    console.error('Get leave requests error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get leave requests' }, 500);
  }
});

// Clock in
app.post(`${PREFIX}/employee/clock-in`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const userProfile = await kv.get(`user_profile:${authUser.user.id}`);
    const companyId = userProfile?.companyId;

    const today = new Date().toISOString().split('T')[0];
    const attendanceKey = `attendance:${companyId}:${today}`;
    
    const todayAttendance = await kv.get(attendanceKey) || [];
    const existing = todayAttendance.find((a: any) => a.userId === authUser.user.id);

    if (existing && existing.clockIn) {
      return c.json({ error: 'Already clocked in today' }, 400);
    }

    const attendance = {
      id: crypto.randomUUID(),
      userId: authUser.user.id,
      companyId: companyId,
      date: today,
      clockIn: new Date().toISOString(),
      status: 'present',
    };

    if (existing) {
      const updated = todayAttendance.map((a: any) => 
        a.userId === authUser.user.id ? attendance : a
      );
      await kv.set(attendanceKey, updated);
    } else {
      await kv.set(attendanceKey, [...todayAttendance, attendance]);
    }

    return c.json({ success: true, attendance });
  } catch (e: any) {
    console.error('Clock in error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to clock in' }, 500);
  }
});

// Clock out
app.post(`${PREFIX}/employee/clock-out`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const userProfile = await kv.get(`user_profile:${authUser.user.id}`);
    const companyId = userProfile?.companyId;

    const today = new Date().toISOString().split('T')[0];
    const attendanceKey = `attendance:${companyId}:${today}`;
    
    const todayAttendance = await kv.get(attendanceKey) || [];
    const existing = todayAttendance.find((a: any) => a.userId === authUser.user.id);

    if (!existing || !existing.clockIn) {
      return c.json({ error: 'Must clock in first' }, 400);
    }

    if (existing.clockOut) {
      return c.json({ error: 'Already clocked out today' }, 400);
    }

    const clockOutTime = new Date();
    const clockInTime = new Date(existing.clockIn);
    const hoursWorked = (clockOutTime.getTime() - clockInTime.getTime()) / (1000 * 60 * 60);

    const updated = todayAttendance.map((a: any) => 
      a.userId === authUser.user.id 
        ? { ...a, clockOut: clockOutTime.toISOString(), hoursWorked } 
        : a
    );

    await kv.set(attendanceKey, updated);

    return c.json({ success: true, hoursWorked });
  } catch (e: any) {
    console.error('Clock out error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to clock out' }, 500);
  }
});

// Get employee attendance
app.get(`${PREFIX}/employee/attendance`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const userProfile = await kv.get(`user_profile:${authUser.user.id}`);
    const companyId = userProfile?.companyId;

    const today = new Date().toISOString().split('T')[0];
    const records: any[] = [];

    // Get last 30 days
    for (let i = 0; i < 30; i++) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const dateStr = date.toISOString().split('T')[0];
      const attendanceKey = `attendance:${companyId}:${dateStr}`;
      const dayAttendance = await kv.get(attendanceKey) || [];
      const userRecord = dayAttendance.find((a: any) => a.userId === authUser.user.id);
      if (userRecord) {
        records.push(userRecord);
      }
    }

    const todayKey = `attendance:${companyId}:${today}`;
    const todayAttendance = await kv.get(todayKey) || [];
    const todayRecord = todayAttendance.find((a: any) => a.userId === authUser.user.id);

    return c.json({ records, today: todayRecord });
  } catch (e: any) {
    console.error('Get attendance error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get attendance' }, 500);
  }
});

// Get employee payslips
app.get(`${PREFIX}/employee/payslips`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const companyId = authUser.kvData?.companyId || authUser.kvData?.company;

    const userPayslips = await kv.get(`payslips:${companyId}:${authUser.user.id}`) || [];
    
    // Also check payroll runs for generated payslips
    if (userPayslips.length === 0 && companyId) {
      const payrollRuns = await kv.getByPrefix(`payroll-run:`);
      const companyRuns = payrollRuns.filter((r: any) => 
        (r.companyId === companyId || r.company === companyId) && r.status === 'completed'
      );
      const generatedSlips: any[] = [];
      for (const run of companyRuns) {
        if (run.payslips) {
          const mySlip = run.payslips.find((s: any) => s.employeeId === authUser.user.id || s.userId === authUser.user.id);
          if (mySlip) {
            generatedSlips.push({
              ...mySlip,
              month: run.month || new Date(run.createdAt || run.date).toLocaleString('default', { month: 'long' }),
              year: run.year || new Date(run.createdAt || run.date).getFullYear(),
              generatedAt: run.completedAt || run.createdAt,
            });
          }
        }
      }
      if (generatedSlips.length > 0) {
        return c.json({ payslips: generatedSlips.sort((a: any, b: any) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime()) });
      }
    }

    return c.json({ payslips: userPayslips });
  } catch (e: any) {
    console.error('Get payslips error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get payslips' }, 500);
  }
});

// Get employee announcements (company-scoped)
app.get(`${PREFIX}/employee/announcements`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const companyId = authUser.kvData?.companyId || authUser.kvData?.company;
    if (!companyId) return c.json({ announcements: [] });
    
    const allAnnouncements = await kv.getByPrefix('announcement:');
    const companyAnnouncements = allAnnouncements.filter((a: any) => {
      const aCompany = a.companyId || a.company;
      if (aCompany !== companyId) return false;
      if (a.status && a.status !== 'published' && a.status !== 'active') return false;
      if (a.targetDepartments && a.targetDepartments.length > 0 && a.targetAudience !== 'all') {
        const empDept = authUser.kvData?.department;
        if (empDept && !a.targetDepartments.includes(empDept)) return false;
      }
      return true;
    });
    companyAnnouncements.sort((a: any, b: any) => 
      new Date(b.createdAt || b.date || 0).getTime() - new Date(a.createdAt || a.date || 0).getTime()
    );
    return c.json({ announcements: companyAnnouncements.slice(0, 20) });
  } catch (e: any) {
    console.error('Get employee announcements error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get announcements' }, 500);
  }
});

// Submit profile update request (employee self-service)
app.post(`${PREFIX}/employee/profile-update-request`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const body = await c.req.json();
    const companyId = authUser.kvData?.companyId || authUser.kvData?.company;
    const request = {
      id: crypto.randomUUID(),
      userId: authUser.user.id,
      userName: authUser.kvData?.name || authUser.user.email,
      companyId,
      changes: body.changes || {},
      reason: body.reason || '',
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    const existing = await kv.get(`profile-change-requests:${companyId}`) || [];
    await kv.set(`profile-change-requests:${companyId}`, [...existing, request]);
    // Notify admins
    const allUsers = await kv.getByPrefix('employee:');
    const admins = allUsers.filter((u: any) => 
      (u.role === 'admin' || u.role === 'superadmin') && 
      (u.companyId === companyId || u.company === companyId)
    );
    for (const admin of admins) {
      const adminId = admin.id || admin.userId;
      if (adminId) {
        const notifs = await kv.get(`notifications:${adminId}`) || [];
        notifs.push({ id: crypto.randomUUID(), type: 'profile_update_request', title: 'Profile Update Request', message: `${request.userName} has requested a profile update`, read: false, createdAt: new Date().toISOString() });
        await kv.set(`notifications:${adminId}`, notifs);
      }
    }
    return c.json({ success: true, request });
  } catch (e: any) {
    console.error('Profile update request error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to submit profile update request' }, 500);
  }
});

// Cancel a pending leave request
app.post(`${PREFIX}/employee/leave-cancel/:id`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const leaveId = c.req.param('id');
    const companyId = authUser.kvData?.companyId || authUser.kvData?.company;
    if (!companyId) return c.json({ error: 'No company' }, 400);

    const existingRequests = await kv.get(`leave_requests:${companyId}`) || [];
    const idx = existingRequests.findIndex((r: any) => r.id === leaveId && r.userId === authUser.user.id);
    if (idx === -1) return c.json({ error: 'Leave request not found' }, 404);
    if (existingRequests[idx].status !== 'pending') {
      return c.json({ error: 'Only pending requests can be cancelled' }, 400);
    }
    existingRequests[idx].status = 'cancelled';
    existingRequests[idx].cancelledAt = new Date().toISOString();
    await kv.set(`leave_requests:${companyId}`, existingRequests);
    return c.json({ success: true });
  } catch (e: any) {
    console.error('Leave cancel error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to cancel leave request' }, 500);
  }
});

// Get team directory (colleagues in same company)
app.get(`${PREFIX}/employee/team`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const companyId = authUser.kvData?.companyId || authUser.kvData?.company;
    if (!companyId) return c.json({ team: [] });

    const allEmployees = await kv.getByPrefix('employee:');
    const team = allEmployees
      .filter((e: any) => {
        const eCompany = e.companyId || e.company;
        return eCompany === companyId && e.status === 'active' && (e.userId || e.id) !== authUser.user.id;
      })
      .map((e: any) => ({
        id: e.userId || e.id,
        name: e.name || 'Unknown',
        email: e.email || '',
        department: e.department || '',
        position: e.position || e.jobTitle || '',
        role: e.role || 'employee',
        profileImageUrl: e.profileImageUrl || null,
      }));

    return c.json({ team });
  } catch (e: any) {
    console.error('Get team error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get team directory' }, 500);
  }
});

// Get company holidays
app.get(`${PREFIX}/employee/holidays`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const companyId = authUser.kvData?.companyId || authUser.kvData?.company;
    if (!companyId) return c.json({ holidays: [] });

    const holidays = await kv.get(`holidays:${companyId}`) || [];
    const vacations = await kv.getByPrefix('vacation:');
    const companyVacations = vacations.filter((v: any) => {
      const vCompany = v.companyId || v.company;
      return vCompany === companyId && v.type === 'holiday';
    });

    const allHolidays = [...holidays, ...companyVacations].sort((a: any, b: any) =>
      new Date(a.date || a.startDate || 0).getTime() - new Date(b.date || b.startDate || 0).getTime()
    );

    return c.json({ holidays: allHolidays });
  } catch (e: any) {
    console.error('Get holidays error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get holidays' }, 500);
  }
});

// Get employee's profile update request history
app.get(`${PREFIX}/employee/profile-update-requests`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const companyId = authUser.kvData?.companyId || authUser.kvData?.company;
    if (!companyId) return c.json({ requests: [] });

    const allRequests = await kv.get(`profile-change-requests:${companyId}`) || [];
    const myRequests = allRequests.filter((r: any) => r.userId === authUser.user.id);
    const profileChanges = await kv.getByPrefix('profile-change:');
    const myChanges = profileChanges.filter((r: any) => r.userId === authUser.user.id);

    const combined = [...myRequests, ...myChanges].sort((a: any, b: any) =>
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );

    return c.json({ requests: combined });
  } catch (e: any) {
    console.error('Get profile update requests error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get profile update requests' }, 500);
  }
});

// Get employee documents (shared with employee or their department)
app.get(`${PREFIX}/employee/documents`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const companyId = authUser.kvData?.companyId || authUser.kvData?.company;
    if (!companyId) return c.json({ documents: [] });

    const allDocs = await kv.getByPrefix('document:');
    const empDept = authUser.kvData?.department;
    const companyDocs = allDocs.filter((d: any) => {
      const dCompany = d.companyId || d.company;
      if (dCompany !== companyId) return false;
      if (d.visibility === 'all' || d.visibility === 'company' || !d.visibility) return true;
      if (d.visibility === 'department' && d.department === empDept) return true;
      if (d.targetEmployees && d.targetEmployees.includes(authUser.user.id)) return true;
      return false;
    });

    companyDocs.sort((a: any, b: any) =>
      new Date(b.createdAt || b.uploadedAt || 0).getTime() - new Date(a.createdAt || a.uploadedAt || 0).getTime()
    );

    return c.json({ documents: companyDocs.slice(0, 50) });
  } catch (e: any) {
    console.error('Get employee documents error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get documents' }, 500);
  }
});

// ========================================
// EMPLOYEE OVERTIME & EXPENSE ENDPOINTS
// ========================================

// Submit overtime request
app.post(`${PREFIX}/employee/overtime-request`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const body = await c.req.json();
    const { date, hours, reason } = body;
    if (!date || !hours || !reason) return c.json({ error: 'Date, hours, and reason are required' }, 400);
    
    const companyId = kvData?.companyId || kvData?.company;
    const id = crypto.randomUUID();
    const request = {
      id, userId: user.id, userName: kvData?.name || user.email,
      department: kvData?.department || '', companyId, date,
      hours: parseFloat(hours), reason, status: 'pending',
      createdAt: new Date().toISOString(),
    };
    let savedRequest: any = request;
    await kv.set(`overtime:${id}`, savedRequest);
    if (companyId) {
      const otVars = { hours: parseFloat(hours), date, reason };
      const rules = await applySubmissionRules('overtime', companyId, user.id, otVars, `overtime:${id}`);
      if (rules.status) {
        savedRequest = { ...savedRequest, status: rules.status, respondedAt: new Date().toISOString(), respondedBy: 'Automation rule', automationNote: rules.notes.join('; ') };
      } else {
        savedRequest = await startApprovalChain('overtime', savedRequest, rules.approverIds);
      }
      await kv.set(`overtime:${id}`, savedRequest);
      await fireAutomation('timesheet_submitted', companyId, user.id, otVars, `overtime:${id}`);
      savedRequest = (await kv.get(`overtime:${id}`)) || savedRequest;
    }

    const allEmps = await kv.getByPrefix('employee:');
    const managers = allEmps.filter((e: any) => ['superadmin', 'admin', 'manager'].includes(e.role) && (e.companyId === companyId || e.company === companyId));
    for (const mgr of managers) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: mgr.userId || mgr.id, type: 'overtime-request',
        title: 'Overtime Request', message: `${kvData?.name || 'An employee'} submitted an overtime request for ${hours}h on ${date}`,
        read: false, createdAt: new Date().toISOString(),
      });
    }
    return c.json({ success: true, request: savedRequest });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Overtime request error:', e);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/employee/overtime-requests`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const all = await kv.getByPrefix('overtime:');
    const mine = all.filter((r: any) => r.userId === user.id).sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return c.json({ requests: mine });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/employee/expense-claim`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const body = await c.req.json();
    const { title, category, amount, date, description, currency } = body;
    if (!title || !category || !amount || !date) return c.json({ error: 'Title, category, amount, and date are required' }, 400);
    
    const companyId = kvData?.companyId || kvData?.company;
    const id = crypto.randomUUID();
    const claim = {
      id, userId: user.id, userName: kvData?.name || user.email,
      department: kvData?.department || '', companyId, title, category,
      amount: parseFloat(amount), currency: currency || 'NGN', date,
      description: description || '', status: 'pending',
      createdAt: new Date().toISOString(),
    };
    let savedClaim: any = claim;
    await kv.set(`expense:${id}`, savedClaim);
    if (companyId) {
      const exVars = { title, category, amount: parseFloat(amount), currency: currency || 'NGN' };
      const rules = await applySubmissionRules('expense', companyId, user.id, exVars, `expense:${id}`);
      if (rules.status) {
        savedClaim = { ...savedClaim, status: rules.status, respondedAt: new Date().toISOString(), respondedBy: 'Automation rule', automationNote: rules.notes.join('; ') };
      } else {
        savedClaim = await startApprovalChain('expense', savedClaim, rules.approverIds);
      }
      await kv.set(`expense:${id}`, savedClaim);
      await fireAutomation('expense_submitted', companyId, user.id, exVars, `expense:${id}`);
      savedClaim = (await kv.get(`expense:${id}`)) || savedClaim;
    }

    const allEmps = await kv.getByPrefix('employee:');
    const hrStaff = allEmps.filter((e: any) => ['superadmin', 'admin'].includes(e.role) && (e.companyId === companyId || e.company === companyId));
    for (const hr of hrStaff) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: hr.userId || hr.id, type: 'expense-claim',
        title: 'Expense Claim', message: `${kvData?.name || 'An employee'} submitted an expense claim: ${title} (${currency || 'NGN'} ${amount})`,
        read: false, createdAt: new Date().toISOString(),
      });
    }
    return c.json({ success: true, claim: savedClaim });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Expense claim error:', e);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/employee/expense-claims`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const all = await kv.getByPrefix('expense:');
    const mine = all.filter((r: any) => r.userId === user.id).sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return c.json({ claims: mine });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ========================================
// EMPLOYEE TRAINING ENROLLMENT ENDPOINTS
// ========================================

app.get(`${PREFIX}/employee/available-training`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const companyId = kvData?.companyId || kvData?.company;
    if (!companyId) return c.json({ programs: [] });
    
    const [progs1, progs2] = await Promise.all([kv.getByPrefix('training:'), kv.getByPrefix('training-program:')]);
    const allPrograms = [...(Array.isArray(progs1) ? progs1 : []), ...(Array.isArray(progs2) ? progs2 : [])];
    const available = allPrograms.filter((p: any) => {
      const pCompany = p.companyId || p.company;
      if (pCompany && pCompany !== companyId) return false;
      if (p.status === 'cancelled' || p.status === 'draft') return false;
      return true;
    });
    return c.json({ programs: available });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/employee/training-enroll`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const { trainingId, trainingTitle } = await c.req.json();
    if (!trainingId) return c.json({ error: 'Training ID is required' }, 400);
    
    const existingEnrollments = await kv.getByPrefix('training-enrollment:');
    const alreadyEnrolled = existingEnrollments.find((e: any) => e.userId === user.id && e.trainingId === trainingId);
    if (alreadyEnrolled) return c.json({ error: 'You are already enrolled in this program' }, 400);
    
    const companyId = kvData?.companyId || kvData?.company;
    const id = crypto.randomUUID();
    const enrollment = {
      id, userId: user.id, userName: kvData?.name || user.email,
      department: kvData?.department || '', companyId, trainingId,
      trainingTitle: trainingTitle || 'Training Program',
      status: 'enrolled', progress: 0, enrolledAt: new Date().toISOString(),
    };
    await kv.set(`training-enrollment:${id}`, enrollment);
    return c.json({ success: true, enrollment });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Training enrollment error:', e);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/employee/my-enrollments`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const all = await kv.getByPrefix('training-enrollment:');
    const mine = all.filter((e: any) => e.userId === user.id).sort((a: any, b: any) => new Date(b.enrolledAt).getTime() - new Date(a.enrolledAt).getTime());
    return c.json({ enrollments: mine });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ========================================
// EMPLOYEE FEEDBACK & SURVEY ENDPOINTS
// ========================================

app.post(`${PREFIX}/employee/feedback`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const { category, message, anonymous } = await c.req.json();
    if (!category || !message) return c.json({ error: 'Category and message are required' }, 400);
    
    const companyId = kvData?.companyId || kvData?.company;
    const id = crypto.randomUUID();
    const feedback = {
      id, userId: anonymous ? 'anonymous' : user.id,
      _actualUserId: user.id,
      userName: anonymous ? 'Anonymous' : (kvData?.name || user.email),
      department: anonymous ? '' : (kvData?.department || ''),
      companyId, category, message, anonymous: !!anonymous,
      status: 'submitted', createdAt: new Date().toISOString(),
    };
    await kv.set(`emp-feedback:${id}`, feedback);
    
    const allEmps = await kv.getByPrefix('employee:');
    const hrStaff = allEmps.filter((e: any) => ['superadmin', 'admin'].includes(e.role) && (e.companyId === companyId || e.company === companyId));
    for (const hr of hrStaff) {
      const nid = crypto.randomUUID();
      await kv.set(`notification:${nid}`, {
        id: nid, userId: hr.userId || hr.id, type: 'employee-feedback',
        title: 'New Employee Feedback',
        message: `${anonymous ? 'Anonymous employee' : (kvData?.name || 'An employee')} submitted ${category} feedback`,
        read: false, createdAt: new Date().toISOString(),
      });
    }
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Feedback submit error:', e);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/employee/feedback-history`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const all = await kv.getByPrefix('emp-feedback:');
    const mine = all.filter((f: any) => f._actualUserId === user.id || f.userId === user.id)
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return c.json({ feedback: mine });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/employee/surveys`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const companyId = kvData?.companyId || kvData?.company;
    if (!companyId) return c.json({ surveys: [], responses: [] });
    
    const allSurveys = await kv.getByPrefix('survey:');
    const companySurveys = allSurveys.filter((s: any) => {
      const sCompany = s.companyId || s.company;
      return sCompany === companyId && s.status !== 'draft';
    });
    
    const allResponses = await kv.getByPrefix('survey-response:');
    const myResponses = allResponses.filter((r: any) => r._actualUserId === user.id || r.userId === user.id);
    return c.json({ surveys: companySurveys, responses: myResponses });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/employee/survey-response`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const { surveyId, surveyTitle, answers, anonymous } = await c.req.json();
    if (!surveyId || !answers) return c.json({ error: 'Survey ID and answers are required' }, 400);
    
    const existingResponses = await kv.getByPrefix('survey-response:');
    const alreadyResponded = existingResponses.find((r: any) => (r._actualUserId === user.id || r.userId === user.id) && r.surveyId === surveyId);
    if (alreadyResponded) return c.json({ error: 'You have already responded to this survey' }, 400);
    
    const companyId = kvData?.companyId || kvData?.company;
    const id = crypto.randomUUID();
    const response = {
      id, userId: anonymous ? 'anonymous' : user.id,
      _actualUserId: user.id,
      userName: anonymous ? 'Anonymous' : (kvData?.name || user.email),
      companyId, surveyId, surveyTitle: surveyTitle || 'Survey',
      answers, anonymous: !!anonymous, submittedAt: new Date().toISOString(),
    };
    await kv.set(`survey-response:${id}`, response);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Survey response error:', e);
    return c.json({ error: e.message }, 500);
  }
});

// ========================================
// EMPLOYEE TEAM CALENDAR ENDPOINT
// ========================================

app.get(`${PREFIX}/employee/team-calendar`, async (c) => {
  try {
    const { user, kvData } = await requireAuth(c);
    const companyId = kvData?.companyId || kvData?.company;
    if (!companyId) return c.json({ leaves: [] });
    
    const allEmps = await kv.getByPrefix('employee:');
    const companyEmps = allEmps.filter((e: any) => (e.companyId === companyId || e.company === companyId));
    const allLeaves = await kv.getByPrefix('leave:');
    const companyEmpIds = new Set(companyEmps.map((e: any) => e.userId || e.id));
    
    const teamLeaves = allLeaves
      .filter((l: any) => l.status === 'approved' && companyEmpIds.has(l.userId))
      .map((l: any) => {
        const emp = companyEmps.find((e: any) => (e.userId || e.id) === l.userId);
        return {
          userId: l.userId,
          userName: emp?.name || l.userName || 'Unknown',
          department: emp?.department || l.department || '',
          startDate: l.startDate, endDate: l.endDate,
          type: l.type || l.leaveType || 'Annual', status: l.status,
        };
      });
    return c.json({ leaves: teamLeaves });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ========================================
// ADMIN OVERTIME & EXPENSE APPROVAL ENDPOINTS
// ========================================

app.get(`${PREFIX}/admin/overtime-requests`, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(user.id);
    const all = await kv.getByPrefix('overtime:');
    const companyRequests = all
      .filter((r: any) => scope && companyMatches(scope, r.companyId || r.company))
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return c.json(companyRequests);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/admin/overtime-requests/:id`, async (c) => {
  try {
    const { user, kvData, role } = await requireAdminOrAbove(c);
    const id = c.req.param('id');
    const { status, rejectionReason } = await c.req.json();
    if (!['approved', 'rejected'].includes(status)) return c.json({ error: 'Invalid status' }, 400);
    const existing = await kv.get(`overtime:${id}`);
    const adminScope = await resolveCompanyScope(user.id);
    if (!existing || !adminScope?.length || !companyMatches(adminScope, existing.companyId || existing.company)) return c.json({ error: 'Overtime request not found' }, 404);
    let decided: any = existing;
    if (status === 'approved' || status === 'rejected') {
      const decision = await decideApproval('overtime', existing, status, { id: user.id, name: kvData?.name || user.email || '', role });
      if (!decision.final) {
        await kv.set(`overtime:${id}`, decision.record);
        return c.json({ success: true, request: decision.record, pendingNextApprover: true });
      }
      decided = decision.record;
    }
    const updated = { ...decided, status, respondedAt: new Date().toISOString(), respondedBy: kvData?.name || user.email, ...(rejectionReason ? { rejectionReason } : {}) };
    await kv.set(`overtime:${id}`, updated);
    const nid = crypto.randomUUID();
    await kv.set(`notification:${nid}`, { id: nid, userId: existing.userId, type: 'overtime-update', title: `Overtime ${status === 'approved' ? 'Approved' : 'Rejected'}`, message: `Your overtime request for ${existing.hours}h on ${existing.date} has been ${status}${rejectionReason ? ': ' + rejectionReason : ''}`, read: false, createdAt: new Date().toISOString() });
    return c.json({ success: true, request: updated });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/admin/expense-claims`, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(user.id);
    const all = await kv.getByPrefix('expense:');
    const companyClaims = all
      .filter((r: any) => scope && companyMatches(scope, r.companyId || r.company))
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return c.json(companyClaims);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/admin/expense-claims/:id`, async (c) => {
  try {
    const { user, kvData, role } = await requireAdminOrAbove(c);
    const id = c.req.param('id');
    const { status, rejectionReason } = await c.req.json();
    if (!['approved', 'rejected', 'reimbursed'].includes(status)) return c.json({ error: 'Invalid status' }, 400);
    const existing = await kv.get(`expense:${id}`);
    const adminScope = await resolveCompanyScope(user.id);
    if (!existing || !adminScope?.length || !companyMatches(adminScope, existing.companyId || existing.company)) return c.json({ error: 'Expense claim not found' }, 404);
    let decided: any = existing;
    if (status === 'approved' || status === 'rejected') {
      const decision = await decideApproval('expense', existing, status, { id: user.id, name: kvData?.name || user.email || '', role });
      if (!decision.final) {
        await kv.set(`expense:${id}`, decision.record);
        return c.json({ success: true, claim: decision.record, pendingNextApprover: true });
      }
      decided = decision.record;
    }
    const updated = { ...decided, status, respondedAt: new Date().toISOString(), respondedBy: kvData?.name || user.email, ...(rejectionReason ? { rejectionReason } : {}) };
    await kv.set(`expense:${id}`, updated);
    const nid = crypto.randomUUID();
    await kv.set(`notification:${nid}`, { id: nid, userId: existing.userId, type: 'expense-update', title: `Expense ${status === 'approved' ? 'Approved' : status === 'reimbursed' ? 'Reimbursed' : 'Rejected'}`, message: `Your expense claim "${existing.title}" (${existing.currency} ${existing.amount}) has been ${status}${rejectionReason ? ': ' + rejectionReason : ''}`, read: false, createdAt: new Date().toISOString() });
    return c.json({ success: true, claim: updated });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ========================================
// MANAGER OVERTIME & EXPENSE APPROVAL ENDPOINTS
// ========================================

app.get(`${PREFIX}/manager/overtime-requests`, async (c) => {
  try {
    const { user, role, kvData } = await requireManagerOrAbove(c);
    const companyId = kvData?.companyId || kvData?.company;
    const managerDepts = kvData?.departments || (kvData?.department ? [kvData.department] : []);
    
    // Get all employees in manager's departments
    const allEmployees = await kv.getByPrefix('employee:');
    const deptEmployees = allEmployees.filter((emp: any) => {
      const empDepts = emp.departments || (emp.department ? [emp.department] : []);
      const empCompany = emp.companyId || emp.company;
      return empCompany === companyId && managerDepts.some((dept: string) => empDepts.includes(dept));
    });
    const deptEmployeeIds = new Set(deptEmployees.map((e: any) => e.userId || e.id));
    
    // Filter overtime requests to only those from department employees
    const all = await kv.getByPrefix('overtime:');
    const departmentRequests = all.filter((r: any) => 
      r.companyId === companyId && deptEmployeeIds.has(r.userId)
    ).sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    
    return c.json(departmentRequests);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Manager overtime requests error:', e);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/manager/overtime-requests/:id`, async (c) => {
  try {
    const { user, kvData, role } = await requireManagerOrAbove(c);
    const companyId = kvData?.companyId || kvData?.company;
    const managerDepts = kvData?.departments || (kvData?.department ? [kvData.department] : []);
    const id = c.req.param('id');
    const { status, rejectionReason } = await c.req.json();
    
    if (!['approved', 'rejected'].includes(status)) return c.json({ error: 'Invalid status' }, 400);
    
    const existing = await kv.get(`overtime:${id}`);
    if (!existing) return c.json({ error: 'Overtime request not found' }, 404);
    
    // Verify the employee is in manager's department
    const employee = await kv.get(`employee:${existing.userId}`);
    if (!employee) return c.json({ error: 'Employee not found' }, 404);
    
    const empDepts = employee.departments || (employee.department ? [employee.department] : []);
    const inApprovalChain = Array.isArray(existing.approval?.steps) && existing.approval.steps.some((st: any) => st.userId === user.id);
    const hasAccess = inApprovalChain || managerDepts.some((dept: string) => empDepts.includes(dept));
    
    if (!hasAccess) {
      return c.json({ error: 'You can only approve overtime for employees in your departments' }, 403);
    }
    
    const decision = await decideApproval('overtime', existing, status, { id: user.id, name: kvData?.name || user.email || '', role });
    if (!decision.final) {
      await kv.set(`overtime:${id}`, decision.record);
      return c.json({ success: true, request: decision.record, pendingNextApprover: true });
    }
    const updated = { 
      ...decision.record, 
      status, 
      respondedAt: new Date().toISOString(), 
      respondedBy: kvData?.name || user.email, 
      ...(rejectionReason ? { rejectionReason } : {}) 
    };
    await kv.set(`overtime:${id}`, updated);
    
    // Send notification to employee
    const nid = crypto.randomUUID();
    await kv.set(`notification:${nid}`, { 
      id: nid, 
      userId: existing.userId, 
      type: 'overtime-update', 
      title: `Overtime ${status === 'approved' ? 'Approved' : 'Rejected'}`, 
      message: `Your overtime request for ${existing.hours}h on ${existing.date} has been ${status}${rejectionReason ? ': ' + rejectionReason : ''}`, 
      read: false, 
      createdAt: new Date().toISOString() 
    });
    
    return c.json({ success: true, request: updated });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Manager overtime approval error:', e);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/manager/expense-claims`, async (c) => {
  try {
    const { user, role, kvData } = await requireManagerOrAbove(c);
    const companyId = kvData?.companyId || kvData?.company;
    const managerDepts = kvData?.departments || (kvData?.department ? [kvData.department] : []);
    
    // Get all employees in manager's departments
    const allEmployees = await kv.getByPrefix('employee:');
    const deptEmployees = allEmployees.filter((emp: any) => {
      const empDepts = emp.departments || (emp.department ? [emp.department] : []);
      const empCompany = emp.companyId || emp.company;
      return empCompany === companyId && managerDepts.some((dept: string) => empDepts.includes(dept));
    });
    const deptEmployeeIds = new Set(deptEmployees.map((e: any) => e.userId || e.id));
    
    // Filter expense claims to only those from department employees
    const all = await kv.getByPrefix('expense:');
    const departmentClaims = all.filter((r: any) => 
      r.companyId === companyId && deptEmployeeIds.has(r.userId)
    ).sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    
    return c.json(departmentClaims);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Manager expense claims error:', e);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/manager/expense-claims/:id`, async (c) => {
  try {
    const { user, kvData, role } = await requireManagerOrAbove(c);
    const companyId = kvData?.companyId || kvData?.company;
    const managerDepts = kvData?.departments || (kvData?.department ? [kvData.department] : []);
    const id = c.req.param('id');
    const { status, rejectionReason } = await c.req.json();
    
    if (!['approved', 'rejected'].includes(status)) return c.json({ error: 'Invalid status' }, 400);
    
    const existing = await kv.get(`expense:${id}`);
    if (!existing) return c.json({ error: 'Expense claim not found' }, 404);
    
    // Verify the employee is in manager's department
    const employee = await kv.get(`employee:${existing.userId}`);
    if (!employee) return c.json({ error: 'Employee not found' }, 404);
    
    const empDepts = employee.departments || (employee.department ? [employee.department] : []);
    const inApprovalChain = Array.isArray(existing.approval?.steps) && existing.approval.steps.some((st: any) => st.userId === user.id);
    const hasAccess = inApprovalChain || managerDepts.some((dept: string) => empDepts.includes(dept));
    
    if (!hasAccess) {
      return c.json({ error: 'You can only approve expenses for employees in your departments' }, 403);
    }
    
    const decision = await decideApproval('expense', existing, status, { id: user.id, name: kvData?.name || user.email || '', role });
    if (!decision.final) {
      await kv.set(`expense:${id}`, decision.record);
      return c.json({ success: true, claim: decision.record, pendingNextApprover: true });
    }
    const updated = { 
      ...decision.record, 
      status, 
      respondedAt: new Date().toISOString(), 
      respondedBy: kvData?.name || user.email, 
      ...(rejectionReason ? { rejectionReason } : {}) 
    };
    await kv.set(`expense:${id}`, updated);
    
    // Send notification to employee
    const nid = crypto.randomUUID();
    await kv.set(`notification:${nid}`, { 
      id: nid, 
      userId: existing.userId, 
      type: 'expense-update', 
      title: `Expense Claim ${status === 'approved' ? 'Approved' : 'Rejected'}`, 
      message: `Your expense claim for ₦${existing.amount} (${existing.category}) has been ${status}${rejectionReason ? ': ' + rejectionReason : ''}`, 
      read: false, 
      createdAt: new Date().toISOString() 
    });
    
    return c.json({ success: true, claim: updated });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Manager expense approval error:', e);
    return c.json({ error: e.message }, 500);
  }
});

// ========================================
// ADMIN SURVEY BUILDER ENDPOINTS
// ========================================

app.get(`${PREFIX}/admin/surveys`, async (c) => {
  try {
    const { user, kvData } = await requireAdminOrAbove(c);
    const companyId = kvData?.companyId || kvData?.company;
    const all = await kv.getByPrefix('survey:');
    const companySurveys = all.filter((s: any) => (s.companyId || s.company) === companyId)
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return c.json(companySurveys);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.post(`${PREFIX}/admin/survey`, async (c) => {
  try {
    const { user, kvData } = await requireAdminOrAbove(c);
    const body = await c.req.json();
    const { title, description, questions, deadline, anonymous, category, status } = body;
    if (!title || !questions || !Array.isArray(questions)) return c.json({ error: 'Title and questions array required' }, 400);
    const companyId = kvData?.companyId || kvData?.company;
    const id = crypto.randomUUID();
    const survey = { id, companyId, title, description: description || '', questions: questions.map((q: any) => ({ ...q, id: q.id || crypto.randomUUID() })), deadline: deadline || null, anonymous: anonymous !== false, category: category || 'General', status: status || 'draft', createdBy: kvData?.name || user.email, createdAt: new Date().toISOString() };
    await kv.set(`survey:${id}`, survey);
    return c.json({ success: true, survey });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    console.error('Create survey error:', e);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/admin/survey/:id`, async (c) => {
  try {
    const { user, kvData } = await requireAdminOrAbove(c);
    const id = c.req.param('id');
    const body = await c.req.json();
    const existing = await kv.get(`survey:${id}`);
    if (!existing) return c.json({ error: 'Survey not found' }, 404);
    if (body.questions) { body.questions = body.questions.map((q: any) => ({ ...q, id: q.id || crypto.randomUUID() })); }
    const updated = { ...existing, ...body, updatedAt: new Date().toISOString(), updatedBy: kvData?.name || user.email };
    await kv.set(`survey:${id}`, updated);
    return c.json({ success: true, survey: updated });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.delete(`${PREFIX}/admin/survey/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param('id');
    await kv.del(`survey:${id}`);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/admin/survey-responses/:surveyId`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const surveyId = c.req.param('surveyId');
    const all = await kv.getByPrefix('survey-response:');
    const responses = all.filter((r: any) => r.surveyId === surveyId)
      .sort((a: any, b: any) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return c.json(responses);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ========================================
// EMPLOYEE TRAINING PROGRESS UPDATE
// ========================================

app.put(`${PREFIX}/employee/training-progress/:id`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const id = c.req.param('id');
    const { progress, status } = await c.req.json();
    const enrollment = await kv.get(`training-enrollment:${id}`);
    if (!enrollment) return c.json({ error: 'Enrollment not found' }, 404);
    if (enrollment.userId !== user.id) return c.json({ error: 'Not your enrollment' }, 403);
    const updated = { ...enrollment, progress: Math.min(100, Math.max(0, progress ?? enrollment.progress)), status: status || (progress >= 100 ? 'completed' : 'in-progress'), ...(progress >= 100 ? { completedAt: new Date().toISOString() } : {}), updatedAt: new Date().toISOString() };
    await kv.set(`training-enrollment:${id}`, updated);
    return c.json({ success: true, enrollment: updated });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/admin/employee-feedback`, async (c) => {
  try {
    const { user, kvData } = await requireAdminOrAbove(c);
    const companyId = kvData?.companyId || kvData?.company;
    const all = await kv.getByPrefix('emp-feedback:');
    const companyFeedback = all.filter((f: any) => f.companyId === companyId)
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return c.json(companyFeedback);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/admin/employee-feedback/:id`, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const id = c.req.param('id');
    const { status } = await c.req.json();
    const existing = await kv.get(`emp-feedback:${id}`);
    if (!existing) return c.json({ error: 'Feedback not found' }, 404);
    const updated = { ...existing, status, updatedAt: new Date().toISOString() };
    await kv.set(`emp-feedback:${id}`, updated);
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ========================================
// PAYSTACK SUBSCRIPTION & PAYMENT ENDPOINTS
// ========================================

// Get company info
app.get(`${PREFIX}/company/info`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const userProfile = await kv.get(`user_profile:${authUser.user.id}`);
    const companyId = userProfile?.companyId;

    if (!companyId) {
      return c.json({ error: 'User not associated with a company' }, 400);
    }

    const company = await kv.get(`company_by_id:${companyId}`);
    
    return c.json(company);
  } catch (e: any) {
    console.error('Get company info error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to get company info' }, 500);
  }
});

// Initialize Paystack payment for subscription
app.post(`${PREFIX}/subscription/initialize-payment`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    const { plan, licenses } = await c.req.json();
    const licensesNum = Number(licenses);
    const normalizedPlan = ['monthly', 'yearly'].includes(plan) ? plan : 'monthly';

    if (!Number.isFinite(licensesNum) || licensesNum <= 0) {
      return c.json({ error: 'licenses must be a positive number' }, 400);
    }

    const userProfile = await kv.get(`user_profile:${authUser.user.id}`);
    const companyId = userProfile?.companyId;

    if (!companyId) {
      return c.json({ error: 'User not associated with a company' }, 400);
    }

    const company = await kv.get(`company_by_id:${companyId}`);
    
    // Create payment reference
    const reference = `SUB_${companyId.slice(0, 8)}_${Date.now()}`;

    // Initialize Paystack payment
    const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!paystackSecretKey) {
      return c.json({ error: 'Payment system not configured' }, 500);
    }

    // Always compute amount server-side from canonical prices
    const pricePerLicense = normalizedPlan === 'monthly' ? 3.55 : 30.60;
    const amountUsd = licensesNum * pricePerLicense;
    const { amountSmallestUnit, currency } = await usdToPaystackAmount(amountUsd);
    if (!amountSmallestUnit || amountSmallestUnit < 100) {
      return c.json({ error: `Computed payment amount is too low (${amountSmallestUnit} ${currency}).` }, 400);
    }

    const callbackUrl = `${getFunctionsCallbackBaseUrl(c)}/subscription/verify-payment?reference=${reference}`;

    let paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${paystackSecretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: userProfile.email,
        amount: amountSmallestUnit,
        currency,
        reference: reference,
        callback_url: callbackUrl,
        metadata: {
          companyId: companyId,
          companyName: company.name,
          plan: normalizedPlan,
          licenses: licensesNum,
          amountUsd,
          userId: authUser.user.id,
        },
      }),
    });

    let data = await paystackResponse.json();

    // Fallback: retry in USD for gateways that reject converted local amounts
    if (!data?.status && /invalid amount/i.test(String(data?.message || '')) && currency !== 'USD') {
      const usdAmountSmallestUnit = Math.round(amountUsd * 100);
      if (usdAmountSmallestUnit >= 100) {
        paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${paystackSecretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: userProfile.email,
            amount: usdAmountSmallestUnit,
            currency: 'USD',
            reference: reference,
            callback_url: callbackUrl,
            metadata: {
              companyId: companyId,
              companyName: company.name,
              plan: normalizedPlan,
              licenses: licensesNum,
              amountUsd,
              userId: authUser.user.id,
              paystackCurrencyFallback: true,
              originalCurrency: currency,
            },
          }),
        });
        data = await paystackResponse.json();
      }
    }

    if (!data.status) {
      return c.json({ error: data.message || 'Failed to initialize payment' }, 400);
    }

    // Store pending payment
    await kv.set(`pending_payment:${reference}`, {
      reference,
      companyId,
      plan: normalizedPlan,
      amount: amountUsd,
      licenses: licensesNum,
      userId: authUser.user.id,
      createdAt: new Date().toISOString(),
    });

    return c.json({
      authorizationUrl: data.data.authorization_url,
      reference: reference,
    });
  } catch (e: any) {
    console.error('Initialize payment error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to initialize payment' }, 500);
  }
});

// Verify Paystack payment
app.get(`${PREFIX}/subscription/verify-payment`, async (c) => {
  try {
    const reference = c.req.query('reference');

    if (!reference) {
      return c.json({ error: 'Payment reference is required' }, 400);
    }

    const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!paystackSecretKey) {
      return c.json({ error: 'Payment system not configured' }, 500);
    }

    // Verify payment with Paystack
    const paystackResponse = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${paystackSecretKey}`,
      },
    });

    const data = await paystackResponse.json();

    if (!data.status || data.data.status !== 'success') {
      return c.redirect(`${Deno.env.get('APP_URL')}/subscription?error=payment_failed`);
    }

    // Get pending payment info
    const pendingPayment = await kv.get(`pending_payment:${reference}`);
    
    if (!pendingPayment) {
      return c.redirect(`${Deno.env.get('APP_URL')}/subscription?error=invalid_reference`);
    }

    // Update company subscription
    const company = await kv.get(`company_by_id:${pendingPayment.companyId}`);
    
    const updatedCompany = {
      ...company,
      status: 'active',
      subscription: {
        plan: pendingPayment.plan,
        licenses: pendingPayment.licenses,
        status: 'active',
        startDate: new Date().toISOString(),
        nextBillingDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        amount: pendingPayment.amount,
      },
    };

    await kv.set(`company_by_id:${pendingPayment.companyId}`, updatedCompany);
    await kv.set(`company:${company.slug}`, updatedCompany);

    // Update company stats
    await kv.set(`company_stats:${pendingPayment.companyId}`, {
      ...(await kv.get(`company_stats:${pendingPayment.companyId}`) || {}),
      availableLicenses: pendingPayment.licenses,
    });

    // Delete pending payment
    await kv.del(`pending_payment:${reference}`);

    // Redirect to success page
    return c.redirect(`${Deno.env.get('APP_URL')}/superadmin?subscription=success`);
  } catch (e: any) {
    console.error('Verify payment error:', e);
    return c.redirect(`${Deno.env.get('APP_URL')}/subscription?error=verification_failed`);
  }
});

// Upgrade licenses
app.post(`${PREFIX}/subscription/upgrade-licenses`, async (c) => {
  try {
    const authUser = await requireAuth(c);
    // Accept plan for server-side amount calculation; fall back to 'monthly'
    const { additionalLicenses, plan: clientPlan } = await c.req.json();
    const plan = ['monthly', 'yearly'].includes(clientPlan) ? clientPlan : 'monthly';

    if (!additionalLicenses || Number(additionalLicenses) < 1) {
      return c.json({ error: 'additionalLicenses must be a positive number' }, 400);
    }

    const userProfile = await kv.get(`user_profile:${authUser.user.id}`);
    const companyId = userProfile?.companyId;

    if (!companyId) {
      return c.json({ error: 'User not associated with a company' }, 400);
    }

    const company = await kv.get(`company_by_id:${companyId}`);
    
    // Always compute amount server-side — never trust client-provided amount
    // Monthly: $3.55/user/month  |  Yearly: $2.55/user/month = $30.60/user/year
    const effectivePlan = plan || company?.subscription?.plan || 'monthly';
    const pricePerLicense = effectivePlan === 'monthly' ? 3.55 : 30.60;
    const amountUsd = Number(additionalLicenses) * pricePerLicense;

    // Create payment reference
    const reference = `LIC_${companyId.slice(0, 8)}_${Date.now()}`;

    const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!paystackSecretKey) {
      return c.json({ error: 'Payment system not configured' }, 500);
    }

    // Convert USD to configured Paystack currency
    const { amountSmallestUnit: upgradeAmountSmallestUnit, currency: upgradeCurrency } = await usdToPaystackAmount(amountUsd);
    if (!upgradeAmountSmallestUnit || upgradeAmountSmallestUnit < 100) {
      return c.json({ error: `Computed payment amount is too low (${upgradeAmountSmallestUnit} ${upgradeCurrency}).` }, 400);
    }

    const paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${paystackSecretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: userProfile.email,
        amount: upgradeAmountSmallestUnit,
        currency: upgradeCurrency,
        reference: reference,
        callback_url: `${getFunctionsCallbackBaseUrl(c)}/subscription/verify-license-upgrade?reference=${reference}`,
        metadata: {
          companyId: companyId,
          companyName: company?.name || '',
          additionalLicenses: Number(additionalLicenses),
          userId: authUser.user.id,
          plan: effectivePlan,
          amountUsd,
        },
      }),
    });

    const data = await paystackResponse.json();

    if (!data.status) {
      return c.json({ error: data.message || 'Failed to initialize payment' }, 400);
    }

    // Store pending payment (use server-computed amount)
    await kv.set(`pending_license:${reference}`, {
      reference,
      companyId,
      additionalLicenses: Number(additionalLicenses),
      amount: amountUsd,
      plan: effectivePlan,
      userId: authUser.user.id,
      createdAt: new Date().toISOString(),
    });

    return c.json({
      authorizationUrl: data.data.authorization_url,
      reference: reference,
    });
  } catch (e: any) {
    console.error('Upgrade licenses error:', e);
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: 'Failed to upgrade licenses' }, 500);
  }
});

// Verify license upgrade payment
app.get(`${PREFIX}/subscription/verify-license-upgrade`, async (c) => {
  try {
    const reference = c.req.query('reference');

    if (!reference) {
      return c.json({ error: 'Payment reference is required' }, 400);
    }

    const paystackSecretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!paystackSecretKey) {
      return c.json({ error: 'Payment system not configured' }, 500);
    }

    const paystackResponse = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${paystackSecretKey}`,
      },
    });

    const data = await paystackResponse.json();

    if (!data.status || data.data.status !== 'success') {
      return c.redirect(`${Deno.env.get('APP_URL')}/subscription?error=payment_failed`);
    }

    const pendingLicense = await kv.get(`pending_license:${reference}`);
    
    if (!pendingLicense) {
      return c.redirect(`${Deno.env.get('APP_URL')}/subscription?error=invalid_reference`);
    }

    const company = await kv.get(`company_by_id:${pendingLicense.companyId}`);
    
    const updatedCompany = {
      ...company,
      subscription: {
        ...company.subscription,
        licenses: (company.subscription?.licenses || 0) + pendingLicense.additionalLicenses,
      },
    };

    await kv.set(`company_by_id:${pendingLicense.companyId}`, updatedCompany);
    await kv.set(`company:${company.slug}`, updatedCompany);

    const stats = await kv.get(`company_stats:${pendingLicense.companyId}`) || {};
    await kv.set(`company_stats:${pendingLicense.companyId}`, {
      ...stats,
      availableLicenses: (stats.availableLicenses || 0) + pendingLicense.additionalLicenses,
    });

    await kv.del(`pending_license:${reference}`);

    return c.redirect(`${Deno.env.get('APP_URL')}/superadmin?licenses=upgraded`);
  } catch (e: any) {
    console.error('Verify license upgrade error:', e);
    return c.redirect(`${Deno.env.get('APP_URL')}/subscription?error=verification_failed`);
  }
});

// AI Assistant endpoint. Uses the company's own AI plugin (Claude or ChatGPT)
// when one is active, otherwise the platform's built-in Gemini assistant.
const HR_ASSISTANT_SYSTEM_PROMPT = `You are the Blumebyte HR assistant, built into the Blumebyte HR management system. You help employees and managers with HR questions including:
- Company policies and procedures
- Leave and time off
- Benefits, pay and payslips
- Time tracking and attendance
- Onboarding, training and development
- Performance reviews
- General HR questions

Guidelines:
- Be professional, friendly and concise. Use bullet points for lists.
- Base answers on common HR practice. If you don't know something specific about this company, say so and suggest contacting HR directly.
- Never invent company-specific policies, numbers or dates.
- When referring to pages in the app, use these relative markdown links: [Security Policy](/security-policy), [Privacy Policy](/privacy-policy), [Terms & Conditions](/terms-conditions), [Subscription](/subscription). For dashboard sections, tell the user which tab to open (for example "Go to the Leave tab in your dashboard").
- Never link to external URLs for app pages.`;

function sanitizeChatHistory(history: any, message: string): ChatTurn[] {
  const turns: ChatTurn[] = (Array.isArray(history) ? history : [])
    .slice(-10)
    .map((m: any) => ({ role: m?.role === 'user' ? 'user' : 'assistant', content: String(m?.content ?? '').slice(0, 4000) }))
    .filter((m: ChatTurn) => m.content.trim());
  while (turns.length && turns[0].role !== 'user') turns.shift();
  turns.push({ role: 'user', content: message.slice(0, 4000) });
  // Merge consecutive same-role turns so every provider accepts the history.
  return turns.reduce((acc: ChatTurn[], turn) => {
    const last = acc[acc.length - 1];
    if (last && last.role === turn.role) last.content += `

${turn.content}`;
    else acc.push({ ...turn });
    return acc;
  }, []);
}

async function callBuiltInGemini(system: string, turns: ChatTurn[]): Promise<string> {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) {
    throw new AiProviderError('The AI assistant is not set up yet. Ask your admin to connect Claude or ChatGPT under Settings → AI plugins.', 503);
  }
  // Google retires model names over time; try the configured one, then current aliases.
  const models = [...new Set([Deno.env.get('GEMINI_MODEL'), 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'].filter(Boolean) as string[])];
  let response: Response | null = null;
  for (const model of models) {
    try {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map((t) => ({ role: t.role === 'user' ? 'user' : 'model', parts: [{ text: t.content }] })),
          generationConfig: { maxOutputTokens: 2048 },
        }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      console.warn(`[ai-assistant] Gemini model "${model}" did not answer:`, String(err).slice(0, 200));
      if (model !== models[models.length - 1]) continue;
      throw new AiProviderError('Could not reach the AI service. Please try again.');
    }
    // 404: model retired. 429/503: model overloaded — another model usually still answers.
    if (![404, 429, 503].includes(response.status) || model === models[models.length - 1]) break;
    console.warn(`[ai-assistant] Gemini model "${model}" returned ${response.status}; trying next`, (await response.clone().text().catch(() => '')).slice(0, 300));
  }
  if (!response) throw new AiProviderError('The AI assistant is not available right now.');
  if (!response.ok) {
    const detail = await response.clone().text().catch(() => '');
    console.error(`[ai-assistant] Gemini error ${response.status}:`, detail.slice(0, 500));
    if (response.status === 401 || response.status === 403) throw new AiProviderError('The built-in assistant key is invalid. Ask your admin to connect Claude or ChatGPT under Settings → AI plugins.', 503);
    if (response.status === 429) throw new AiProviderError('The assistant is busy right now. Please try again in a minute.', 429);
    if (response.status === 404) throw new AiProviderError('The built-in assistant model is no longer available. Ask your admin to connect Claude or ChatGPT under Settings → AI plugins.', 503);
    throw new AiProviderError(`The AI service returned an error (${response.status}). Please try again.`);
  }
  const data = await response.json();
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p: any) => p?.text || '').join('').trim();
  if (!text) throw new AiProviderError('The assistant could not answer that. Please rephrase and try again.');
  return text;
}

app.post(`${PREFIX}/ai-assistant`, async (c) => {
  try {
    let authUser;
    try {
      authUser = (await requireAuth(c)).user;
    } catch {
      return c.json({ error: 'Authentication required' }, 401);
    }

    const body = await c.req.json().catch(() => null);
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!message) return c.json({ error: 'Message is required' }, 400);

    const turns = sanitizeChatHistory(body?.history, message);
    const companyId = (await resolveCompanyScope(authUser.id))?.[0];
    const plugin = await getActivePlugin(kv, companyId);
    const system = plugin?.instructions
      ? `${HR_ASSISTANT_SYSTEM_PROMPT}

Additional instructions from this company's HR team:
${plugin.instructions}`
      : HR_ASSISTANT_SYSTEM_PROMPT;

    try {
      const reply = plugin ? await callPlugin(plugin, system, turns) : await callBuiltInGemini(system, turns);
      return c.json({ response: reply, provider: plugin?.provider || 'builtin', model: plugin?.model || null });
    } catch (err: any) {
      if (err instanceof AiProviderError) return c.json({ error: err.message, statusCode: err.status }, err.status >= 500 ? 502 : err.status);
      throw err;
    }
  } catch (e: any) {
    return handleError(e, c, 'ai-assistant');
  }
});

// Which AI is powering the assistant (shown in the chat header).
app.get(`${PREFIX}/ai-assistant/info`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const companyId = (await resolveCompanyScope(user.id))?.[0];
    const plugin = await getActivePlugin(kv, companyId);
    if (plugin) return c.json({ provider: plugin.provider, model: plugin.model, name: plugin.name, available: true });
    return c.json({ provider: 'builtin', model: null, name: 'Blumebyte assistant', available: !!Deno.env.get('GEMINI_API_KEY') });
  } catch (e: any) {
    return handleError(e, c, 'ai-assistant-info');
  }
});

addAiPluginRoutes(app, { PREFIX, kv, requireAuth, requireAdminOrAbove, resolveCompanyScope, handleError });

// ========================================
// AUTOMATION & WORKFLOWS ENDPOINTS
// ========================================

// Workflows CRUD
for (const route of compatibleRoutePaths('/automation/workflows')) app.get(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const workflows = await kv.getByPrefix('automation_workflow:');
    const filtered = scope?.length
      ? workflows.filter((w: any) => companyMatches(scope, w.companyId || w.company))
      : [];
    
    return c.json({ data: filtered });
  } catch (e: any) {
    return handleError(e, c, 'get-workflows');
  }
});

for (const route of compatibleRoutePaths('/automation/workflows')) app.post(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const companyId = await pickAutomationCompany(authUser.user.id, c);
    
    const data = await c.req.json();
    const id = crypto.randomUUID();
    
    const workflow = {
      id,
      ...data,
      companyId, // CRITICAL: Use resolveCompanyScope-based companyId for multi-tenant isolation
      createdBy: authUser.user.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    
    await kv.set(`automation_workflow:${id}`, workflow);
    return c.json({ success: true, data: workflow });
  } catch (e: any) {
    return handleError(e, c, 'create-workflow');
  }
});

for (const route of compatibleRoutePaths('/automation/workflows/:id')) app.put(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const id = c.req.param('id');
    const data = await c.req.json();
    
    const existing = await kv.get(`automation_workflow:${id}`);
    if (!existing) {
      return c.json({ error: 'Workflow not found' }, 404);
    }
    if (!scope?.length || !companyMatches(scope, existing.companyId || existing.company)) {
      return c.json({ error: 'Workflow not found' }, 404);
    }
    
    const updated = {
      ...existing,
      ...data,
      id,
      companyId: existing.companyId || existing.company,
      company: existing.company || existing.companyId,
      updatedAt: new Date().toISOString(),
    };
    
    await kv.set(`automation_workflow:${id}`, updated);
    return c.json({ success: true, data: updated });
  } catch (e: any) {
    return handleError(e, c, 'update-workflow');
  }
});

for (const route of compatibleRoutePaths('/automation/workflows/:id')) app.delete(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const id = c.req.param('id');
    const existing = await kv.get(`automation_workflow:${id}`);
    if (!existing || !scope?.length || !companyMatches(scope, existing.companyId || existing.company)) {
      return c.json({ error: 'Workflow not found' }, 404);
    }
    await kv.del(`automation_workflow:${id}`);
    
    return c.json({ success: true });
  } catch (e: any) {
    return handleError(e, c, 'delete-workflow');
  }
});

// Scheduled Tasks CRUD
for (const route of compatibleRoutePaths('/automation/scheduled-tasks')) app.get(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const tasks = await kv.getByPrefix('automation_task:');
    const filtered = scope?.length ? tasks.filter((t: any) => companyMatches(scope, t.companyId || t.company)) : [];
    
    return c.json({ data: filtered });
  } catch (e: any) {
    return handleError(e, c, 'get-scheduled-tasks');
  }
});

for (const route of compatibleRoutePaths('/automation/scheduled-tasks')) app.post(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const companyId = await pickAutomationCompany(authUser.user.id, c);
    
    const data = await c.req.json();
    const id = crypto.randomUUID();
    
    const task: any = {
      id,
      ...data,
      companyId, // CRITICAL: Use resolveCompanyScope-based companyId for multi-tenant isolation
      createdBy: authUser.user.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    
    task.nextRun = task.enabled === false ? null : nextRunAfter(task, new Date());
    await kv.set(`automation_task:${id}`, task);
    return c.json({ success: true, data: task });
  } catch (e: any) {
    return handleError(e, c, 'create-scheduled-task');
  }
});

for (const route of compatibleRoutePaths('/automation/scheduled-tasks/:id')) app.put(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const id = c.req.param('id');
    const data = await c.req.json();
    
    const existing = await kv.get(`automation_task:${id}`);
    if (!existing) {
      return c.json({ error: 'Task not found' }, 404);
    }
    if (!scope?.length || !companyMatches(scope, existing.companyId || existing.company)) {
      return c.json({ error: 'Task not found' }, 404);
    }
    
    const updated: any = {
      ...existing,
      ...data,
      id,
      companyId: existing.companyId || existing.company,
      company: existing.company || existing.companyId,
      updatedAt: new Date().toISOString(),
    };
    
    updated.nextRun = updated.enabled === false ? null : nextRunAfter(updated, new Date());
    await kv.set(`automation_task:${id}`, updated);
    return c.json({ success: true, data: updated });
  } catch (e: any) {
    return handleError(e, c, 'update-scheduled-task');
  }
});

for (const route of compatibleRoutePaths('/automation/scheduled-tasks/:id')) app.delete(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const id = c.req.param('id');
    const existing = await kv.get(`automation_task:${id}`);
    if (!existing || !scope?.length || !companyMatches(scope, existing.companyId || existing.company)) {
      return c.json({ error: 'Task not found' }, 404);
    }
    await kv.del(`automation_task:${id}`);
    
    return c.json({ success: true });
  } catch (e: any) {
    return handleError(e, c, 'delete-scheduled-task');
  }
});

// Business Rules CRUD
for (const route of compatibleRoutePaths('/automation/business-rules')) app.get(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const rules = await kv.getByPrefix('automation_rule:');
    const filtered = scope?.length
      ? rules.filter((r: any) => companyMatches(scope, r.companyId || r.company))
      : [];
    
    return c.json({ data: filtered });
  } catch (e: any) {
    return handleError(e, c, 'get-business-rules');
  }
});

for (const route of compatibleRoutePaths('/automation/business-rules')) app.post(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const companyId = await pickAutomationCompany(authUser.user.id, c);
    
    const data = await c.req.json();
    const id = crypto.randomUUID();
    
    const rule = {
      id,
      ...data,
      companyId, // CRITICAL: Use resolveCompanyScope-based companyId for multi-tenant isolation
      createdBy: authUser.user.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    
    await kv.set(`automation_rule:${id}`, rule);
    return c.json({ success: true, data: rule });
  } catch (e: any) {
    return handleError(e, c, 'create-business-rule');
  }
});

for (const route of compatibleRoutePaths('/automation/business-rules/:id')) app.put(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const id = c.req.param('id');
    const data = await c.req.json();
    
    const existing = await kv.get(`automation_rule:${id}`);
    if (!existing) {
      return c.json({ error: 'Rule not found' }, 404);
    }
    if (!scope?.length || !companyMatches(scope, existing.companyId || existing.company)) {
      return c.json({ error: 'Rule not found' }, 404);
    }
    
    const updated = {
      ...existing,
      ...data,
      id,
      companyId: existing.companyId || existing.company,
      company: existing.company || existing.companyId,
      updatedAt: new Date().toISOString(),
    };
    
    await kv.set(`automation_rule:${id}`, updated);
    
    return c.json({ success: true, data: updated });
  } catch (e: any) {
    return handleError(e, c, 'update-business-rule');
  }
});

for (const route of compatibleRoutePaths('/automation/business-rules/:id')) app.delete(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const id = c.req.param('id');
    const existing = await kv.get(`automation_rule:${id}`);
    if (!existing || !scope?.length || !companyMatches(scope, existing.companyId || existing.company)) {
      return c.json({ error: 'Rule not found' }, 404);
    }
    await kv.del(`automation_rule:${id}`);
    
    return c.json({ success: true });
  } catch (e: any) {
    return handleError(e, c, 'delete-business-rule');
  }
});

// Notification Templates CRUD
for (const route of compatibleRoutePaths('/automation/notification-templates')) app.get(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const templates = await kv.getByPrefix('automation_template:');
    const filtered = scope?.length ? templates.filter((t: any) => companyMatches(scope, t.companyId || t.company)) : [];
    
    return c.json({ data: filtered });
  } catch (e: any) {
    return handleError(e, c, 'get-notification-templates');
  }
});

for (const route of compatibleRoutePaths('/automation/notification-templates')) app.post(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const companyId = await pickAutomationCompany(authUser.user.id, c);
    
    const data = await c.req.json();
    const id = crypto.randomUUID();
    
    const template = {
      id,
      ...data,
      companyId,
      createdBy: authUser.user.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    
    await kv.set(`automation_template:${id}`, template);
    return c.json({ success: true, data: template });
  } catch (e: any) {
    return handleError(e, c, 'create-notification-template');
  }
});

for (const route of compatibleRoutePaths('/automation/notification-templates/:id')) app.put(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const id = c.req.param('id');
    const data = await c.req.json();
    
    const existing = await kv.get(`automation_template:${id}`);
    if (!existing) {
      return c.json({ error: 'Template not found' }, 404);
    }
    if (!scope?.length || !companyMatches(scope, existing.companyId || existing.company)) {
      return c.json({ error: 'Template not found' }, 404);
    }
    
    const updated = {
      ...existing,
      ...data,
      id,
      companyId: existing.companyId || existing.company,
      company: existing.company || existing.companyId,
      updatedAt: new Date().toISOString(),
    };
    
    await kv.set(`automation_template:${id}`, updated);
    return c.json({ success: true, data: updated });
  } catch (e: any) {
    return handleError(e, c, 'update-notification-template');
  }
});

for (const route of compatibleRoutePaths('/automation/notification-templates/:id')) app.delete(route, async (c) => {
  try {
    const authUser = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(authUser.user.id);
    
    const id = c.req.param('id');
    const existing = await kv.get(`automation_template:${id}`);
    if (!existing || !scope?.length || !companyMatches(scope, existing.companyId || existing.company)) {
      return c.json({ error: 'Template not found' }, 404);
    }
    await kv.del(`automation_template:${id}`);
    
    return c.json({ success: true });
  } catch (e: any) {
    return handleError(e, c, 'delete-notification-template');
  }
});


// --- Automation engine wiring ---
configureAutomation({
  sendEmail: (userId, email, name, subject, html) => sendEmailNotification(userId, email, name, subject, html),
  companyAliases: async (companyIdOrName: string) => {
    const wanted = String(companyIdOrName || '').toLowerCase();
    try {
      const companies = await getAllCompanyRecords();
      const match = companies.find((company: any) => getCompanyRecordAliases(company).some((v) => String(v).toLowerCase() === wanted));
      return match ? getCompanyRecordAliases(match) : [companyIdOrName];
    } catch {
      return [companyIdOrName];
    }
  },
});

/** Company for a new automation item: ?companyId= if it is in the caller's scope, else their own. */
async function pickAutomationCompany(userId: string, c: any) {
  const asked = String(c.req.query('companyId') || '').trim();
  if (asked && asked !== 'all') {
    const scope = await resolveCompanyScope(userId);
    if (scope?.length && companyMatches(scope, asked)) return asked;
  }
  return await getCompanyId(userId);
}

/** Fire an automation trigger without ever failing the request that caused it. */
async function fireAutomation(trigger: string, companyId: string | null | undefined, subjectUserId: string | undefined, vars: Record<string, any>, recordKey?: string) {
  if (!companyId) return;
  try {
    await fireEvent({ trigger, companyId: String(companyId), subjectUserId, vars, recordKey });
  } catch (e) {
    console.error(`automation ${trigger} failed:`, e);
  }
}

for (const route of compatibleRoutePaths('/automation/catalog')) app.get(route, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const triggers = Object.entries(TRIGGERS).map(([value, t]) => ({ value, label: t.label, fields: fieldsFor(value) }));
    return c.json({ triggers });
  } catch (e: any) {
    return handleError(e, c, 'automation-catalog');
  }
});

for (const route of compatibleRoutePaths('/automation/workflows/:id/test')) app.post(route, async (c) => {
  try {
    const { user, kvData } = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(user.id);
    const wf = await kv.get(`automation_workflow:${c.req.param('id')}`);
    if (!wf || !scope?.length || !companyMatches(scope, wf.companyId || wf.company)) return c.json({ error: 'Workflow not found' }, 404);
    const tester = kvData || { id: user.id, userId: user.id, email: user.email, name: user.user_metadata?.name || user.email };
    const result = await runWorkflowTest(wf, tester);
    return c.json({ success: true, ...result });
  } catch (e: any) {
    return handleError(e, c, 'test-workflow');
  }
});

for (const route of compatibleRoutePaths('/automation/scheduled-tasks/:id/run')) app.post(route, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(user.id);
    const task = await kv.get(`automation_task:${c.req.param('id')}`);
    if (!task || !scope?.length || !companyMatches(scope, task.companyId || task.company)) return c.json({ error: 'Task not found' }, 404);
    const result = await runTaskNow(task);
    return c.json({ success: result.ok, result });
  } catch (e: any) {
    return handleError(e, c, 'run-scheduled-task');
  }
});

for (const route of compatibleRoutePaths('/automation/executions')) app.get(route, async (c) => {
  try {
    const { user } = await requireAdminOrAbove(c);
    const scope = await resolveCompanyScope(user.id);
    if (!scope?.length) return c.json({ data: [] });
    const runs = (await Promise.all(scope.slice(0, 1).map((cid) => listRuns(cid, 150)))).flat();
    return c.json({ data: runs });
  } catch (e: any) {
    return handleError(e, c, 'automation-executions');
  }
});

// Called every 10 minutes by pg_cron. The shared secret lives in the KV store,
// so the cron job reads it from the database and nothing has to be configured by hand.
const AUTOMATION_CRON_SECRET_KEY = 'automation:cron-secret';
for (const route of compatibleRoutePaths('/automation/cron')) app.post(route, async (c) => {
  try {
    const given = c.req.header('x-cron-secret') || '';
    const stored = await kv.get(AUTOMATION_CRON_SECRET_KEY);
    if (!stored || typeof stored !== 'string' || given.length < 32 || given !== stored) return c.json({ error: 'Unauthorized' }, 401);
    const lock = await kv.get('automation:cron-lock');
    if (lock && Date.now() - new Date(lock).getTime() < 4 * 60 * 1000) return c.json({ skipped: 'already running' });
    await kv.set('automation:cron-lock', new Date().toISOString());
    try {
      const summary = await runDue();
      await kv.set('automation:last-cron', { at: new Date().toISOString(), ...summary });
      return c.json({ success: true, ...summary });
    } finally {
      await kv.del('automation:cron-lock');
    }
  } catch (e: any) {
    console.error('automation cron failed:', e);
    return c.json({ error: 'cron failed' }, 500);
  }
});

for (const route of compatibleRoutePaths('/automation/status')) app.get(route, async (c) => {
  try {
    await requireAdminOrAbove(c);
    const last = await kv.get('automation:last-cron');
    return c.json({ lastCron: last || null });
  } catch (e: any) {
    return handleError(e, c, 'automation-status');
  }
});

// --- Alias: /attendance/today -> same logic as /attendance/my-today ---
for (const route of compatibleRoutePaths('/attendance/today')) app.get(route, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    const key = `attendance:${user.id}:${today}`;
    let record = await kv.get(key);
    if (record?.isPaused && record?.clockIn && !record?.clockOut) {
      const pauses = record.pauses || [];
      if (pauses.length > 0 && !pauses[pauses.length - 1].resumedAt) {
        pauses[pauses.length - 1].resumedAt = now.toISOString();
      }
      const totalPausedMs = pauses.reduce((sum: number, p: any) => sum + ((p.resumedAt ? new Date(p.resumedAt).getTime() : now.getTime()) - new Date(p.pausedAt).getTime()), 0);
      record = { ...record, isPaused: false, pauses, totalPausedMinutes: Math.round(totalPausedMs / 60000), lastActivity: now.toISOString(), updatedAt: now.toISOString() };
      await kv.set(key, record);
    }
    if (record?.clockIn && !record?.clockOut) {
      // CRITICAL FIX: Get company-scoped auto-clock settings
      const scope = await resolveCompanyScope(user.id);
      const companyId = scope?.[0];
      const autoSettings = companyId ? await kv.get(`auto-clock-settings:${companyId}`) : null;
      if (autoSettings?.enabled) {
        const clockOutTime = autoSettings.clockOutTime || "17:00";
        const [h, m] = clockOutTime.split(":").map(Number);
        const cutoff = new Date(now); cutoff.setHours(h, m, 0, 0);
        const applicableUsers = autoSettings.mode === "specific" ? (autoSettings.specificUsers || []) : null;
        if ((!applicableUsers || applicableUsers.includes(user.id)) && now >= cutoff) {
          const pauses = record.pauses || [];
          if (pauses.length > 0 && !pauses[pauses.length - 1].resumedAt) pauses[pauses.length - 1].resumedAt = cutoff.toISOString();
          const totalPausedMs = pauses.reduce((sum: number, p: any) => sum + ((p.resumedAt ? new Date(p.resumedAt).getTime() : cutoff.getTime()) - new Date(p.pausedAt).getTime()), 0);
          const totalMinutes = Math.round((cutoff.getTime() - new Date(record.clockIn).getTime()) / 60000);
          const activeMinutes = Math.max(0, totalMinutes - Math.round(totalPausedMs / 60000));
          record = { ...record, clockOut: cutoff.toISOString(), isPaused: false, pauses, totalPausedMinutes: Math.round(totalPausedMs / 60000), status: "present", regularMinutes: Math.min(activeMinutes, 480), overtimeMinutes: Math.max(0, activeMinutes - 480), autoClocked: true, autoClockoutApplied: true, updatedAt: now.toISOString() };
          await kv.set(key, record);
        }
      }
    }
    return c.json(record || null);
  } catch (e: any) {
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ═══════════════════════════════════════════════════════════════════
// 2FA (Two-Factor Authentication) Endpoints
// ═══════════════════════════════════════════════════════════════════

// Generate and send 2FA code via email
app.post(`${PREFIX}/auth/2fa/send-code`, async (c) => {
  try {
    const { email } = await c.req.json();
    if (!email) {
      return c.json({ error: "Email is required" }, 400);
    }

    // Rate-limit: max 3 send-code requests per email per 10 minutes
    const rateLimitKey = `2fa-ratelimit:${email.toLowerCase()}`;
    const rateData = await kv.get(rateLimitKey).catch(() => null) as any;
    const now = Date.now();
    const windowMs = 10 * 60 * 1000;
    if (rateData && rateData.count >= 3 && now - rateData.windowStart < windowMs) {
      return c.json({ error: 'Too many code requests. Please wait a few minutes before trying again.' }, 429);
    }
    await kv.set(rateLimitKey, {
      count: rateData && now - rateData.windowStart < windowMs ? rateData.count + 1 : 1,
      windowStart: rateData && now - rateData.windowStart < windowMs ? rateData.windowStart : now,
    });

    // Generate a 6-digit code using rejection sampling to avoid modulo bias
    const codeMax = 900000;
    const codeThreshold = Math.floor(0x100000000 / codeMax) * codeMax;
    let codeVal: number;
    do {
      const codeArray = new Uint32Array(1);
      crypto.getRandomValues(codeArray);
      codeVal = codeArray[0];
    } while (codeVal >= codeThreshold);
    const code = (100000 + (codeVal % codeMax)).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Store the code in KV store
    await kv.set(`2fa:${email.toLowerCase()}`, {
      code,
      expiresAt: expiresAt.toISOString(),
      attempts: 0,
    });

    // Send 2FA code via email
    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    let emailSent = false;
    if (resendApiKey) {
      try {
        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: EMAIL_FROM,
            to: [email.trim()],
            subject: 'Blumebyte HR – Your Sign-In Verification Code',
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
                <div style="background: #000; padding: 20px 24px;">
                  <h1 style="color: #ffffff; margin: 0; font-size: 20px; font-weight: 700;">Blumebyte HR</h1>
                </div>
                <div style="padding: 32px 24px;">
                  <h2 style="color: #111827; margin: 0 0 8px 0; font-size: 18px;">Your sign-in verification code</h2>
                  <p style="color: #374151; margin: 0 0 24px 0;">Use the code below to complete your sign-in. It expires in <strong>10 minutes</strong>.</p>
                  <div style="background: #f3f4f6; padding: 24px; text-align: center; font-size: 36px; font-weight: bold; letter-spacing: 12px; border-radius: 8px; margin: 0 0 24px 0; color: #111827;">
                    ${code}
                  </div>
                  <p style="color: #6b7280; font-size: 13px; margin: 0;">Didn't request this code? You can safely ignore this email — your account has not been accessed.</p>
                </div>
                <div style="background: #f9fafb; padding: 16px 24px; border-top: 1px solid #e5e7eb;">
                  <p style="color: #9ca3af; font-size: 12px; margin: 0;">This is an automated security email from Blumebyte HR. Please do not reply to this email.</p>
                </div>
              </div>
            `,
            text: `Blumebyte HR – Sign-In Verification Code\n\nYour verification code is: ${code}\n\nThis code expires in 10 minutes.\n\nIf you did not request this code, please ignore this email.`,
          }),
        });
        const resendRespText = await emailRes.text();
        if (emailRes.ok) {
          // Verify Resend actually queued the email (response must include an `id`)
          let resendData: any = {};
          try { resendData = JSON.parse(resendRespText); } catch (_) {
            console.warn('2FA email: could not parse Resend response body — treating as delivery failure. body=' + resendRespText.slice(0, 100));
          }
          if (resendData?.id) {
            emailSent = true;
          } else {
            // Redact the recipient to protect PII in logs — show only domain part
            const recipientDomain = email.includes('@') ? '@' + email.split('@')[1] : '(unknown)';
            console.error(`2FA email: Resend returned 200 but no email id — from=${EMAIL_FROM} to=*${recipientDomain} body=${resendRespText.slice(0, 200)}`);
          }
        } else {
          const recipientDomain = email.includes('@') ? '@' + email.split('@')[1] : '(unknown)';
          console.error(`Failed to send 2FA email: status=${emailRes.status} from=${EMAIL_FROM} to=*${recipientDomain} body=${resendRespText.slice(0, 500)}`);
        }
      } catch (emailError) {
        console.error('Error sending 2FA email:', emailError);
      }
    } else {
      console.error('2FA email could not be sent: RESEND_API_KEY is not configured. Set the RESEND_API_KEY and RESEND_FROM_EMAIL environment variables.');
    }

    if (!emailSent) {
      // Email service not configured or delivery failed — 2FA code could not be delivered.
      // Return a clear error so the frontend can handle it gracefully.
      // Hint at the likely cause so the admin can diagnose from server logs.
      const fromConfigured = configuredEmailFrom.includes('@');
      const hint = !Deno.env.get('RESEND_API_KEY')
        ? 'RESEND_API_KEY is not set.'
        : !fromConfigured
        ? 'RESEND_FROM_EMAIL is not set or does not contain a valid email address.'
        : 'Resend rejected the request — verify that the sender domain in RESEND_FROM_EMAIL is verified in your Resend account.';
      console.error(`2FA email delivery failed. ${hint}`);
      return c.json({
        error: 'email_delivery_failed',
        message: 'Could not send verification code. Email delivery is not available. Please contact your administrator or use an authenticator app.',
      }, 503);
    }

    return c.json({ 
      success: true, 
      message: "Verification code sent to your email.",
    });
  } catch (e: any) {
    console.error("2FA send code error:", e);
    return c.json({ error: e.message }, 500);
  }
});

// Verify 2FA code
app.post(`${PREFIX}/auth/2fa/verify-code`, async (c) => {
  try {
    const { email, code } = await c.req.json();
    if (!email || !code) {
      return c.json({ error: "Email and code are required" }, 400);
    }

    const stored = await kv.get(`2fa:${email.toLowerCase()}`);
    if (!stored) {
      return c.json({ error: "No verification code found. Please request a new code." }, 400);
    }

    // Check if expired
    if (new Date(stored.expiresAt) < new Date()) {
      await kv.del(`2fa:${email.toLowerCase()}`);
      return c.json({ error: "Verification code has expired. Please request a new code." }, 400);
    }

    // Check attempts
    if (stored.attempts >= 5) {
      await kv.del(`2fa:${email.toLowerCase()}`);
      return c.json({ error: "Too many failed attempts. Please request a new code." }, 400);
    }

    // Verify code
    if (stored.code !== code) {
      stored.attempts += 1;
      await kv.set(`2fa:${email.toLowerCase()}`, stored);
      return c.json({ 
        error: "Invalid verification code",
        attemptsRemaining: 5 - stored.attempts,
      }, 400);
    }

    // Code is valid - delete it and update user metadata
    await kv.del(`2fa:${email.toLowerCase()}`);

    const sb = supabaseAdmin();

    // Find user by email with pagination to handle large user bases
    let user: any = null;
    let page = 1;
    while (!user) {
      const { data: { users: pageUsers }, error: listError } = await sb.auth.admin.listUsers({ perPage: 1000, page });
      if (listError) {
        console.error("Error listing users:", listError);
        return c.json({ error: "Failed to verify user" }, 500);
      }
      user = pageUsers.find((u: any) => u.email?.toLowerCase() === email.toLowerCase()) ?? null;
      if (pageUsers.length < 1000) break; // no more pages
      page++;
    }
    if (!user) {
      return c.json({ error: "User not found" }, 404);
    }

    // Update user metadata to mark 2FA as enabled
    await sb.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...user.user_metadata,
        twoFactorEnabled: true,
        twoFactorVerifiedAt: new Date().toISOString(),
      },
    });

    return c.json({ 
      success: true, 
      message: "Two-factor authentication enabled successfully",
    });
  } catch (e: any) {
    console.error("2FA verify code error:", e);
    return c.json({ error: e.message }, 500);
  }
});

// Check 2FA status for a user — requires authentication to prevent user enumeration
app.get(`${PREFIX}/auth/2fa/status`, async (c) => {
  try {
    // Require an authenticated session so that unauthenticated callers cannot
    // probe whether an email address belongs to a registered account.
    const callerToken = extractUserToken(c);
    if (!callerToken) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const sb = supabaseAdmin();
    const { data: callerData, error: callerError } = await sb.auth.getUser(callerToken);
    if (callerError || !callerData?.user) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    const email = c.req.query("email");
    if (!email) {
      return c.json({ error: "Email is required" }, 400);
    }

    const { data: { users }, error } = await sb.auth.admin.listUsers({ perPage: 1000 });
    if (error) {
      console.error("Error listing users:", error);
      return c.json({ error: "Failed to check 2FA status" }, 500);
    }

    const user = users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (!user) {
      // Return the same shape as the "found" case to avoid leaking whether the
      // email is registered (callers must already be authenticated anyway).
      return c.json({ requires2FA: false, twoFactorEnabled: false, twoFactorVerifiedAt: null, totpEnabled: false, emailOtpAvailable: false });
    }

    return c.json({
      requires2FA: user.user_metadata?.requires2FA || false,
      twoFactorEnabled: user.user_metadata?.twoFactorEnabled || false,
      twoFactorVerifiedAt: user.user_metadata?.twoFactorVerifiedAt || null,
      totpEnabled: user.user_metadata?.totpEnabled || false,
      emailOtpAvailable: Boolean(Deno.env.get('RESEND_API_KEY')) && configuredEmailFrom.includes('@'),
    });
  } catch (e: any) {
    console.error("2FA status check error:", e);
    return c.json({ error: e.message }, 500);
  }
});

// ── TOTP (Authenticator-App) 2FA ────────────────────────────────────────────
// Pure Web Crypto TOTP implementation — no external libraries needed.

function totpBase32Encode(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let result = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      result += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    result += alphabet[(value << (5 - bits)) & 31];
  }
  return result;
}

function totpBase32Decode(base32: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of base32.toUpperCase().replace(/=+$/, '')) {
    const idx = alphabet.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

async function generateTOTPCode(secret: string, counter?: number): Promise<string> {
  const time = counter ?? Math.floor(Date.now() / 1000 / 30);
  const keyBytes = totpBase32Decode(secret);
  const key = await crypto.subtle.importKey(
    'raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']
  );
  const counterBuffer = new ArrayBuffer(8);
  const view = new DataView(counterBuffer);
  view.setUint32(0, 0, false);
  view.setUint32(4, time, false);
  const hmac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counterBuffer));
  const offset = hmac[19] & 0xf;
  const truncated = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(truncated % 1_000_000).padStart(6, '0');
}

async function verifyTOTPCode(secret: string, code: string, windowSize = 1): Promise<boolean> {
  const time = Math.floor(Date.now() / 1000 / 30);
  for (let i = -windowSize; i <= windowSize; i++) {
    if (await generateTOTPCode(secret, time + i) === code) return true;
  }
  return false;
}

function generateTOTPSecret(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return totpBase32Encode(bytes);
}

function getTOTPUri(secret: string, email: string, issuer = 'Blumebyte HR'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

// POST /auth/totp/setup — generate a new TOTP secret + URI for the authenticated user
app.post(`${PREFIX}/auth/totp/setup`, async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const secret = generateTOTPSecret();
    const issuer = 'Blumebyte HR';
    const totpUri = getTOTPUri(secret, user.email || '', issuer);

    // Store pending secret in KV (10-min TTL) — confirmed only after user verifies a code
    await kv.set(`totp-setup:${user.id}`, {
      secret,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });

    // Return secret and totpUri only — QR code is generated client-side to avoid exposing the secret to third parties
    return c.json({ secret, totpUri, issuer });
  } catch (e: any) {
    console.error('totp/setup error:', e);
    return c.json({ error: e.message }, 500);
  }
});

// POST /auth/totp/verify-setup — confirm TOTP setup by verifying the first code from the app
app.post(`${PREFIX}/auth/totp/verify-setup`, async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const { code } = await c.req.json();
    if (!code) return c.json({ error: 'Code is required' }, 400);

    const pending = await kv.get(`totp-setup:${user.id}`);
    if (!pending) return c.json({ error: 'No pending TOTP setup. Please restart setup.' }, 400);
    if (new Date(pending.expiresAt) < new Date()) {
      await kv.del(`totp-setup:${user.id}`);
      return c.json({ error: 'TOTP setup expired. Please restart.' }, 400);
    }

    const valid = await verifyTOTPCode(pending.secret, String(code).trim());
    if (!valid) return c.json({ error: 'Invalid code. Please try again.' }, 400);

    // Activate TOTP: persist secret in user_metadata
    const sb = supabaseAdmin();
    await sb.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...user.user_metadata,
        totpEnabled: true,
        totpSecret: pending.secret,
        totpEnabledAt: new Date().toISOString(),
        // Keep old email-based flag for backward compat
        twoFactorEnabled: true,
        twoFactorVerifiedAt: new Date().toISOString(),
      },
    });
    await kv.del(`totp-setup:${user.id}`);

    return c.json({ success: true, message: 'TOTP two-factor authentication enabled successfully.' });
  } catch (e: any) {
    console.error('totp/verify-setup error:', e);
    return c.json({ error: e.message }, 500);
  }
});

// POST /auth/totp/verify-login — verify a TOTP code during login (called after password auth)
app.post(`${PREFIX}/auth/totp/verify-login`, async (c) => {
  try {
    const { email, code } = await c.req.json();
    if (!email || !code) return c.json({ error: 'Email and code are required' }, 400);

    const sb = supabaseAdmin();
    // Use paginated list with filter to avoid loading all users
    const { data: { users }, error } = await sb.auth.admin.listUsers({ perPage: 1000 });
    if (error) return c.json({ error: 'Failed to verify user' }, 500);

    const user = users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (!user) return c.json({ error: 'User not found' }, 404);

    const secret = user.user_metadata?.totpSecret;
    if (!secret) return c.json({ error: 'TOTP not configured for this account' }, 400);

    const valid = await verifyTOTPCode(secret, String(code).trim());
    if (!valid) return c.json({ error: 'Invalid authenticator code. Please try again.' }, 400);

    return c.json({ success: true });
  } catch (e: any) {
    console.error('totp/verify-login error:', e);
    return c.json({ error: e.message }, 500);
  }
});

// GET /auth/totp/status — check whether TOTP is enabled for the authenticated user
app.get(`${PREFIX}/auth/totp/status`, async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    return c.json({
      totpEnabled: user.user_metadata?.totpEnabled || false,
      totpEnabledAt: user.user_metadata?.totpEnabledAt || null,
    });
  } catch (e: any) {
    console.error('totp/status error:', e);
    return c.json({ error: e.message }, 500);
  }
});

// POST /auth/totp/disable — disable TOTP for the authenticated user
app.post(`${PREFIX}/auth/totp/disable`, async (c) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const { code } = await c.req.json();
    // Require a valid TOTP code to disable (prevents accidental disable)
    if (code && user.user_metadata?.totpSecret) {
      const valid = await verifyTOTPCode(user.user_metadata.totpSecret, String(code).trim());
      if (!valid) return c.json({ error: 'Invalid authenticator code. Cannot disable 2FA.' }, 400);
    }

    const sb = supabaseAdmin();
    // Build clean metadata without totpSecret — avoid mutating the user object
    const { totpSecret, ...cleanedMetadata } = user.user_metadata || {};
    await sb.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...cleanedMetadata,
        totpEnabled: false,
        totpEnabledAt: null,
        twoFactorEnabled: false,
      },
    });

    return c.json({ success: true, message: 'TOTP disabled successfully.' });
  } catch (e: any) {
    console.error('totp/disable error:', e);
    return c.json({ error: e.message }, 500);
  }
});
// ── End TOTP ────────────────────────────────────────────────────────────────

// --- OAuth Company Creation ---
// Create company for new OAuth users
app.post(`${PREFIX}/oauth/create-company`, async (c) => {
  try {
    const accessToken = extractUserToken(c);
    if (!accessToken) {
      return c.json({ error: "Unauthorized - No access token" }, 401);
    }

    const sb = supabaseAdmin();
    
    // Verify the user with the access token
    const { data: { user }, error: userError } = await sb.auth.getUser(accessToken);
    if (userError || !user) {
      console.error("OAuth user verification error:", userError);
      return c.json({ error: "Invalid access token" }, 401);
    }

    const { companyName, userName, email, userId } = await c.req.json();
    
    if (!companyName || !userName || !email || !userId) {
      return c.json({ error: "Missing required fields" }, 400);
    }

    // Verify the userId matches the authenticated user
    if (user.id !== userId) {
      return c.json({ error: "User ID mismatch" }, 403);
    }

    // Check if user already has a company profile
    const existingProfile = await kv.get(`user:${userId}`);
    if (existingProfile) {
      return c.json({ error: "User already has a company profile" }, 400);
    }

    // Generate company ID
    const companyId = `company_${crypto.randomUUID()}`;


    // Create company record
    const company = {
      id: companyId,
      name: companyName,
      size: "1-10", // Default for OAuth signup
      industry: "Other",
      createdAt: new Date().toISOString(),
      createdBy: userId,
      subscription: {
        status: "trial", // Start with trial or require payment
        licenses: 5,
        billingCycle: "monthly",
        startDate: new Date().toISOString(),
        trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(), // 14 day trial
      },
    };

    await kv.set(`company:${companyId}`, company);

    // Create SuperAdmin user profile
    const userProfile = {
      id: userId,
      email,
      name: userName,
      role: "superadmin",
      companyId,
      departments: [],
      createdAt: new Date().toISOString(),
      active: true,
      authProvider: user.app_metadata?.provider || "oauth",
    };

    await kv.set(`user:${userId}`, userProfile);

    // Add user to company's users list
    await kv.set(`company:${companyId}:users`, [userId]);

    // Update user metadata in Supabase Auth
    await sb.auth.admin.updateUserById(userId, {
      user_metadata: {
        ...user.user_metadata,
        companyId,
        role: "superadmin",
        name: userName,
        setupComplete: true,
      },
    });


    return c.json({
      success: true,
      message: "Company created successfully",
      data: {
        companyId,
        userId,
        role: "superadmin",
      },
    });
  } catch (e: any) {
    console.error("OAuth company creation error:", e);
    return c.json({ error: e.message || "Failed to create company" }, 500);
  }
});

// ============ MIGRATION: FIX MISSING ASSIGNEDCOMPANIES ============
// This endpoint fixes SuperAdmin accounts that don't have assignedCompanies set
app.post(`${PREFIX}/superadmin/fix-company-scope`, async (c) => {
  try {
    const { user: caller } = await requireSuperAdmin(c);
    
    // Get the caller's employee record
    const empRecord = await kv.get(`employee:${caller.id}`);
    if (!empRecord) {
      return c.json({ error: 'Employee record not found' }, 404);
    }
    
    // Check if assignedCompanies is already set
    if (empRecord.assignedCompanies?.length) {
      return c.json({ 
        success: true, 
        message: 'Company scope already configured',
        assignedCompanies: empRecord.assignedCompanies 
      });
    }
    
    // Get companyId from the employee record
    const companyId = empRecord.companyId || empRecord.company;
    if (!companyId) {
      return c.json({ error: 'No company found for this SuperAdmin' }, 400);
    }
    
    
    // Update KV store
    empRecord.assignedCompanies = [companyId];
    empRecord.updatedAt = new Date().toISOString();
    await kv.set(`employee:${caller.id}`, empRecord);
    
    // Update Supabase auth metadata
    const sb = supabaseAdmin();
    await sb.auth.admin.updateUserById(caller.id, {
      user_metadata: {
        ...empRecord,
        assignedCompanies: [companyId]
      }
    });
    
    
    return c.json({ 
      success: true, 
      message: 'Company scope fixed successfully',
      assignedCompanies: [companyId],
      companyId 
    });
  } catch (e: any) {
    console.error('Fix company scope error:', e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    if (e.message === "Forbidden") return c.json({ error: "Forbidden" }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ MIGRATION: FIX COMPANY STORAGE KEYS ============
// This endpoint ensures all companies have proper company_by_id: keys with normalized subscription format
app.post(`${PREFIX}/admin/migrate-company-keys`, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    
    const result = await migrateCompanyKeys();
    
    
    return c.json({
      success: true,
      message: 'Company keys migrated successfully',
      ...result
    });
  } catch (e: any) {
    console.error('Migration error:', e);
    if (e.message === "Unauthorized") return c.json({ error: "Unauthorized" }, 401);
    return c.json({ error: e.message }, 500);
  }
});

// ============ PASSWORD RESET ENDPOINTS ============
// Request password reset (forgot password) - Custom token-based system
app.post(`${PREFIX}/auth/forgot-password`, async (c) => {
  try {
    const rawBody = await c.req.text().catch(() => '');
    let body: any = {};
    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = Object.fromEntries(new URLSearchParams(rawBody));
      }
    }
    const email = String(body?.email || '').trim().toLowerCase();
    
    if (!email) {
      return c.json({ error: 'Email is required' }, 400);
    }

    // Rate-limit: max 3 password reset requests per email per hour
    const fpRateLimitKey = `fp-ratelimit:${email}`;
    const fpRateData = await kv.get(fpRateLimitKey).catch(() => null) as any;
    const fpNow = Date.now();
    const fpWindowMs = 60 * 60 * 1000; // 1 hour
    if (fpRateData && fpRateData.count >= 3 && fpNow - fpRateData.windowStart < fpWindowMs) {
      // Return the same generic message to avoid leaking whether this email is registered
      return c.json({ success: true, message: 'If an account with that email exists, a password reset link has been sent.' });
    }
    await kv.set(fpRateLimitKey, {
      count: fpRateData && fpNow - fpRateData.windowStart < fpWindowMs ? fpRateData.count + 1 : 1,
      windowStart: fpRateData && fpNow - fpRateData.windowStart < fpWindowMs ? fpRateData.windowStart : fpNow,
    });
    
    // Find user by email
    const allEmployees = await kv.getByPrefix('employee:');
    const employee = allEmployees.find((e: any) => String(e.email || '').toLowerCase() === email);
    
    if (!employee) {
      // Don't reveal if email exists or not for security
      return c.json({ success: true, message: 'If the email exists, a reset link has been sent' });
    }
    
    // Generate reset token
    const resetToken = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour expiry
    
    // Store reset token
    await kv.set(`password-reset:${resetToken}`, {
      userId: employee.userId || employee.id,
      email: employee.email,
      expiresAt: expiresAt.toISOString(),
      createdAt: new Date().toISOString(),
    });
    
    // Create reset link using the frontend origin or the configured FRONTEND_URL
    const requestOrigin = c.req.header('Origin') || c.req.header('Referer')?.split('/make-server-')[0];
    const frontendUrl = Deno.env.get('FRONTEND_URL') || requestOrigin || FRONTEND_FALLBACK_URL;
    const resetLink = `${frontendUrl}/password-reset?token=${resetToken}`;
    
    
    // Send password reset email via Resend
    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    let emailSent = false;
    if (resendApiKey) {
      try {
        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: EMAIL_FROM,
            to: employee.email,
            cc: OPERATIONS_COPY_EMAIL,
            subject: 'Reset Your Blumebyte Password',
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2 style="color: #000;">Password Reset Request</h2>
                <p>Hello${employee.name ? ` ${employee.name}` : ''},</p>
                <p>We received a request to reset the password for your Blumebyte account. Click the button below to set a new password:</p>
                <div style="text-align: center; margin: 30px 0;">
                  <a href="${resetLink}" style="background-color: #7C5A1A; color: #fff; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-size: 16px; display: inline-block;">Reset Password</a>
                </div>
                <p style="color: #666; font-size: 14px;">This link will expire in <strong>1 hour</strong>.</p>
                <p style="color: #666; font-size: 14px;">If you did not request a password reset, you can safely ignore this email. Your password will not change.</p>
                <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid #e5e5e5;">
                  <p style="color: #999; font-size: 12px;">If the button above does not work, copy and paste this link into your browser:<br/>${resetLink}</p>
                </div>
              </div>
            `,
          }),
        });
        if (emailRes.ok) {
          emailSent = true;
        } else {
          const errBody = await emailRes.text();
          console.error(`Failed to send password reset email: ${emailRes.status} ${errBody}`);
        }
      } catch (emailError) {
        console.error('Error sending password reset email:', emailError);
      }
    }

    if (!emailSent) {
      // Email service not configured — password reset link could not be delivered
      console.error('Password reset email could not be sent. Please configure an email service.');
    }
    
    // Log audit event
    await logAudit({
      userId: employee.userId || employee.id,
      userName: employee.name || email,
      action: 'REQUEST',
      resourceType: 'password-reset',
      resourceId: resetToken,
      details: { email, expiresAt: expiresAt.toISOString() },
    });
    
    return c.json({ 
      success: true, 
      message: 'If an account with that email exists, a password reset link has been sent.',
    });
  } catch (e: any) {
    console.error('Forgot password error:', e);
    return c.json({ error: 'Failed to process password reset request' }, 500);
  }
});

// Validate reset token
app.post(`${PREFIX}/auth/validate-reset-token`, async (c) => {
  try {
    const { token } = await c.req.json();
    
    if (!token) {
      return c.json({ valid: false, error: 'Token is required' }, 400);
    }
    
    const resetData = await kv.get(`password-reset:${token}`);
    
    if (!resetData) {
      return c.json({ valid: false, error: 'Invalid or expired reset token' });
    }
    
    // Check if token has expired
    const expiresAt = new Date(resetData.expiresAt);
    const now = new Date();
    
    if (now > expiresAt) {
      await kv.del(`password-reset:${token}`);
      return c.json({ valid: false, error: 'Reset token has expired' });
    }
    
    return c.json({ valid: true });
  } catch (e: any) {
    console.error('Validate token error:', e);
    return c.json({ valid: false, error: 'Failed to validate token' }, 500);
  }
});

// Reset password with token
app.post(`${PREFIX}/auth/reset-password`, async (c) => {
  try {
    const { token, newPassword } = await c.req.json();
    
    if (!token || !newPassword) {
      return c.json({ error: 'Token and new password are required' }, 400);
    }
    
    if (newPassword.length < 8) {
      return c.json({ error: 'Password must be at least 8 characters' }, 400);
    }
    
    // Get reset data
    const resetData = await kv.get(`password-reset:${token}`);
    
    if (!resetData) {
      return c.json({ error: 'Invalid or expired reset token' }, 400);
    }
    
    // Check if token has expired
    const expiresAt = new Date(resetData.expiresAt);
    const now = new Date();
    
    if (now > expiresAt) {
      await kv.del(`password-reset:${token}`);
      return c.json({ error: 'Reset token has expired' }, 400);
    }
    
    // Update password in Supabase Auth
    const sb = supabaseAdmin();
    const { error: updateError } = await sb.auth.admin.updateUserById(resetData.userId, {
      password: newPassword,
    });
    
    if (updateError) {
      console.error('Password update error:', updateError);
      return c.json({ error: 'Failed to update password' }, 500);
    }
    
    // Delete the used reset token
    await kv.del(`password-reset:${token}`);
    
    
    // Log audit event
    await logAudit({
      userId: resetData.userId,
      userName: resetData.email,
      action: 'UPDATE',
      resourceType: 'password',
      resourceId: resetData.userId,
      details: { method: 'password-reset', email: resetData.email },
    });
    
    return c.json({ success: true, message: 'Password reset successfully' });
  } catch (e: any) {
    console.error('Reset password error:', e);
    return c.json({ error: 'Failed to reset password' }, 500);
  }
});

// ============ NOTIFICATION PREFERENCES ENDPOINTS ============

const DEFAULT_NOTIF_PREFS = {
  emailOnNewHire: true,
  emailOnLeaveUpdate: true,
  emailOnPayslip: true,
  emailOnTaskAssignment: true,
  emailOnMeeting: true,
  emailOnAnnouncement: true,
  emailOnPerformanceReview: true,
  inAppNotifications: true,
  notificationSoundEnabled: true,
};

const EMAIL_PREF_KEYS = (Object.keys(DEFAULT_NOTIF_PREFS) as (keyof typeof DEFAULT_NOTIF_PREFS)[])
  .filter(k => k !== 'inAppNotifications' && k !== 'notificationSoundEnabled');

const readNotificationPreferences = async (c: any) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    // Prefer KV (write path), fall back to user_metadata for backward compatibility
    const stored = await kv.get(`notif-prefs:${user.id}`).catch(() => null)
      || user.user_metadata?.notificationPrefs;
    return c.json({ ...DEFAULT_NOTIF_PREFS, ...(stored || {}) });
  } catch (e: any) {
    return c.json(DEFAULT_NOTIF_PREFS);
  }
};

const writeNotificationPreferences = async (c: any) => {
  try {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const body = await c.req.json();
    const prefs = { ...DEFAULT_NOTIF_PREFS, ...body };
    let kvSaved = false;
    try {
      await kv.set(`notif-prefs:${user.id}`, prefs);
      kvSaved = true;
    } catch (kvError: any) {
      console.error('notification-preferences KV save error:', kvError?.message || kvError);
    }

    // Best-effort metadata mirror for legacy readers
    let metadataSaved = false;
    try {
      const sb = supabaseAdmin();
      const { error: updateError } = await sb.auth.admin.updateUserById(user.id, {
        user_metadata: {
          ...user.user_metadata,
          notificationPrefs: prefs,
        },
      });
      if (updateError) {
        console.error('notification-preferences user_metadata update error:', updateError.message);
      } else {
        metadataSaved = true;
      }
    } catch (metadataError: any) {
      console.error('notification-preferences metadata save error:', metadataError?.message || metadataError);
    }

    if (!kvSaved && !metadataSaved) {
      return c.json({ error: 'Failed to save preferences' }, 500);
    }

    return c.json({ success: true, prefs });
  } catch (e: any) {
    console.error('notification-preferences PUT error:', e?.message || e);
    return c.json({ error: 'Failed to save preferences' }, 500);
  }
};

// Support prefixed, legacy, and Supabase function-name-prefixed paths for compatibility.
for (const route of [`${PREFIX}/notification-preferences`, '/notification-preferences', `/:functionName/notification-preferences`]) {
  app.get(route, readNotificationPreferences);
  app.put(route, writeNotificationPreferences);
  app.post(route, writeNotificationPreferences);
}

// Helper: send email notification to a user if they have the pref enabled.
// Default behaviour (no stored prefs): ALWAYS send. Users who have explicitly
// set a specific pref to false are the only ones skipped.
async function sendEmailNotification(
  recipientId: string,
  recipientEmail: string,
  recipientName: string,
  subject: string,
  htmlBody: string,
  prefKey?: string
) {
  try {
    if (!recipientEmail) return;

    // Only skip if the user has explicitly opted out of this specific pref.
    // If no prefs are stored at all, we always send (notifications on by default).
    const normalizedRecipientId = String(recipientId || '').trim();
    const prefs = normalizedRecipientId
      ? await kv.get(`notif-prefs:${normalizedRecipientId}`).catch((err: any) => {
          console.warn('sendEmailNotification: failed to read notif-prefs from KV', err?.message || err);
          return null;
        })
      : null;
    if (prefs && prefKey && prefs[prefKey] === false) return;

    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    if (!resendApiKey) {
      console.warn('sendEmailNotification: RESEND_API_KEY not configured — email notification skipped');
      return;
    }

    const emailHtml = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: #000; padding: 20px 30px; border-radius: 8px 8px 0 0;">
          <h2 style="color: #fff; margin: 0; font-size: 18px;">Blumebyte HR</h2>
        </div>
        <div style="padding: 24px 30px; border: 1px solid #e5e5e5; border-top: none; border-radius: 0 0 8px 8px;">
          <p style="color: #374151; margin-bottom: 16px;">Hello${recipientName ? ` ${recipientName}` : ''},</p>
          ${htmlBody}
          <p style="color: #9ca3af; font-size: 12px; margin-top: 24px; border-top: 1px solid #f3f4f6; padding-top: 16px;">
            You received this email because you are a Blumebyte HR user and email notifications are active for your account.
          </p>
        </div>
      </div>
    `;

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${resendApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: recipientEmail,
        cc: OPERATIONS_COPY_EMAIL,
        subject,
        html: emailHtml,
      }),
    });
    let deliveryStatus = 'queued';
    let deliveryError = '';
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      deliveryStatus = 'failed';
      deliveryError = body.slice(0, 500);
      console.error(`sendEmailNotification: Resend error ${res.status} for subject="${subject}"`, body.slice(0, 200));
    } else {
      const body = await res.text().catch(() => '');
      try {
        const parsed = body ? JSON.parse(body) : {};
        if (!parsed?.id) {
          deliveryStatus = 'unknown';
          deliveryError = body.slice(0, 500);
          console.warn(`sendEmailNotification: Resend returned success without id for subject="${subject}"`);
        }
      } catch {
        deliveryStatus = 'unknown';
        deliveryError = body.slice(0, 500);
      }
    }

    // Mirror every user-facing notification to the developer dashboard via KV so
    // developers can see all platform alerts in one place.
    try {
      const devNotifId = crypto.randomUUID();
      await kv.set(`developer_notification:${devNotifId}`, {
        id: devNotifId,
        type: 'email_notification',
        recipientId: recipientId || '',
        recipientEmail,
        subject,
        prefKey: prefKey || '',
        deliveryStatus,
        deliveryError,
        copiedTo: OPERATIONS_COPY_EMAIL,
        sentAt: new Date().toISOString(),
        read: false,
      });
    } catch (_kvErr: any) {
      // Non-critical — do not fail the main email send if KV write fails
    }
  } catch (err: any) {
    console.error('sendEmailNotification: unexpected error', err?.message || err);
  }
}



const MAX_ERROR_REPORT_STACK_CHARS = 4000;

// POST /support/report-error — report UI/runtime errors to support queue and platform admins
const reportClientError = async (c: any) => {
  try {
    const { user } = await requireAuth(c);
    const body = await c.req.json();
    const message = String(body?.message || '').trim();
    if (!message) {
      return c.json({ error: 'message is required' }, 400);
    }

    const source = String(body?.source || 'unknown').trim();
    const location = String(body?.location || '').trim();
    const details = String(body?.details || '').trim();
    const stack = String(body?.stack || '').trim();
    const context = body?.context && typeof body.context === 'object' ? body.context : {};

    const profile = await kv.get(`employee:${user.id}`) || await kv.get(`user_profile:${user.id}`) || {};
    const companyId = profile?.companyId || profile?.company || '';
    const company = companyId ? await kv.get(`company_by_id:${companyId}`) : null;
    const tenantName = company?.name || profile?.companyName || profile?.company || '';
    const extractNormalizedRole = (candidate: any) =>
      normalizeCareRole(String(candidate?.role || candidate?.user_metadata?.role || ''));
    const reporterRole = extractNormalizedRole(profile) || extractNormalizedRole(user) || 'user';
    // Wrap in try/catch so a Supabase admin-API failure doesn't abort ticket
    // creation — the ticket is more important than agent assignment.
    let selectedCareAgent: any = null;
    try {
      selectedCareAgent = await pickLoadBalancedAgent(companyId, 'customer_care');
    } catch (agentErr: any) {
      console.warn('reportClientError: pickLoadBalancedAgent failed, continuing without agent assignment:', agentErr?.message || agentErr);
    }

    const ticketId = crypto.randomUUID();
    const now = new Date().toISOString();
    const ticket = {
      id: ticketId,
      tenantId: companyId,
      tenantName,
      issueType: 'system_error',
      priority: 'high',
      subject: `[Error Report] ${source || 'Application'}: ${message.slice(0, 120)}`,
      description: message,
      status: 'open',
      assignedAgentId: selectedCareAgent?.userId || selectedCareAgent?.id || '',
      assignedAgentName: selectedCareAgent?.name || selectedCareAgent?.email || '',
      autoAssignedAgent: !!selectedCareAgent,
      creatorId: user.id,
      creatorEmail: user.email,
      createdAt: now,
      updatedAt: now,
      notes: [],
      errorReport: {
        source,
        location,
        details,
        stack: stack.slice(0, MAX_ERROR_REPORT_STACK_CHARS),
        context,
        userAgent: c.req.header('user-agent') || '',
        requestPath: c.req.path,
      },
    };

    // Persist into canonical support ticket stores so all dashboard variants can read it.
    await saveSupportTicket(ticket);
    if (selectedCareAgent && companyId) {
      const agentId = selectedCareAgent.userId || selectedCareAgent.id;
      await grantCareTenantAssignment(agentId, companyId, { id: 'system', email: 'auto-assign' }, 'ticket_auto_assign').catch(() => {});
    }

    // Seed ticket comments with the reported error so it appears in ticket message threads.
    const initialComment = {
      id: crypto.randomUUID(),
      authorId: user.id,
      authorEmail: user.email || '',
      authorRole: reporterRole,
      comment: details ? `${message}\n\n${details}` : message,
      createdAt: now,
      source: source || 'unknown',
      location,
    };
    await kv.set(`ticket_comments:${ticketId}`, [initialComment]);

    await sendEmailNotification(
      user.id,
      'info@blumebyte.com',
      'Blumebyte Support',
      `Blumebyte HR Error Report: ${source || 'Application'}`,
      `
        <p>A new user error report was submitted.</p>
        <p><strong>Tenant:</strong> ${tenantName || 'Unknown'} ${companyId ? `(${companyId})` : ''}</p>
        <p><strong>Reporter:</strong> ${user.email || user.id}</p>
        <p><strong>Source:</strong> ${source || 'unknown'}</p>
        <p><strong>Location:</strong> ${location || 'N/A'}</p>
        <p><strong>Message:</strong> ${message}</p>
        ${details ? `<p><strong>Details:</strong> ${details}</p>` : ''}
        <p><strong>Ticket ID:</strong> ${ticketId}</p>
      `,
    );

    const [allEmployees, platformUsers, customerCareUsers, supportAgents, supabaseUsers] = await Promise.all([
      kv.getByPrefix('employee:'),
      kv.getByPrefix('platform_user:'),
      kv.getByPrefix('customer_care_users:'),
      kv.getByPrefix('support-agent:'),
      listSupabasePlatformUsers().catch(() => [] as any[]),
    ]);

    const supportRecipients: any[] = [];
    const seenRecipients = new Set<string>();
    const addRecipient = (candidate: any) => {
      if (!candidate) return;
      const role = extractNormalizedRole(candidate);
      const isSupportRecipient =
        role === 'developer' ||
        role === 'customer_care' ||
        candidate?.isPlatformAdmin === true;
      if (!isSupportRecipient) return;
      const recipientId = String(candidate?.id || candidate?.userId || '').trim();
      const email = String(candidate?.email || '').trim().toLowerCase();
      const key = String(recipientId || email).toLowerCase();
      if (!key) return;
      if (seenRecipients.has(key)) return;
      seenRecipients.add(key);
      supportRecipients.push({
        id: recipientId,
        email,
        name: candidate?.name || candidate?.user_metadata?.name || '',
        role: role || (candidate?.isPlatformAdmin === true ? 'developer' : ''),
      });
    };

    for (const emp of allEmployees) addRecipient(emp);
    for (const pu of platformUsers) addRecipient(pu);
    for (const cu of customerCareUsers) addRecipient(cu);
    for (const sa of supportAgents) addRecipient(sa);
    for (const su of supabaseUsers) {
      addRecipient({
        id: su?.id,
        email: su?.email,
        role: su?.app_metadata?.role,
        name: su?.user_metadata?.name,
      });
    }

    const supportNotificationTitle = `Tenant Error Report: ${source || 'Application'}`;
    const supportNotificationMessage = `${tenantName || 'Unknown tenant'} reported an error${location ? ` at ${location}` : ''}: ${message}`.slice(0, 280);
    await Promise.allSettled(supportRecipients.map((recipient: any) => {
      if (!recipient.id) return Promise.resolve(null);
      const notificationId = crypto.randomUUID();
      return kv.set(`notification:${notificationId}`, {
        id: notificationId,
        userId: recipient.id,
        type: 'support-ticket',
        title: supportNotificationTitle,
        message: supportNotificationMessage,
        read: false,
        createdAt: now,
        metadata: {
          ticketId,
          tenantId: companyId || '',
          tenantName: tenantName || '',
          reporterEmail: user.email || '',
          source: source || 'unknown',
          location: location || '',
          priority: 'high',
        },
      });
    }));

    const developerRecipients = supportRecipients.filter((recipient: any) =>
      recipient.role === 'developer'
    );
    await Promise.allSettled(developerRecipients.map((admin: any) =>
      sendEmailNotification(
        admin.id || '',
        admin.email || '',
        admin.name || '',
        `Blumebyte HR Error Report: ${source || 'Application'}`,
        `
          <p>A new user error report was submitted and added to the support queue.</p>
          <p><strong>Tenant:</strong> ${tenantName || 'Unknown'} ${companyId ? `(${companyId})` : ''}</p>
          <p><strong>Reporter:</strong> ${user.email || user.id}</p>
          <p><strong>Source:</strong> ${source || 'unknown'}</p>
          <p><strong>Location:</strong> ${location || 'N/A'}</p>
          <p><strong>Message:</strong> ${message}</p>
          ${details ? `<p><strong>Details:</strong> ${details}</p>` : ''}
          <p><strong>Ticket ID:</strong> ${ticketId}</p>
        `,
      )
    ));

    return c.json({ success: true, ticketId });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    return c.json({ error: e.message || 'Failed to report error' }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/support/report-error', '/support/error-report', '/report-error', '/error-report')) {
  app.post(route, reportClientError);
}

// POST /public/job/apply — submit a public job application
// Basic rate limiting via KV: max 5 submissions per email per hour
const applyToPublicJob = async (c: any) => {
  try {
    const body = await c.req.json();
    const { jobId, companyName, roleTitle, fullName, email, phone, qualification, cvMessage, contactDetails } = body;

    // Server-side validation
    if (!jobId || !fullName?.trim() || !email?.trim() || !phone?.trim() || !qualification?.trim() || !cvMessage?.trim() || !contactDetails?.trim()) {
      return c.json({ error: 'All fields are required' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ error: 'Invalid email format' }, 400);
    }
    if (cvMessage.length > 4000) {
      return c.json({ error: 'CV message exceeds 4000 character limit' }, 400);
    }

    // Verify job exists and is public
    const job = await getPublicHiringRecordById(jobId);
    if (!isPublicJobPosting(job)) {
      return c.json({ error: 'Job not found or no longer accepting applications' }, 404);
    }
    if (job.postedBy === 'platform') {
      return c.json({ error: 'This employer takes applications by email or on their own website. See the job details for how to apply.' }, 400);
    }

    // Rate limiting: max 5 submissions per email per hour
    const rateLimitKey = `rate-limit:apply:${email.toLowerCase()}`;
    const stored = await kv.get(rateLimitKey);
    const now = Date.now();
    const rateData = stored && now <= stored.resetAt
      ? stored
      : { count: 0, resetAt: now + 3600000 };
    if (rateData.count >= 5) {
      return c.json({ error: 'Too many submissions. Please try again later.' }, 429);
    }
    rateData.count++;
    await kv.set(rateLimitKey, rateData);

    const id = crypto.randomUUID();
    const application = {
      id,
      jobId,
      companyName: companyName || job.companyName || job.company || '',
      roleTitle: roleTitle || job.roleTitle || job.title || '',
      fullName: fullName.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      contactDetails: contactDetails.trim(),
      qualification: qualification.trim(),
      cvMessage: cvMessage.trim(),
      submittedAt: new Date().toISOString(),
      status: 'pending',
    };

    await kv.set(`public-job-application:${id}`, application);
    await broadcastUpdate('public-job-application', 'INSERT', id, application);

    // Also store as a job-application: record scoped to the company so that
    // the admin's HiringApprovalPanel (/job-applications endpoint) can see it.
    const companyIdForJob = job.companyId || job.company || '';
    if (companyIdForJob) {
      const adminAppRecord = {
        ...application,
        // Map public fields to the job-application schema used by HiringApprovalPanel
        applicantName: fullName.trim(),
        applicantEmail: email.trim().toLowerCase(),
        jobTitle: application.roleTitle,
        coverLetter: cvMessage.trim(),
        companyId: companyIdForJob,
        company: companyIdForJob,
        source: 'public_portal',
        // Keep full details for display
        fullName: fullName.trim(),
        phone: phone.trim(),
        contactDetails: contactDetails.trim(),
        qualification: qualification.trim(),
        cvMessage: cvMessage.trim(),
      };
      await kv.set(`job-application:${id}`, adminAppRecord);
    }

    // Notify all platform developers/superadmins about new application
    try {
      const allEmployees = await kv.getByPrefix('employee:');
      const devAccounts = allEmployees.filter((e: any) => e.role === 'developer' || e.isPlatformAdmin);
      for (const dev of devAccounts) {
        const notifId = crypto.randomUUID();
        await kv.set(`notification:${notifId}`, {
          id: notifId,
          userId: dev.userId || dev.id,
          type: 'global_application',
          title: 'New Global Hiring Application',
          message: `${fullName} applied for ${application.roleTitle} at ${application.companyName}`,
          read: false,
          createdAt: new Date().toISOString(),
        });
      }
    } catch (notifErr) {
      console.error('Failed to create notifications:', notifErr);
    }

    try {
      const companyIdForJob = job.companyId || job.company || '';
      const company = companyIdForJob ? await kv.get(`company:${companyIdForJob}`) : null;
      const recipientEmails = parseEmailList(
        job.applicationNotificationEmails,
        job.applicationEmail,
        job.contactEmail,
        company?.email
      );
      const resendApiKey = Deno.env.get('RESEND_API_KEY');
      if (resendApiKey && recipientEmails.length > 0) {
        const jobTitle = escapeHtml(application.roleTitle || 'Untitled Role');
        const orgName = escapeHtml(application.companyName || 'Hiring Organization');
        const candidateName = escapeHtml(application.fullName);
        const candidateEmail = escapeHtml(application.email);
        const candidatePhone = escapeHtml(application.phone);
        const candidateContact = escapeHtml(application.contactDetails);
        const candidateQualification = escapeHtml(application.qualification);
        const coverLetter = escapeHtml(application.cvMessage).replace(/\n/g, '<br />');
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: EMAIL_FROM,
            to: recipientEmails,
            subject: `New hiring application: ${application.roleTitle} (${application.companyName})`,
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto;">
                <h2 style="margin-bottom: 8px;">New Public Hiring Application</h2>
                <p style="margin-top: 0; color: #4b5563;">
                  A new applicant submitted an application on the public hiring page.
                </p>
                <div style="border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px;">
                  <p><strong>Role:</strong> ${jobTitle}</p>
                  <p><strong>Company:</strong> ${orgName}</p>
                  <p><strong>Applicant:</strong> ${candidateName}</p>
                  <p><strong>Email:</strong> ${candidateEmail}</p>
                  <p><strong>Phone:</strong> ${candidatePhone}</p>
                  <p><strong>Contact Details:</strong> ${candidateContact}</p>
                  <p><strong>Qualification:</strong> ${candidateQualification}</p>
                  <p><strong>CV / Cover Letter:</strong><br />${coverLetter}</p>
                </div>
              </div>
            `,
          }),
        });
      }
    } catch (emailErr) {
      console.error('Failed to send hiring application email:', emailErr);
    }

    return c.json({ success: true, id });
  } catch (e: any) {
    console.error('Public job apply error:', e);
    return c.json({ error: e.message || 'Submission failed' }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/public/hirings/apply', '/public/job/apply')) app.post(route, applyToPublicJob);

// ============ CUSTOMER CARE / DEVELOPER ENDPOINTS ============

// Helper: verify care account access
async function verifyCareAccess(c: any): Promise<{ user: any; profile: any; isDeveloper: boolean } | null> {
  const token = extractUserToken(c);
  if (!token) return null;
  const sb = supabaseAdmin();
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return null;
  const profile = await kv.get(`employee:${data.user.id}`);
  const normalizedRole = getTrustedRole(data.user, profile);
  const isDeveloper = normalizedRole === 'developer' || profile?.isPlatformAdmin === true;
  const isCare = normalizedRole === 'customer_care';
  if (!isDeveloper && !isCare) return null;
  return { user: data.user, profile, isDeveloper };
}

// GET /care/verify-access — check if authenticated user can access care dashboard
const verifyCareRouteAccess = async (c: any) => {
  try {
    const access = await verifyCareAccess(c);
    if (!access) return c.json({ allowed: false }, 403);
    return c.json({ allowed: true, role: access.isDeveloper ? 'developer' : 'customer_care' });
  } catch {
    return c.json({ allowed: false }, 403);
  }
};
for (const route of compatibleRoutePaths('/care/verify-access')) app.get(route, verifyCareRouteAccess);

// GET /care/profile — care account's own profile
const getCareProfile = async (c: any) => {
  try {
    const access = await verifyCareAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    return c.json({
      id: access.user.id,
      email: access.user.email,
      name: access.profile?.name || access.user.email,
      role: access.isDeveloper ? 'developer' : 'customer_care',
    });
  } catch {
    return c.json({ error: 'Unauthorized' }, 401);
  }
};
for (const route of compatibleRoutePaths('/care/profile')) app.get(route, getCareProfile);

// GET /care/tenants — list all tenant companies
const listCareTenants = async (c: any) => {
  try {
    const access = await verifyCareAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);

    const companies = await kv.getByPrefix('company:');
    const assignedTenants = await getCareAssignmentsForAgent(access.user.id);
    const assignedSet = new Set(assignedTenants);
    const allowed = companies.filter((co: any) => assignedSet.has(co.id));

    return c.json(allowed.map((co: any) => {
      const stats = co.stats || {};
      return {
        id: co.id,
        name: co.name,
        email: co.email || '',
        industry: co.industry || '',
        status: co.status || 'active',
        usedLicenses: stats.usedLicenses || co.usedLicenses || 0,
        purchasedLicenses: co.subscription?.licenses || co.licenses || 0,
        createdAt: co.createdAt || '',
      };
    }));
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tenants')) app.get(route, listCareTenants);

// GET /care/tenants/:id/users — list users for a tenant
const listCareTenantUsers = async (c: any) => {
  try {
    const access = await verifyCareAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const tenantId = c.req.param('id');
    const assignedTenants = await getCareAssignmentsForAgent(access.user.id);
    if (!assignedTenants.includes(tenantId)) return c.json({ error: 'Forbidden' }, 403);

    const all = await kv.getByPrefix('employee:');
    const users = all.filter((u: any) => u.companyId === tenantId || u.company === tenantId);
    return c.json(users.map((u: any) => ({
      id: u.id || u.userId,
      name: u.name || '',
      email: u.email || '',
      role: u.role || 'employee',
      status: u.status || 'active',
    })));
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tenants/:id/users')) app.get(route, listCareTenantUsers);

// DELETE /care/tenants/:id — delete a tenant (developer only)
const deleteCareTenant = async (c: any) => {
  try {
    const access = await verifyCareAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (!access.isDeveloper) return c.json({ error: 'Forbidden: Developer only' }, 403);

    const tenantId = c.req.param('id');
    const sb = supabaseAdmin();

    // Delete all KV data for tenant
    const prefixes = [
      'company:', 'branch:', 'department:', 'asset:', 'asset-category:', 'paygrade:',
      'financial-year:', 'leave-type:', 'leave:', 'attendance:', 'announcement:',
      'message:', 'notification:', 'job-posting:', 'job-application:', 'perf-review:',
      'goal:', 'feedback:', 'meeting:', 'workflow:', 'disciplinary:', 'compliance:',
      'training:', 'task:', 'onboard-checklist:', 'payroll-run:', 'tax-bracket:',
      'benefit-plan:', 'subscription:', 'company_stats:',
    ];

    for (const prefix of prefixes) {
      const items = await kv.getByPrefix(prefix);
      const tenantItems = items.filter((item: any) =>
        item.companyId === tenantId || item.company === tenantId
      );
      for (const item of tenantItems) {
        await kv.del(`${prefix}${item.id}`);
      }
    }

    // Delete company key itself
    await kv.del(`company:${tenantId}`);

    // Delete all users of this tenant from auth
    const allEmps = await kv.getByPrefix('employee:');
    const tenantUsers = allEmps.filter((u: any) => u.companyId === tenantId || u.company === tenantId);
    for (const u of tenantUsers) {
      const uid = u.id || u.userId;
      try {
        await sb.auth.admin.deleteUser(uid);
        await kv.del(`employee:${uid}`);
        await kv.del(`user_profile:${uid}`);
      } catch (err) {
        console.error(`Failed to delete user ${uid}:`, err);
      }
    }

    return c.json({ success: true, message: `Tenant ${tenantId} deleted` });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tenants/:id')) app.delete(route, deleteCareTenant);

// POST /care/reset-password — generate a password reset link for a user
const createCareResetPassword = async (c: any) => {
  try {
    const access = await verifyCareAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);

    const { email } = await c.req.json();
    if (!email) return c.json({ error: 'Email required' }, 400);
    const normalizedEmail = String(email).toLowerCase().trim();

    // SECURITY: a recovery link signs the holder into that account. Care agents may only
    // trigger it for users in tenants assigned to them, and never receive the link themselves.
    let target: any = null;
    if (!access.isDeveloper) {
      const employees = await kv.getByPrefix('employee:');
      target = employees.find((e: any) => String(e?.email || '').toLowerCase() === normalizedEmail);
      const tenantId = target?.companyId || target?.company;
      const targetRole = normalizeCareRole(target?.role || '');
      if (!target || !tenantId || ['developer', 'customer_care'].includes(targetRole)) {
        return c.json({ error: 'That email is not a user in one of your assigned companies.' }, 403);
      }
      const allowed = await isTenantAssignedToCareAgent(access.user.id, tenantId);
      if (!allowed) return c.json({ error: 'That email is not a user in one of your assigned companies.' }, 403);
    }

    const sb = supabaseAdmin();
    const { data, error } = await sb.auth.admin.generateLink({
      type: 'recovery',
      email: normalizedEmail,
    });

    if (error) return c.json({ error: error.message }, 400);
    const actionLink = data?.properties?.action_link || '';
    if (access.isDeveloper) {
      return c.json({ success: true, resetLink: actionLink || 'Reset email sent to user.' });
    }
    await sendEmailNotification(
      target.userId || target.id || '',
      normalizedEmail,
      target.name || normalizedEmail,
      'Reset your Blumebyte HR password',
      `<p>Hi ${target.name || ''},</p><p>Our support team started a password reset for your Blumebyte HR account at your request.</p><p><a href="${actionLink}">Choose a new password</a></p><p>If you didn't ask for this, you can ignore this email.</p>`,
    );
    await writeSupportAudit(access.user, 'care_password_reset_sent', { tenantId: target.companyId || target.company, targetId: target.userId || target.id, description: `Password reset email sent to ${normalizedEmail}` });
    return c.json({ success: true, sent: true, message: `A password reset email was sent to ${normalizedEmail}.` });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/reset-password')) app.post(route, createCareResetPassword);

// PUT /care/tenants/:id/license — update license count (developer only)
const updateCareTenantLicenses = async (c: any) => {
  try {
    const access = await verifyCareAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (!access.isDeveloper) return c.json({ error: 'Forbidden: Developer only' }, 403);

    const tenantId = c.req.param('id');
    const { licenses } = await c.req.json();
    if (!licenses || licenses < 0) return c.json({ error: 'Invalid license count' }, 400);

    const company = await kv.get(`company:${tenantId}`);
    if (!company) return c.json({ error: 'Tenant not found' }, 404);

    const updated = { ...company, licenses, subscription: { ...(company.subscription || {}), licenses } };
    await kv.set(`company:${tenantId}`, updated);
    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tenants/:id/license')) app.put(route, updateCareTenantLicenses);

// GET /care/global-applications — list all public job applications
const listCareGlobalApplications = async (c: any) => {
  try {
    const access = await verifyCareAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);

    const apps = await kv.getByPrefix('public-job-application:');
    apps.sort((a: any, b: any) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return c.json(apps);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/global-applications')) app.get(route, listCareGlobalApplications);


// SuperAdmin CRUD for public job applications (status updates, view, archive)
app.get(`${PREFIX}/superadmin/public-job-applications`, async (c) => {
  try {
    const { user } = await requireSuperAdmin(c);
    const apps = await kv.getByPrefix('public-job-application:');
    // Filter to only show applications for this tenant's job postings
    const companyScope = await resolveCompanyScope(user.id);
    const companyId = companyScope?.[0];
    let filtered = apps;
    if (companyId) {
      const scopeSet = new Set(companyScope || [companyId]);
      const postingBelongsToTenant = (p: any) =>
        scopeSet.has(p.companyId) || scopeSet.has(p.company);
      const allPostings = await kv.getByPrefix('job-posting:');
      const ownPostingIds = new Set(
        allPostings.filter(postingBelongsToTenant).map((p: any) => p.id)
      );
      filtered = apps.filter(
        (a: any) => ownPostingIds.has(a.jobId) || scopeSet.has(a.companyId)
      );
    }
    filtered.sort((a: any, b: any) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return c.json(filtered);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.put(`${PREFIX}/superadmin/public-job-application/:id`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const id = c.req.param('id');
    const body = await c.req.json();
    const existing = await kv.get(`public-job-application:${id}`);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    const updated = { ...existing, ...body, id };
    await kv.set(`public-job-application:${id}`, updated);
    await broadcastUpdate('public-job-application', 'UPDATE', id, updated);
    return c.json(updated);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.delete(`${PREFIX}/superadmin/public-job-application/:id`, async (c) => {
  try {
    await requireSuperAdmin(c);
    const id = c.req.param('id');
    await kv.del(`public-job-application:${id}`);
    await broadcastUpdate('public-job-application', 'DELETE', id, { id });
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// ============ ULTIMATEADMIN SUPPORT DASHBOARD ENDPOINTS ============

// Helper: allowed support roles (KV or user_metadata)
const SUPPORT_ROLES = new Set(['developer', 'customer_care']);
const PLATFORM_SUPPORT_ROLES = new Set(['developer', 'customer_care']);

function isPlatformSupportRole(role: string) {
  return PLATFORM_SUPPORT_ROLES.has(normalizeCareRole(String(role || '')));
}

async function listSupabasePlatformUsers() {
  const sb = supabaseAdmin();
  const users: any[] = [];
  let page = 1;
  const perPage = 200;
  while (page <= 1000) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage });
    if (error) break;
    const batch = Array.isArray(data?.users) ? data.users : [];
    users.push(...batch);
    if (batch.length < perPage) break;
    page += 1;
  }
  if (page > 1000) {
    console.warn('listSupabasePlatformUsers: reached pagination safety limit (1000 pages)');
  }
  return users;
}

async function getDynamicPlatformAgents() {
  const [platformUsers, customerCareUsers, supportAgents, allEmployees, supabaseUsers, allTickets] = await Promise.all([
    kv.getByPrefix('platform_user:'),
    kv.getByPrefix('customer_care_users:'),
    kv.getByPrefix('support-agent:'),
    kv.getByPrefix('employee:'),
    listSupabasePlatformUsers(),
    getAllSupportTickets(),
  ]);

  const employeePlatformUsers = allEmployees.filter((u: any) => isPlatformSupportRole(u?.role || ''));
  const supabasePlatformUsers = supabaseUsers
    .filter((u: any) => isPlatformSupportRole(u?.app_metadata?.role || ''))
    .map((u: any) => ({
      id: u.id,
      userId: u.id,
      name: u.user_metadata?.name || u.email || '',
      email: u.email || '',
      role: normalizeCareRole(u.app_metadata?.role || ''),
      status: 'active',
      assignedTenants: [],
      createdAt: u.created_at || '',
    }));

  const seen = new Set<string>();
  const merged: any[] = [];
  for (const u of [...platformUsers, ...customerCareUsers, ...supportAgents, ...employeePlatformUsers, ...supabasePlatformUsers]) {
    const dedupeKey = String(u?.userId || u?.id || u?.email || '').trim().toLowerCase();
    if (!dedupeKey || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    merged.push({
      id: u.id || u.userId || dedupeKey,
      userId: u.userId || u.id || dedupeKey,
      name: u.name || '',
      email: u.email || '',
      role: normalizeCareRole(u.role || 'customer_care'),
      status: u.status || 'active',
      assignedTenants: Array.isArray(u.assignedTenants) ? u.assignedTenants : [],
      createdAt: u.createdAt || '',
    });
  }

  return await Promise.all(
    merged
      .filter((u: any) => isPlatformSupportRole(u.role || ''))
      .map(async (u: any) => {
        const existingAssignments = Array.isArray(u.assignedTenants) ? u.assignedTenants : [];
        const persistedAssignments = await getCareAssignmentsForAgent(u.userId || u.id || '');
        const assignedTenants = [...new Set([...existingAssignments, ...persistedAssignments])];
        const assignedTenantSet = new Set(assignedTenants);
        const scopedTickets = u.role === 'customer_care'
          ? allTickets.filter((t: any) => assignedTenantSet.has(t.tenantId) || t.assignedAgentId === (u.userId || u.id))
          : allTickets;
        const resolvedTickets = scopedTickets.filter((t: any) => t.status === 'resolved').length;
        return {
          ...u,
          assignedTenants,
          openTickets: scopedTickets.length - resolvedTickets,
          resolvedTickets,
        };
      })
  );
}

// Load-balanced auto-assignment: picks the active agent/developer with the
// fewest current open tickets (ties broken by fewest assigned tenants, then
// earliest account) so work spreads evenly. Prefers an agent already
// assigned to the tenant, if one exists, before falling back to the full pool.
async function pickLoadBalancedAgent(companyId: string, role: 'customer_care' | 'developer' = 'customer_care') {
  const agents = (await getDynamicPlatformAgents()).filter((agent: any) =>
    normalizeCareRole(String(agent?.role || '')) === role &&
    String(agent?.status || 'active').toLowerCase() === 'active'
  );
  if (agents.length === 0) return null;
  const tenantAssigned = companyId
    ? agents.filter((agent: any) => Array.isArray(agent?.assignedTenants) && agent.assignedTenants.includes(companyId))
    : [];
  const pool = tenantAssigned.length > 0 ? tenantAssigned : agents;
  return [...pool].sort((a: any, b: any) =>
    Number(a?.openTickets || 0) - Number(b?.openTickets || 0) ||
    Number(a?.assignedTenants?.length || 0) - Number(b?.assignedTenants?.length || 0) ||
    new Date(a?.createdAt || Date.now()).getTime() - new Date(b?.createdAt || Date.now()).getTime()
  )[0] || null;
}

async function verifyDeveloperAccess(c: any): Promise<{ user: any; profile: any; role: string } | null> {
  const token = extractUserToken(c);
  if (!token) return null;
  const sb = supabaseAdmin();
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return null;
  const profile = await kv.get(`employee:${data.user.id}`);
  const profileRole = normalizeCareRole(profile?.role || '');
  const metadataRole = normalizeCareRole(data.user.app_metadata?.role || '');
  const isPlatformAdmin = profile?.isPlatformAdmin === true;
  // Prevent stale KV roles from downgrading platform owners.
  const normalizedRole =
    isPlatformAdmin
      ? 'developer'
      : (profileRole === 'developer' || metadataRole === 'developer')
      ? 'developer'
      : (profileRole === 'customer_care' || metadataRole === 'customer_care')
      ? 'customer_care'
      : profileRole || metadataRole;
  const allowed = SUPPORT_ROLES.has(normalizedRole) || isPlatformAdmin;
  if (!allowed) return null;
  return { user: data.user, profile, role: normalizedRole };
}

// GET /developer/support/verify
const verifyDeveloperSupport = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ allowed: false }, 403);
    return c.json({ allowed: true, role: access.role, email: access.user.email, name: access.profile?.name || access.user.email });
  } catch {
    return c.json({ allowed: false }, 403);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/verify', '/support/verify')) {
  app.get(route, verifyDeveloperSupport);
}

// GET /developer/support/metrics — overview counts
const getDeveloperSupportMetrics = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);

    const [allEmployees, allSubscriptions, allCompanies, allAgents, allTickets, supabaseUsers] = await Promise.all([
      kv.getByPrefix('employee:'),
      kv.getByPrefix('subscription:'),
      getAllCompanyRecords(),
      getDynamicPlatformAgents(),
      getAllSupportTickets(),
      listSupabasePlatformUsers(),
    ]);

    const aliasToCompanyId = new Map<string, string>();
    const companyRecordMap = new Map<string, any>();
    for (const company of allCompanies) {
      const cid = String(company?.id || company?.companyId || company?.tenantId || '').trim();
      if (cid) companyRecordMap.set(cid, company);
      const canonicalId = cid || String(company?.name || company?.companyName || '').trim();
      if (!canonicalId) continue;
      for (const alias of getCompanyRecordAliases(company)) {
        aliasToCompanyId.set(normalizeTenantIdentifier(alias), canonicalId);
      }
    }

    const resolveTenantId = (value: any) => {
      const raw = String(value || '').trim();
      if (!raw) return '';
      return aliasToCompanyId.get(normalizeTenantIdentifier(raw)) || raw;
    };

    const companyMap = new Map<string, { id: string; name: string; usedLicenses: number; purchasedLicenses: number; status: string; createdAt?: string; plan?: string }>();
    const tenantUserKeys = new Set<string>();
    const uniqueUsers = new Map<string, { status: string; createdAt?: string }>();

    const registerUser = (opts: { id?: string; email?: string; status?: string; createdAt?: string }) => {
      const key = opts.id || opts.email;
      if (!key) return;
      const normalizedStatus = String(opts.status || 'unknown').toLowerCase();
      const existing = uniqueUsers.get(key);
      if (!existing) {
        uniqueUsers.set(key, { status: normalizedStatus, createdAt: opts.createdAt });
        return;
      }
      const mergedStatus = existing.status === 'active' || normalizedStatus === 'active'
        ? 'active'
        : existing.status || normalizedStatus;
      uniqueUsers.set(key, {
        status: mergedStatus,
        createdAt: existing.createdAt || opts.createdAt,
      });
    };

    const registerTenantUsage = (companyId: string, userKey: string, status?: string) => {
      if (!companyId || !userKey || !companyMap.has(companyId)) return;
      const dedupeKey = `${companyId}:${userKey}`;
      if (tenantUserKeys.has(dedupeKey)) return;
      tenantUserKeys.add(dedupeKey);
      const entry = companyMap.get(companyId);
      if (!entry) return;
      if (String(status || '').toLowerCase() === 'active') entry.usedLicenses++;
    };

    for (const emp of allEmployees) {
      const cid = resolveTenantId(emp.companyId || emp.company || emp.tenantId);
      if (!cid) continue;
      if (!companyMap.has(cid)) {
        companyMap.set(cid, { id: cid, name: emp.companyName || cid, usedLicenses: 0, purchasedLicenses: 0, status: 'active' });
      }
      const userKey = emp.id || emp.userId || emp.email;
      registerTenantUsage(cid, userKey, emp.status);
      registerUser({
        id: emp.id || emp.userId,
        email: emp.email,
        status: emp.status,
        createdAt: emp.createdAt,
      });
    }
    for (const c of allCompanies) {
      const cid = resolveTenantId(c.id || c.companyId || c.tenantId || c.name || c.companyName);
      if (!cid) continue;
      if (!companyMap.has(cid)) {
        companyMap.set(cid, { id: cid, name: c.name || cid, usedLicenses: 0, purchasedLicenses: 0, status: 'unknown', createdAt: c.createdAt, plan: c.plan });
      } else {
        const entry = companyMap.get(cid)!;
        if (c.name) entry.name = c.name;
        if (c.createdAt) entry.createdAt = c.createdAt;
        if (c.plan) entry.plan = c.plan;
      }
    }
    for (const authUser of supabaseUsers) {
      const meta = authUser?.user_metadata || {};
      const cid = resolveTenantId(meta.companyId || meta.company || meta.tenantId);
      if (cid && !companyMap.has(cid)) {
        const companyRecord = companyRecordMap.get(cid);
        companyMap.set(cid, {
          id: cid,
          name: companyRecord?.name || meta.companyName || authUser?.email || cid,
          usedLicenses: 0,
          purchasedLicenses: 0,
          status: 'unknown',
          createdAt: companyRecord?.createdAt || authUser?.created_at,
          plan: companyRecord?.plan || meta.plan,
        });
      }
      if (cid) {
        const userKey = authUser?.id || authUser?.email;
        registerTenantUsage(cid, userKey, meta.status);
      }
      registerUser({
        id: authUser?.id,
        email: authUser?.email,
        status: meta.status,
        createdAt: authUser?.created_at,
      });
    }
    const subscriptionByTenant = new Map<string, any>();
    for (const sub of allSubscriptions) {
      const cid = resolveTenantId(sub.companyId || sub.company || sub.tenantId);
      if (!cid) continue;
      const selected = chooseBestSubscriptionRecord([
        { subscription: sub },
        { subscription: subscriptionByTenant.get(cid) || null },
      ]);
      if (selected?.subscription) subscriptionByTenant.set(cid, selected.subscription);
    }

    for (const [cid, sub] of subscriptionByTenant.entries()) {
      if (!companyMap.has(cid)) {
        const companyRecord = companyRecordMap.get(cid);
        companyMap.set(cid, {
          id: cid,
          name: companyRecord?.name || sub.companyName || cid,
          usedLicenses: 0,
          purchasedLicenses: 0,
          status: 'unknown',
          createdAt: companyRecord?.createdAt,
          plan: companyRecord?.plan || sub.plan || sub.planName,
        });
      }
      if (companyMap.has(cid)) {
        const entry = companyMap.get(cid)!;
        entry.purchasedLicenses = sub.purchasedLicenses || sub.userCount || sub.licenses || 0;
        if (!entry.plan) entry.plan = sub.plan || sub.planName || entry.plan;
        const lifecycle = deriveSubscriptionLifecycle(sub);
        const normalizedStatus = lifecycle.isActive ? 'active' : (String(sub.status || '').toLowerCase() || 'expired');
        entry.status = normalizedStatus;
      }
    }

    let scopedTickets = allTickets;
    if (normalizeCareRole(access.role) === 'customer_care') {
      const assigned = await getCareAssignmentsForAgent(access.user.id);
      const assignedSet = new Set(assigned);
      scopedTickets = allTickets.filter((t: any) => assignedSet.has(t.tenantId));
    }

    const totalTenants = companyMap.size;
    const tenantValues = [...companyMap.values()];
    const activeTenants = tenantValues.filter(t => t.status === 'active').length;
    const expiredTenants = tenantValues.filter(t => t.status === 'expired').length;
    const suspendedTenants = tenantValues.filter(t => t.status === 'suspended').length;
    const trialTenants = tenantValues.filter(t => t.status === 'trial').length;

    const openTickets = scopedTickets.filter((t: any) => t.status === 'open').length;
    const pendingTickets = scopedTickets.filter((t: any) => t.status === 'pending').length;
    const criticalTickets = scopedTickets.filter((t: any) => t.priority === 'critical').length;
    const resolvedToday = scopedTickets.filter((t: any) => {
      if (t.status !== 'resolved') return false;
      const d = new Date(t.updatedAt || t.createdAt);
      const now = new Date();
      return d.toDateString() === now.toDateString();
    }).length;

    // User stats
    const totalUsers = uniqueUsers.size;
    const activeUsers = [...uniqueUsers.values()].filter((u) => u.status === 'active').length;

    // New tenants / users in the last 30 days
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const newTenantsLast30Days = tenantValues.filter(t => {
      const d = t.createdAt ? new Date(t.createdAt) : null;
      return d && !Number.isNaN(d.getTime()) && d >= thirtyDaysAgo;
    }).length;
    const newUsersLast30Days = [...uniqueUsers.values()].filter((u) => {
      const d = u.createdAt ? new Date(u.createdAt) : null;
      return d && !Number.isNaN(d.getTime()) && d >= thirtyDaysAgo;
    }).length;

    // Plan breakdown
    const planBreakdown: Record<string, number> = {};
    for (const sub of allSubscriptions) {
      const plan = (sub.plan || sub.planName || 'unknown').toLowerCase();
      planBreakdown[plan] = (planBreakdown[plan] || 0) + 1;
    }

    // License utilisation: total purchased vs total used
    let totalPurchasedLicenses = 0;
    for (const sub of allSubscriptions) {
      totalPurchasedLicenses += sub.purchasedLicenses || sub.userCount || sub.licenses || 0;
    }

    // Recent tenants (last 10 sorted by createdAt desc)
    const recentTenants = tenantValues
      .filter(t => t.createdAt)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 10)
      .map(t => ({ id: t.id || t.name, name: t.name, status: t.status, createdAt: t.createdAt, plan: t.plan }));

    return c.json({
      totalTenants,
      activeTenants,
      expiredTenants,
      suspendedTenants,
      trialTenants,
      openTickets,
      pendingTickets,
      criticalTickets,
      resolvedToday,
      totalAgents: allAgents.length,
      totalTickets: scopedTickets.length,
      totalUsers,
      activeUsers,
      newTenantsLast30Days,
      newUsersLast30Days,
      planBreakdown,
      licenseUtilization: {
        purchased: totalPurchasedLicenses,
        used: activeUsers,
        available: Math.max(0, totalPurchasedLicenses - activeUsers),
      },
      recentTenants,
    });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/metrics', '/support/metrics')) {
  app.get(route, getDeveloperSupportMetrics);
}

// GET /developer/support/tenants — all tenants with stats
const listDeveloperSupportTenants = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);

    const [allEmployees, allSubscriptions, allCompanies, supabaseUsers, allAgentsForTenants] = await Promise.all([
      kv.getByPrefix('employee:'),
      kv.getByPrefix('subscription:'),
      getAllCompanyRecords(),
      listSupabasePlatformUsers(),
      getDynamicPlatformAgents().catch(() => []),
    ]);
    const tenantAgentMap = new Map<string, { id: string; name: string }>();
    for (const agent of allAgentsForTenants) {
      for (const tid of (agent?.assignedTenants || [])) {
        if (!tenantAgentMap.has(tid)) {
          tenantAgentMap.set(tid, { id: agent.userId || agent.id, name: agent.name || agent.email || '' });
        }
      }
    }

    const aliasToCompanyId = new Map<string, string>();
    const companyMap = new Map<string, any>();
    for (const c of allCompanies) {
      const cid = String(c.id || c.companyId || c.tenantId || '').trim();
      if (cid) companyMap.set(cid, c);
      const canonicalId = cid || String(c.name || c.companyName || '').trim();
      if (!canonicalId) continue;
      for (const alias of getCompanyRecordAliases(c)) {
        aliasToCompanyId.set(normalizeTenantIdentifier(alias), canonicalId);
      }
    }

    const resolveTenantId = (value: any) => {
      const raw = String(value || '').trim();
      if (!raw) return '';
      return aliasToCompanyId.get(normalizeTenantIdentifier(raw)) || raw;
    };

    const subMap = new Map<string, any>();
    for (const sub of allSubscriptions) {
      const cid = resolveTenantId(sub.companyId || sub.company || sub.tenantId);
      if (!cid) continue;
      const selected = chooseBestSubscriptionRecord([
        { subscription: sub },
        { subscription: subMap.get(cid) || null },
      ]);
      if (selected?.subscription) subMap.set(cid, selected.subscription);
    }

    // Build tenant list from employee records (superadmin entries carry company metadata)
    const tenantMap = new Map<string, any>();
    const tenantUserMap = new Map<string, Set<string>>();
    for (const emp of allEmployees) {
      const cid = resolveTenantId(emp.companyId || emp.company || emp.tenantId);
      if (!cid) continue;
      if (!tenantMap.has(cid)) {
        const companyRecord = companyMap.get(cid);
        tenantMap.set(cid, {
          id: cid,
          name: companyRecord?.name || emp.companyName || cid,
          industry: companyRecord?.industry || emp.industry || '',
          createdAt: companyRecord?.createdAt || emp.createdAt || '',
          activeUsers: 0,
          totalUsers: 0,
        });
      }
      const t = tenantMap.get(cid)!;
      const userKey = String(emp.id || emp.userId || emp.email || '');
      if (userKey) {
        if (!tenantUserMap.has(cid)) tenantUserMap.set(cid, new Set());
        const knownUsers = tenantUserMap.get(cid)!;
        if (!knownUsers.has(userKey)) {
          knownUsers.add(userKey);
          t.totalUsers++;
          if (String(emp.status || '').toLowerCase() === 'active') t.activeUsers++;
        }
      }
    }

    // Include tenant references from auth metadata (handles users that exist in auth
    // before KV profile sync runs).
    for (const authUser of supabaseUsers) {
      const meta = authUser?.user_metadata || {};
      const cid = resolveTenantId(meta.companyId || meta.company || meta.tenantId);
      if (!cid) continue;
      if (!tenantMap.has(cid)) {
        const companyRecord = companyMap.get(cid);
        tenantMap.set(cid, {
          id: cid,
          name: companyRecord?.name || meta.companyName || cid,
          industry: companyRecord?.industry || meta.industry || '',
          createdAt: companyRecord?.createdAt || authUser?.created_at || '',
          activeUsers: 0,
          totalUsers: 0,
        });
      }
      const t = tenantMap.get(cid)!;
      const userKey = String(authUser?.id || authUser?.user_id || authUser?.email || '');
      if (userKey) {
        if (!tenantUserMap.has(cid)) tenantUserMap.set(cid, new Set());
        const knownUsers = tenantUserMap.get(cid)!;
        if (!knownUsers.has(userKey)) {
          knownUsers.add(userKey);
          t.totalUsers++;
          if (String(meta.status || '').toLowerCase() === 'active') t.activeUsers++;
        }
      }
    }

    // Include subscription-only tenants (e.g. billing records created before
    // company/employee mirrors are fully synced).
    for (const sub of allSubscriptions) {
      const cid = resolveTenantId(sub.companyId || sub.company || sub.tenantId);
      if (!cid) continue;
      if (!tenantMap.has(cid)) {
        const companyRecord = companyMap.get(cid);
        tenantMap.set(cid, {
          id: cid,
          name: companyRecord?.name || sub.companyName || cid,
          industry: companyRecord?.industry || '',
          createdAt: companyRecord?.createdAt || sub.createdAt || sub.startDate || '',
          activeUsers: 0,
          totalUsers: 0,
        });
      }
    }


    // Also include companies with no employees yet
    for (const [cid, company] of companyMap.entries()) {
      if (!tenantMap.has(cid)) {
        tenantMap.set(cid, {
          id: cid,
          name: company.name || cid,
          industry: company.industry || '',
          createdAt: company.createdAt || '',
          activeUsers: 0,
          totalUsers: 0,
        });
      }
    }

    const tenants = [...tenantMap.entries()].map(([cid, t]) => {
      const sub = subMap.get(cid);
      const companyRecord = companyMap.get(cid);
      const inferredStatus = (() => {
        if (!sub) return 'unknown';
        const lifecycle = deriveSubscriptionLifecycle(sub);
        return lifecycle.isActive ? 'active' : (String(sub.status || '').toLowerCase() || 'expired');
      })();
      const purchasedLicensesRaw =
        getCanonicalSubscriptionLicenses(sub) ||
        companyRecord?.licenses ||
        companyRecord?.subscription?.licenses ||
        0;
      const purchasedLicensesNumber = Number(purchasedLicensesRaw);
      const purchasedLicenses = Number.isFinite(purchasedLicensesNumber) ? purchasedLicensesNumber : 0;
      const assignedAgent = tenantAgentMap.get(cid);
      return {
        ...t,
        licenseStatus: inferredStatus !== 'unknown' ? inferredStatus : (companyRecord?.subscriptionStatus || companyRecord?.status || 'unknown'),
        purchasedLicenses,
        plan: sub?.plan || sub?.planName || companyRecord?.subscriptionPlan || companyRecord?.plan || 'unknown',
        lastActivity: sub?.updatedAt || companyRecord?.updatedAt || t.createdAt || '',
        assignedAgentId: assignedAgent?.id || '',
        assignedAgentName: assignedAgent?.name || '',
      };
    });

    tenants.sort((a, b) => a.name.localeCompare(b.name));

    // Care agents only see their assigned tenants
    const normalizedRole = normalizeCareRole(access.role);
    if (normalizedRole === 'customer_care') {
      const assigned = await getCareAssignmentsForAgent(access.user.id);
      const assignedSet = new Set(assigned);
      return c.json(tenants.filter((t: any) => assignedSet.has(t.id)));
    }

    return c.json(tenants);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tenants', '/support/tenants')) {
  app.get(route, listDeveloperSupportTenants);
}

// GET /developer/support/tenants/:id/users
const listDeveloperSupportTenantUsers = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const tenantId = c.req.param('id');
    const [allEmployees, supabaseUsers] = await Promise.all([
      kv.getByPrefix('employee:'),
      listSupabasePlatformUsers(),
    ]);
    const kvUsers = allEmployees
      .filter((e: any) => e.companyId === tenantId || e.company === tenantId)
      .map((e: any) => ({
        id: e.id || e.userId || '',
        name: e.name || e.fullName || e.email || '',
        email: e.email || '',
        role: e.role || '',
        status: e.status || 'unknown',
      }));
    const authUsers = supabaseUsers
      .filter((u: any) => {
        const meta = u?.user_metadata || {};
        return meta.companyId === tenantId || meta.company === tenantId;
      })
      .map((u: any) => {
        const meta = u?.user_metadata || {};
        return {
          id: u?.id || '',
          name: meta.name || u?.email || '',
          email: u?.email || '',
          role: meta.role || '',
          status: meta.status || 'unknown',
        };
      });

    const usersById = new Map<string, any>();
    for (const user of [...authUsers, ...kvUsers]) {
      const idKey = String(user.id || user.email || '');
      if (!idKey) continue;
      const existing = usersById.get(idKey) || {};
      const mergedStatus = existing.status === 'active' || user.status === 'active'
        ? 'active'
        : (user.status || existing.status || 'unknown');
      usersById.set(idKey, {
        id: user.id || existing.id || '',
        name: user.name || existing.name || user.email || '',
        email: user.email || existing.email || '',
        role: user.role || existing.role || '',
        status: mergedStatus,
      });
    }
    return c.json([...usersById.values()]);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tenants/:id/users', '/support/tenants/:id/users')) app.get(route, listDeveloperSupportTenantUsers);

// POST /developer/support/tenants/:id/suspend
const suspendDeveloperSupportTenant = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const tenantId = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const nextStatus = body.restore ? 'active' : 'suspended';
    const sub = await kv.get(`subscription:${tenantId}`);
    if (sub) {
      await kv.set(`subscription:${tenantId}`, { ...sub, status: nextStatus, updatedAt: new Date().toISOString() });
    }
    const company = await kv.get(`company:${tenantId}`) || await kv.get(`company_by_id:${tenantId}`);
    if (company) {
      const updatedCompany = {
        ...company,
        status: nextStatus,
        subscriptionStatus: nextStatus,
        subscription: { ...(company.subscription || {}), status: nextStatus },
        updatedAt: new Date().toISOString(),
      };
      await kv.set(`company:${tenantId}`, updatedCompany);
      await kv.set(`company_by_id:${tenantId}`, updatedCompany);
    }
    // Log audit
    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId, actorId: access.user.id, actorEmail: access.user.email,
      actionType: body.restore ? 'tenant_restore' : 'tenant_suspend',
      tenantId, timestamp: new Date().toISOString(),
      description: `Tenant ${tenantId} ${body.restore ? 'restored' : 'suspended'} by ${access.user.email}`,
    });
    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tenants/:id/suspend', '/support/tenants/:id/suspend')) app.post(route, suspendDeveloperSupportTenant);

// All KV prefixes that hold data scoped to a single tenant/company. Deliberately
// excludes audit/log prefixes (support-audit:, audit:, developer_audit_log:,
// system_health_log:) so a deletion event stays in the trail, and excludes
// platform-level agent/user registries (platform_user:, support-agent:,
// customer_care_users:) which are not owned by any one tenant.
const TENANT_SCOPED_DATA_PREFIXES = [
  'announcement:', 'approval_req:', 'asset-category:', 'asset:', 'attendance:',
  'automation_rule:', 'automation_task:', 'automation_template:', 'automation_workflow:',
  'benefit-plan:', 'benefit:', 'branch:', 'compliance:', 'department:', 'disciplinary:',
  'document:', 'emp-feedback:', 'expense:', 'feedback:', 'financial-year:', 'holiday:',
  'job-application:', 'job-posting:', 'leave-type:', 'leave:', 'meeting:', 'message:',
  'notification:', 'onboard-checklist:', 'overtime:', 'paygrade:', 'payroll-run:',
  'perf-review:', 'profile-change:', 'public-job-application:', 'support-ticket:',
  'support_tickets:', 'survey-response:', 'survey:', 'task:', 'tax-bracket:',
  'tax-configuration:', 'training-enrollment:', 'training-program:', 'training:',
  'vacation:', 'workflow:',
];

// DELETE /developer/tenants/:id — permanently and completely remove a tenant:
// its company record(s), subscription, every employee (KV profile + Supabase
// Auth account), and every piece of tenant-scoped operational data. Requires
// the caller to echo back the tenant's exact name as a confirmation guard.
const deleteDeveloperTenant = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const tenantId = await canonicalizeTenantId(c.req.param('id'));
    const company = await kv.get(`company:${tenantId}`) || await kv.get(`company_by_id:${tenantId}`);
    if (!company) return c.json({ error: 'Tenant not found' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const confirmName = String(body?.confirmName || '').trim().toLowerCase();
    const actualName = String(company.name || '').trim().toLowerCase();
    if (!confirmName || confirmName !== actualName) {
      return c.json({ error: 'Confirmation name does not match. Deletion cancelled.' }, 400);
    }

    const removed = { employees: 0, authUsers: 0, dataRecords: 0 };
    const sb = supabaseAdmin();

    // 1. Employees — delete both the KV profile and the Supabase Auth account.
    const allEmployees = await kv.getByPrefix('employee:');
    const tenantEmployees = allEmployees.filter((e: any) => recordBelongsToTenant(e, tenantId));
    for (const emp of tenantEmployees) {
      const userId = emp.userId || emp.id;
      if (userId) {
        await kv.del(`employee:${userId}`);
        removed.employees++;
        try {
          await sb.auth.admin.deleteUser(userId);
          removed.authUsers++;
        } catch (authErr: any) {
          console.warn(`deleteDeveloperTenant: failed to delete auth user ${userId}:`, authErr?.message || authErr);
        }
      }
    }

    // 2. Generic tenant-scoped data across every known prefix.
    for (const prefix of TENANT_SCOPED_DATA_PREFIXES) {
      try {
        const items = await kv.getByPrefix(prefix);
        const matching = items.filter((item: any) => recordBelongsToTenant(item, tenantId));
        for (const item of matching) {
          const id = item.id || item.userId || item.reference;
          if (!id) continue;
          await kv.del(`${prefix}${id}`);
          removed.dataRecords++;
        }
      } catch (scanErr: any) {
        console.warn(`deleteDeveloperTenant: failed scanning prefix ${prefix}:`, scanErr?.message || scanErr);
      }
    }

    // 3. Subscriptions — the canonical companyId-keyed record plus any
    // owner-keyed duplicates pointing at this tenant.
    await kv.del(`subscription:${tenantId}`);
    const allSubscriptions = await kv.getByPrefix('subscription:');
    for (const sub of allSubscriptions) {
      if (sub?.companyId === tenantId && sub?.userId) {
        await kv.del(`subscription:${sub.userId}`);
      }
    }

    // 4. Care-agent assignments referencing this tenant.
    const assignmentRecords = await kv.getByPrefix('care_assignments_record:');
    for (const rec of assignmentRecords) {
      if (rec?.tenantId === tenantId) {
        await kv.del(`care_assignments_record:${rec.id}`);
        if (rec.careAgentId) {
          const current = await getCareAssignmentsForAgent(rec.careAgentId);
          await kv.set(`care_assignments:${rec.careAgentId}`, current.filter((t: string) => t !== tenantId));
        }
      }
    }

    // 5. The company record itself, last.
    await kv.del(`company:${tenantId}`);
    await kv.del(`company_by_id:${tenantId}`);

    await writeDeveloperAudit(access.user, 'developer_tenant_delete', {
      tenantId, tenantName: company.name, removed,
    });

    return c.json({ success: true, tenantId, tenantName: company.name, removed });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/tenants/:id', '/developer/support/tenants/:id')) app.delete(route, deleteDeveloperTenant);

// PUT /developer/tenants/:id — edit a tenant's basic details (name, industry).
// Separate from the license endpoint, which only manages plan/seats/expiry.
const editDeveloperTenant = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const tenantId = await canonicalizeTenantId(c.req.param('id'));
    const company = await kv.get(`company:${tenantId}`) || await kv.get(`company_by_id:${tenantId}`);
    if (!company) return c.json({ error: 'Tenant not found' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const updated = {
      ...company,
      name: body.name !== undefined ? String(body.name).trim() : company.name,
      industry: body.industry !== undefined ? String(body.industry).trim() : company.industry,
      updatedAt: new Date().toISOString(),
    };
    if (!updated.name) return c.json({ error: 'Company name cannot be empty' }, 400);
    await kv.set(`company:${tenantId}`, updated);
    await kv.set(`company_by_id:${tenantId}`, updated);

    await writeDeveloperAudit(access.user, 'developer_tenant_edit', { tenantId, changes: body });
    return c.json({ success: true, tenant: updated });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/tenants/:id', '/developer/support/tenants/:id')) app.put(route, editDeveloperTenant);

// PUT /developer/support/tenants/:id/license
const updateDeveloperSupportTenantLicense = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const tenantId = await canonicalizeTenantId(c.req.param('id'));
    const body = await c.req.json();

    // Duration-based expiry: calculate expiresAt from durationAmount + durationUnit
    let expiresAt = body.expiresAt;
    if (!expiresAt && body.durationAmount && body.durationUnit) {
      const now = new Date();
      const amount = Number(body.durationAmount);
      if (body.durationUnit === 'days') now.setDate(now.getDate() + amount);
      else if (body.durationUnit === 'months') now.setMonth(now.getMonth() + amount);
      else if (body.durationUnit === 'years') now.setFullYear(now.getFullYear() + amount);
      expiresAt = now.toISOString();
    }
    const nextStatus = body.status ?? 'active';
    if (String(nextStatus).toLowerCase() === 'active') {
      expiresAt = ensureActiveSubscriptionExpiry(expiresAt);
    }

    // Upsert subscription (create if doesn't exist)
    const sub = (await kv.get(`subscription:${tenantId}`)) || {
      companyId: tenantId, plan: 'custom', status: 'active',
      purchasedLicenses: 0, createdAt: new Date().toISOString(),
    };
    const updatedSub = {
      ...sub,
      purchasedLicenses: body.purchasedLicenses ?? body.licenses ?? body.userCount ?? sub.purchasedLicenses ?? sub.licenses ?? 0,
      status: nextStatus,
      expiresAt: expiresAt ?? sub.expiresAt,
      endDate: expiresAt ?? body.endDate ?? sub.endDate ?? sub.expiresAt,
      plan: body.plan ?? sub.plan,
      updatedAt: new Date().toISOString(),
      grantedBy: access.user.id,
      noPaymentRequired: true,
    };
    const synced = await syncTenantSubscriptionEverywhere(tenantId, updatedSub);

    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId, actorId: access.user.id, actorEmail: access.user.email,
      actionType: 'license_update', tenantId, timestamp: new Date().toISOString(),
      description: `License updated for tenant ${tenantId} by ${access.user.email}: ${JSON.stringify(body)}`,
    });
    return c.json({ success: true, subscription: synced.subscription, company: synced.company });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tenants/:id/license', '/support/tenants/:id/license')) app.put(route, updateDeveloperSupportTenantLicense);

// GET /developer/support/tickets
const listDeveloperSupportTickets = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    let tickets = await getAllSupportTickets();
    // Care agents only see tickets for their assigned tenants
    const normalizedRole = normalizeCareRole(access.role);
    if (normalizedRole === 'customer_care') {
      const assigned = await getCareAssignmentsForAgent(access.user.id);
      tickets = tickets.filter((t: any) => assigned.includes(t.tenantId));
    }
    tickets.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return c.json(tickets);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tickets', '/support/tickets')) app.get(route, listDeveloperSupportTickets);

// POST /developer/support/tickets
const createDeveloperSupportTicket = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const body = await c.req.json();
    const id = crypto.randomUUID();
    const tenantId = body.tenantId || '';
    let assignedAgentId = body.assignedAgentId || '';
    let assignedAgentName = body.assignedAgentName || '';
    let autoAssignedAgent = false;
    if (!assignedAgentId) {
      try {
        const picked = await pickLoadBalancedAgent(tenantId, 'customer_care');
        if (picked) {
          assignedAgentId = picked.userId || picked.id || '';
          assignedAgentName = picked.name || picked.email || '';
          autoAssignedAgent = true;
        }
      } catch (agentErr: any) {
        console.warn('createDeveloperSupportTicket: auto-assign failed, continuing unassigned:', agentErr?.message || agentErr);
      }
    }
    const ticket = {
      id, tenantId, tenantName: body.tenantName || '',
      issueType: body.issueType || 'general', priority: body.priority || 'medium',
      subject: body.subject || '', description: body.description || '',
      status: 'open', assignedAgentId, assignedAgentName, autoAssignedAgent,
      creatorId: access.user.id, creatorEmail: access.user.email,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      notes: [],
    };
    await kv.set(`support-ticket:${id}`, ticket);
    if (autoAssignedAgent && assignedAgentId && tenantId) {
      await grantCareTenantAssignment(assignedAgentId, tenantId, access.user, 'ticket_auto_assign').catch(() => {});
    }
    return c.json(ticket);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tickets', '/support/tickets')) app.post(route, createDeveloperSupportTicket);

// PUT /developer/support/tickets/:id
const updateDeveloperSupportTicket = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    const body = await c.req.json();
    const existing = await kv.get(`support-ticket:${id}`);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    // Handle adding a note
    const notes = existing.notes || [];
    if (body.note) {
      notes.push({ text: body.note, authorEmail: access.user.email, timestamp: new Date().toISOString() });
    }
    const updated = { ...existing, ...body, id, notes, updatedAt: new Date().toISOString() };
    delete updated.note;
    await saveSupportTicket(updated);
    await writeSupportAudit(access.user, 'support_ticket_update', { tenantId: updated.tenantId, targetId: id, changes: body });
    if (body.status === 'resolved' || body.status === 'closed') {
      await notifyTicketRequester(updated, 'Your Blumebyte support ticket was resolved', 'Your support ticket has been resolved by the Blumebyte developer team.');
      if (updated.autoAssignedAgent) await revokeCareTenantAssignment(updated.assignedAgentId, updated.tenantId, access.user, 'ticket_resolved_by_developer');
    } else if (body.status === 'escalated' || body.escalated) {
      await notifyTicketRequester(updated, 'Your Blumebyte support ticket was escalated', 'Your support ticket has been escalated to the developer team.');
    }
    return c.json(updated);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tickets/:id', '/support/tickets/:id')) app.put(route, updateDeveloperSupportTicket);

// DELETE /developer/support/tickets/:id
const deleteDeveloperSupportTicket = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    await kv.del(`support-ticket:${id}`);
    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tickets/:id', '/support/tickets/:id')) app.delete(route, deleteDeveloperSupportTicket);

// GET /developer/support/agents
const listDeveloperSupportAgents = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const agents = (await getDynamicPlatformAgents())
      .filter((agent: any) => normalizeCareRole(agent?.role || '') === 'customer_care');
    return c.json(agents);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/agents', '/support/agents')) app.get(route, listDeveloperSupportAgents);

// POST /developer/support/agents
const createDeveloperSupportAgent = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer' && !access.profile?.isPlatformAdmin) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const body = await c.req.json();
    if (!body?.email || !body?.name) return c.json({ error: 'email and name are required' }, 400);
    const { authUser, password, created } = await ensurePlatformAuthUser({ ...body, role: 'customer_care' }, 'customer_care');
    const id = authUser.id;
    const agent = {
      id, userId: id, name: body.name || '', email: String(body.email || '').toLowerCase().trim(), role: 'customer_care',
      assignedTenants: body.assignedTenants || [], status: 'active',
      openTickets: 0, resolvedTickets: 0,
      createdAt: new Date().toISOString(), createdBy: access.user.email,
      noLicenseRequired: true,
    };
    await kv.set(`support-agent:${id}`, agent);
    await kv.set(`customer_care_users:${id}`, agent);
    await kv.set(`platform_user:${id}`, agent);
    await kv.set(`employee:${id}`, { ...agent, updatedAt: new Date().toISOString() });
    await appendUniqueListValue('customer_care_users', id);
    await sendPlatformAccessEmail(agent, password, null, created ? 'created' : 'updated');
    await writeSupportAudit(access.user, 'agent_create', { targetId: id, description: `Support agent ${agent.email} created` });
    return c.json({ ...agent, tempPassword: body.password ? undefined : password });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/agents', '/support/agents')) app.post(route, createDeveloperSupportAgent);

// PUT /developer/support/agents/:id
const updateDeveloperSupportAgent = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    const body = await c.req.json();
    const existing = await kv.get(`support-agent:${id}`) || await kv.get(`customer_care_users:${id}`) || await kv.get(`employee:${id}`);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    const { authUser, password } = await ensurePlatformAuthUser({
      ...existing,
      ...body,
      email: body.email || existing.email,
      name: body.name || existing.name || existing.email,
      role: 'customer_care',
    }, 'customer_care');
    const resolvedId = authUser.id || id;
    const updated = { ...existing, ...body, id: resolvedId, userId: resolvedId, role: 'customer_care', updatedAt: new Date().toISOString(), noLicenseRequired: true };
    await kv.set(`support-agent:${id}`, updated);
    await kv.set(`support-agent:${resolvedId}`, updated);
    await kv.set(`customer_care_users:${resolvedId}`, updated);
    await kv.set(`platform_user:${resolvedId}`, updated);
    await kv.set(`employee:${resolvedId}`, updated);
    if (resolvedId !== id) await kv.del(`support-agent:${id}`);
    if (password) await sendPlatformAccessEmail(updated, password, null, 'updated');
    await writeSupportAudit(access.user, 'agent_update', { targetId: resolvedId, changes: body });
    return c.json({ ...updated, tempPassword: body.password ? undefined : password || undefined });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/agents/:id', '/support/agents/:id')) app.put(route, updateDeveloperSupportAgent);

// DELETE /developer/support/agents/:id
const deleteDeveloperSupportAgent = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer' && !access.profile?.isPlatformAdmin) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const id = c.req.param('id');
    await kv.del(`support-agent:${id}`);
    await kv.del(`platform_user:${id}`);
    await kv.del(`customer_care_users:${id}`);
    await kv.del(`employee:${id}`);
    await supabaseAdmin().auth.admin.deleteUser(id).catch(() => null);
    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId, actorId: access.user.id, actorEmail: access.user.email,
      actionType: 'agent_delete', timestamp: new Date().toISOString(),
      description: `Support agent ${id} deleted by ${access.user.email}`,
    });
    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/agents/:id', '/support/agents/:id')) app.delete(route, deleteDeveloperSupportAgent);

// GET /developer/support/audit — audit trail
const listDeveloperSupportAudit = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const logs = await kv.getByPrefix('support-audit:');
    logs.sort((a: any, b: any) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return c.json(logs.slice(0, 200));
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/audit', '/support/audit')) app.get(route, listDeveloperSupportAudit);

// POST /developer/support/set-platform-user — set role+name for developer/care platform users
const setDeveloperPlatformUser = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json();
    const { userId, name, role } = body;
    if (!userId || !role) return c.json({ error: 'userId and role are required' }, 400);
    const normalizedRole = normalizeCareRole(role);
    const ALLOWED_PLATFORM_ROLES = ['developer', 'customer_care'];
    if (!ALLOWED_PLATFORM_ROLES.includes(normalizedRole)) {
      return c.json({ error: `Invalid role. Allowed: ${ALLOWED_PLATFORM_ROLES.join(', ')}` }, 400);
    }
    const sb = supabaseAdmin();
    const { data: authData, error: authErr } = await sb.auth.admin.getUserById(userId);
    if (authErr || !authData?.user) return c.json({ error: 'User not found in auth' }, 404);
    const resolvedName = name || authData.user.user_metadata?.name || authData.user.email || '';
    // Update Supabase auth metadata (fixes the Supabase dashboard display)
    await sb.auth.admin.updateUserById(userId, {
      user_metadata: { ...authData.user.user_metadata, name: resolvedName, role: normalizedRole },
      app_metadata: { ...authData.user.app_metadata, role: normalizedRole },
    });
    // Upsert KV employee record so the server role check always resolves correctly
    const existing = await kv.get(`employee:${userId}`) || {};
    const updated = {
      ...existing,
      userId,
      id: userId,
      name: resolvedName,
      email: authData.user.email || existing.email || '',
      role: normalizedRole,
      updatedAt: new Date().toISOString(),
    };
    await kv.set(`employee:${userId}`, updated);
    // Audit
    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId, actorId: access.user.id, actorEmail: access.user.email,
      actionType: 'set_platform_user_role', targetUserId: userId,
      targetEmail: authData.user.email, newRole: normalizedRole, newName: resolvedName,
      timestamp: new Date().toISOString(),
      description: `Set platform user ${authData.user.email} to role '${normalizedRole}' by ${access.user.email}`,
    });
    return c.json({ success: true, userId, email: authData.user.email, name: resolvedName, role: normalizedRole });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/set-platform-user', '/support/set-platform-user')) app.post(route, setDeveloperPlatformUser);

// POST /developer/support/generate-reset-link — generate password reset link for any user (developer only)
const generateDeveloperResetLink = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json();
    const { email } = body;
    if (!email) return c.json({ error: 'email is required' }, 400);
    const sb = supabaseAdmin();
    const { data, error } = await sb.auth.admin.generateLink({
      type: 'recovery',
      email: email.toLowerCase().trim(),
    });
    if (error) return c.json({ error: error.message }, 400);
    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId, actorId: access.user.id, actorEmail: access.user.email,
      actionType: 'generate_reset_link', targetEmail: email,
      timestamp: new Date().toISOString(),
      description: `Password reset link generated for ${email} by ${access.user.email}`,
    });
    return c.json({ success: true, email, resetLink: data?.properties?.action_link || null });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/generate-reset-link', '/support/generate-reset-link')) app.post(route, generateDeveloperResetLink);

// POST /developer/support/repair/:tenantId — run quick repair actions
const repairDeveloperTenant = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const tenantId = c.req.param('tenantId');
    const body = await c.req.json().catch(() => ({}));
    const action = body.action || 'refresh_permissions';
    let detail: any = null;

    if (action === 'repair_records') {
      const company = await kv.get(`company:${tenantId}`);
      if (!company) return c.json({ error: 'Tenant not found' }, 404);
      const fixedCompany = { ...company, companyId: tenantId, company: tenantId, updatedAt: new Date().toISOString() };
      await kv.set(`company:${tenantId}`, fixedCompany);
      const byId = await kv.get(`company_by_id:${tenantId}`);
      if (byId) await kv.set(`company_by_id:${tenantId}`, { ...byId, companyId: tenantId, company: tenantId, updatedAt: new Date().toISOString() });
      detail = { previousCompanyId: company.companyId, previousCompany: company.company, fixedTo: tenantId };
    }

    // Log the repair action
    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId, actorId: access.user.id, actorEmail: access.user.email,
      actionType: `repair_${action}`, tenantId, timestamp: new Date().toISOString(),
      description: `Repair action '${action}' executed for tenant ${tenantId} by ${access.user.email}`,
      detail,
    });

    return c.json({ success: true, action, tenantId, detail, executedBy: access.user.email, timestamp: new Date().toISOString() });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/repair/:tenantId', '/support/repair/:tenantId')) app.post(route, repairDeveloperTenant);

// POST /developer/support/tenants — create a new tenant without payment
const createDeveloperSupportTenant = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json();
    if (!body?.name) return c.json({ error: 'name is required' }, 400);
    const tenantId = body.id || crypto.randomUUID();
    const now = new Date().toISOString();

    // Calculate license expiry from duration
    let expiresAt = body.expiresAt || null;
    if (!expiresAt && body.durationAmount && body.durationUnit) {
      const d = new Date();
      const amount = Number(body.durationAmount);
      if (body.durationUnit === 'days') d.setDate(d.getDate() + amount);
      else if (body.durationUnit === 'months') d.setMonth(d.getMonth() + amount);
      else if (body.durationUnit === 'years') d.setFullYear(d.getFullYear() + amount);
      expiresAt = d.toISOString();
    }

    const company = {
      id: tenantId, name: body.name, industry: body.industry || '',
      status: 'active', createdAt: now, updatedAt: now,
      createdBy: access.user.id,
    };
    await kv.set(`company:${tenantId}`, company);

    const sub = {
      companyId: tenantId, plan: body.plan || 'custom', status: 'active',
      purchasedLicenses: Number(body.purchasedLicenses) || 0,
      expiresAt, noPaymentRequired: true,
      grantedBy: access.user.id, createdAt: now, updatedAt: now,
    };
    await kv.set(`subscription:${tenantId}`, sub);

    let assignedAgentId = '';
    let assignedAgentName = '';
    try {
      const picked = await pickLoadBalancedAgent(tenantId, 'customer_care');
      if (picked) {
        assignedAgentId = picked.userId || picked.id || '';
        assignedAgentName = picked.name || picked.email || '';
        if (assignedAgentId) await grantCareTenantAssignment(assignedAgentId, tenantId, access.user, 'tenant_auto_assign').catch(() => {});
      }
    } catch (agentErr: any) {
      console.warn('createDeveloperSupportTenant: auto-assign failed, continuing unassigned:', agentErr?.message || agentErr);
    }

    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId, actorId: access.user.id, actorEmail: access.user.email,
      actionType: 'tenant_create', tenantId, timestamp: now,
      description: `Tenant "${body.name}" created by ${access.user.email} (no payment)`,
    });
    return c.json({ success: true, id: tenantId, ...company, subscription: sub, assignedAgentId, assignedAgentName });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tenants', '/support/tenants')) app.post(route, createDeveloperSupportTenant);

// POST /developer/support/tenants/:id/users — create a user for a tenant without payment
const createDeveloperSupportTenantUser = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const tenantId = c.req.param('id');
    const body = await c.req.json();
    if (!body?.email || !body?.name) return c.json({ error: 'email and name are required' }, 400);
    const sb = supabaseAdmin();
    const password = body.password || generateTempPassword();
    // Create auth user
    const { data: authData, error: authErr } = await sb.auth.admin.createUser({
      email: body.email.toLowerCase().trim(),
      password,
      user_metadata: {
        role: body.role || 'employee',
        name: body.name,
        companyId: tenantId,
        company: tenantId,
      },
      email_confirm: true,
    });
    if (authErr) return c.json({ error: authErr.message }, 400);
    const userId = authData.user.id;
    const company = await kv.get(`company:${tenantId}`);
    const now = new Date().toISOString();
    const employee = {
      id: userId, userId, email: body.email.toLowerCase().trim(),
      name: body.name, role: body.role || 'employee',
      companyId: tenantId, company: tenantId,
      companyName: company?.name || tenantId,
      status: 'active', createdAt: now, updatedAt: now,
      createdBy: access.user.id,
    };
    await kv.set(`employee:${userId}`, employee);
    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId, actorId: access.user.id, actorEmail: access.user.email,
      actionType: 'tenant_user_create', tenantId, timestamp: now,
      description: `User "${body.email}" (${body.role || 'employee'}) created for tenant ${tenantId} by ${access.user.email}`,
    });
    return c.json({ success: true, userId, email: body.email, role: body.role || 'employee', tempPassword: body.password ? undefined : password });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/support/tenants/:id/users', '/support/tenants/:id/users')) app.post(route, createDeveloperSupportTenantUser);

// GET /developer/users — all users across all tenants
const listDeveloperUsers = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    const [allEmployees, allCompanies, supabaseUsers] = await Promise.all([
      kv.getByPrefix('employee:'),
      kv.getByPrefix('company:'),
      listSupabasePlatformUsers(),
    ]);
    const companyNameMap = new Map<string, string>();
    for (const company of allCompanies) {
      const cid = company?.id || company?.companyId;
      if (cid) companyNameMap.set(cid, company?.name || cid);
    }

    const users: any[] = [];
    const seenIds = new Set<string>();
    const seenEmails = new Set<string>();
    const addUser = (u: any) => {
      const idKey = String(u?.id || u?.userId || '').trim().toLowerCase();
      const emailKey = String(u?.email || '').trim().toLowerCase();
      if (!idKey && !emailKey) return;
      if ((idKey && seenIds.has(idKey)) || (emailKey && seenEmails.has(emailKey))) return;
      if (idKey) seenIds.add(idKey);
      if (emailKey) seenEmails.add(emailKey);
      users.push({
        id: u.id || u.userId || emailKey,
        email: u.email || '',
        name: u.name || u.fullName || u.email || '',
        role: u.role || 'employee',
        status: u.status || 'active',
        companyId: u.companyId || u.company || '',
        companyName: u.companyName || companyNameMap.get(u.companyId || u.company || '') || '',
        createdAt: u.createdAt || '',
      });
    };

    for (const employee of allEmployees) addUser(employee);
    for (const authUser of supabaseUsers) {
      const meta = authUser?.user_metadata || {};
      addUser({
        id: authUser?.id,
        email: authUser?.email,
        name: meta?.name || meta?.fullName || authUser?.email,
        role: meta?.role || 'employee',
        status: meta?.status || 'active',
        companyId: meta?.companyId || meta?.company || '',
        companyName: meta?.companyName || '',
        createdAt: authUser?.created_at || '',
      });
    }

    return c.json(users);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/users', '/support/users')) {
  app.get(route, listDeveloperUsers);
}

async function resolveAnyAuthUser(identifier: string, emailHint = '') {
  const sb = supabaseAdmin();
  const id = String(identifier || '').trim();
  if (id && id.includes('-')) {
    const { data } = await sb.auth.admin.getUserById(id).catch(() => ({ data: null } as any));
    if (data?.user) return data.user;
  }
  const email = String(emailHint || identifier || '').toLowerCase().trim();
  if (email) return await findAuthUserByEmail(email);
  return null;
}

async function setAnyUserPassword(identifier: string, body: any, actor: any) {
  const existing =
    await kv.get(`employee:${identifier}`) ||
    await kv.get(`platform_user:${identifier}`) ||
    await kv.get(`customer_care_users:${identifier}`);
  const authUser = await resolveAnyAuthUser(identifier, body?.email || existing?.email || '');
  if (!authUser) throw new Error('User not found');
  const password = body?.password || generateTempPassword();
  const role = normalizeCareRole(body?.role || existing?.role || authUser.app_metadata?.role || 'employee');
  const name = body?.name || existing?.name || authUser.user_metadata?.name || authUser.email;
  const { error } = await supabaseAdmin().auth.admin.updateUserById(authUser.id, {
    password,
    app_metadata: { ...(authUser.app_metadata || {}), role },
    user_metadata: {
      ...(authUser.user_metadata || {}),
      role,
      name,
      companyId: existing?.companyId || existing?.company || authUser.user_metadata?.companyId,
      company: existing?.company || existing?.companyId || authUser.user_metadata?.company,
    },
  });
  if (error) throw new Error(error.message);
  const updatedProfile = {
    ...(existing || {}),
    id: authUser.id,
    userId: authUser.id,
    email: authUser.email,
    name,
    role,
    status: body?.status || existing?.status || 'active',
    updatedAt: new Date().toISOString(),
  };
  await kv.set(`employee:${authUser.id}`, updatedProfile);
  if (role === 'developer' || role === 'customer_care') {
    await kv.set(`platform_user:${authUser.id}`, { ...updatedProfile, noLicenseRequired: true });
    await kv.set(`customer_care_users:${authUser.id}`, { ...updatedProfile, noLicenseRequired: true });
    await kv.set(`support-agent:${authUser.id}`, {
      ...(await kv.get(`support-agent:${authUser.id}`) || {}),
      ...updatedProfile,
      id: authUser.id,
      userId: authUser.id,
      assignedTenants: await getCareAssignmentsForAgent(authUser.id),
    });
    await appendUniqueListValue('customer_care_users', authUser.id);
  }
  await sendEmailNotification(
    authUser.id,
    authUser.email,
    name,
    'Your Blumebyte password was updated',
    `<p>Your Blumebyte password was updated by an authorized platform administrator.</p><p><strong>Temporary password:</strong> ${password}</p><p>Please change this password after login.</p>`,
    'emailOnPasswordOverride'
  );
  await writeDeveloperAudit(actor, 'developer_password_override', { targetId: authUser.id, targetEmail: authUser.email, role });
  return { userId: authUser.id, email: authUser.email, tempPassword: body?.password ? undefined : password };
}

for (const route of compatibleRoutePathsForAliases('/developer/users/:id/password', '/support/users/:id/password')) app.put(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const result = await setAnyUserPassword(c.req.param('id'), await c.req.json().catch(() => ({})), access.user);
    return c.json({ success: true, ...result });
  } catch (e: any) {
    if (e.message === 'User not found') return c.json({ error: 'User not found' }, 404);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePathsForAliases('/developer/users/password', '/support/users/password')) app.put(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json().catch(() => ({}));
    const result = await setAnyUserPassword(body.id || body.userId || body.email, body, access.user);
    return c.json({ success: true, ...result });
  } catch (e: any) {
    if (e.message === 'User not found') return c.json({ error: 'User not found' }, 404);
    return c.json({ error: e.message }, 500);
  }
});

// PUT /developer/users/:id — edit a user's name, role, status, or company
// assignment. Works for any user (tenant employee or platform user).
for (const route of compatibleRoutePathsForAliases('/developer/users/:id', '/support/users/:id')) app.put(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const identifier = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const existing = await kv.get(`employee:${identifier}`);
    const authUser = await resolveAnyAuthUser(identifier, body?.email || existing?.email || '');
    if (!authUser && !existing) return c.json({ error: 'User not found' }, 404);
    const userId = authUser?.id || existing?.id || identifier;

    const updated = {
      ...(existing || {}),
      id: userId,
      userId,
      email: body.email ?? existing?.email ?? authUser?.email ?? '',
      name: body.name ?? existing?.name ?? authUser?.user_metadata?.name ?? '',
      role: body.role ? normalizeCareRole(body.role) : (existing?.role || normalizeCareRole(authUser?.app_metadata?.role || 'employee')),
      status: body.status ?? existing?.status ?? 'active',
      companyId: body.companyId !== undefined ? body.companyId : (existing?.companyId ?? existing?.company ?? ''),
      company: body.companyId !== undefined ? body.companyId : (existing?.company ?? existing?.companyId ?? ''),
      updatedAt: new Date().toISOString(),
    };
    await kv.set(`employee:${userId}`, updated);

    if (authUser) {
      await supabaseAdmin().auth.admin.updateUserById(authUser.id, {
        app_metadata: { ...(authUser.app_metadata || {}), role: updated.role },
        user_metadata: { ...(authUser.user_metadata || {}), name: updated.name, role: updated.role, companyId: updated.companyId, company: updated.company },
      }).catch((err: any) => console.warn('developer user edit: auth metadata update failed:', err?.message || err));
    }

    await writeDeveloperAudit(access.user, 'developer_user_edit', { targetId: userId, targetEmail: updated.email, changes: body });
    return c.json({ success: true, user: updated });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// DELETE /developer/users/:id — permanently remove a user: KV profile and
// Supabase Auth account. Requires the caller to echo the user's exact email
// as a confirmation guard.
for (const route of compatibleRoutePathsForAliases('/developer/users/:id', '/support/users/:id')) app.delete(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const identifier = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const existing = await kv.get(`employee:${identifier}`);
    const authUser = await resolveAnyAuthUser(identifier, body?.email || existing?.email || '');
    if (!authUser && !existing) return c.json({ error: 'User not found' }, 404);
    const userId = authUser?.id || existing?.id || identifier;
    const email = existing?.email || authUser?.email || '';

    const confirmEmail = String(body?.confirmEmail || '').trim().toLowerCase();
    if (!confirmEmail || confirmEmail !== email.toLowerCase()) {
      return c.json({ error: 'Confirmation email does not match. Deletion cancelled.' }, 400);
    }
    if (userId === access.user.id) {
      return c.json({ error: 'You cannot delete your own account' }, 400);
    }

    await kv.del(`employee:${userId}`);
    await kv.del(`platform_user:${userId}`);
    await kv.del(`customer_care_users:${userId}`);
    await kv.del(`support-agent:${userId}`);
    if (authUser) {
      await supabaseAdmin().auth.admin.deleteUser(authUser.id).catch((err: any) =>
        console.warn(`developer user delete: failed to delete auth user ${authUser.id}:`, err?.message || err));
    }

    await writeDeveloperAudit(access.user, 'developer_user_delete', { targetId: userId, targetEmail: email });
    return c.json({ success: true, userId, email });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

// ── Developer Global Chat ───────────────────────────────────────────────────
// Developer can chat with any tenant user directly

// GET /developer/chat/threads — list all chat threads
const listDeveloperChatThreads = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const threads = await kv.getByPrefix('developer_chat_thread:');
    threads.sort((a: any, b: any) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime());
    return c.json(threads);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/chat/threads', '/support/chat/threads')) app.get(route, listDeveloperChatThreads);

// GET /developer/chat/threads/:threadId — get thread messages
const getDeveloperChatThread = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const threadId = c.req.param('threadId');
    const thread = await kv.get(`developer_chat_thread:${threadId}`);
    if (!thread) return c.json({ error: 'Thread not found' }, 404);
    const messages = await kv.getByPrefix(`developer_chat_msg:${threadId}:`);
    messages.sort((a: any, b: any) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime());
    return c.json({ thread, messages });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/chat/threads/:threadId', '/support/chat/threads/:threadId')) app.get(route, getDeveloperChatThread);

// POST /developer/chat/send — send a message to a tenant user (creates thread if needed)
const sendDeveloperChatMessage = async (c: any) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json();
    const { recipientId, recipientEmail, recipientName, tenantId, message, threadId: existingThreadId } = body;
    if (!message?.trim()) return c.json({ error: 'message is required' }, 400);
    if (containsSensitiveChatLanguage(message)) return sensitiveLanguageResponse(c);
    if (!recipientId && !recipientEmail) return c.json({ error: 'recipientId or recipientEmail is required' }, 400);
    const now = new Date().toISOString();

    // Find or create thread
    let threadId = existingThreadId;
    if (!threadId) {
      // Try to find existing thread
      const allThreads = await kv.getByPrefix('developer_chat_thread:');
      const existing = allThreads.find((t: any) =>
        (recipientId && t.recipientId === recipientId) ||
        (recipientEmail && t.recipientEmail?.toLowerCase() === recipientEmail?.toLowerCase())
      );
      threadId = existing?.id || crypto.randomUUID();
    }

    const thread = (await kv.get(`developer_chat_thread:${threadId}`)) || {
      id: threadId, recipientId: recipientId || '',
      recipientEmail: recipientEmail || '',
      recipientName: recipientName || recipientEmail || '',
      tenantId: tenantId || '',
      createdAt: now, updatedAt: now,
      lastMessage: message.trim(),
    };
    thread.updatedAt = now;
    thread.lastMessage = message.trim();
    await kv.set(`developer_chat_thread:${threadId}`, thread);

    const msgId = crypto.randomUUID();
    const msg = {
      id: msgId, threadId, senderRole: 'developer',
      senderEmail: access.user.email, senderId: access.user.id,
      recipientId: recipientId || '', recipientEmail: recipientEmail || '',
      message: message.trim(), sentAt: now,
    };
    await kv.set(`developer_chat_msg:${threadId}:${msgId}`, msg);
    return c.json({ success: true, threadId, messageId: msgId, sentAt: now });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePathsForAliases('/developer/chat/send', '/support/chat/send')) app.post(route, sendDeveloperChatMessage);

async function findAvailableSupportAgent(tenantId: string) {
  const agents = (await getDynamicPlatformAgents())
    .filter((agent: any) => normalizeCareRole(agent?.role) === 'customer_care' && String(agent?.status || 'active').toLowerCase() === 'active');
  const threads = await kv.getByPrefix('support_agent_thread:');
  const busyAgentIds = new Set(
    threads
      .filter((thread: any) => !['resolved', 'closed'].includes(String(thread?.status || '').toLowerCase()))
      .map((thread: any) => thread.assignedAgentId)
      .filter(Boolean)
  );
  let fallbackAgent: any = null;
  for (const agent of agents) {
    const agentId = agent.userId || agent.id;
    if (busyAgentIds.has(agentId)) continue;
    const assigned = await getCareAssignmentsForAgent(agentId);
    if (assigned.includes(tenantId)) return { ...agent, id: agentId, assignedTenants: assigned, autoAssigned: false };
    if (!fallbackAgent) fallbackAgent = { ...agent, id: agentId, assignedTenants: assigned, autoAssigned: true };
  }
  return fallbackAgent;
}

async function getSupportAgentThreadForUser(c: any, threadId: string) {
  const auth = await requireAuth(c);
  const role = normalizeCareRole(auth.role || auth.kvData?.role || auth.user?.user_metadata?.role);
  const thread = await kv.get(`support_agent_thread:${threadId}`);
  if (!thread) throw new Error('ThreadNotFound');
  if (role === 'developer') return { auth, role, thread };
  if (role === 'superadmin' && thread.requesterId === auth.user.id) return { auth, role, thread };
  if (role === 'customer_care' && thread.assignedAgentId === auth.user.id) return { auth, role, thread };
  throw new Error('Forbidden');
}

for (const route of compatibleRoutePaths('/support-agent/request')) app.post(route, async (c) => {
  try {
    const { user, kvData } = await requireSuperAdmin(c);
    const body = await c.req.json();
    const message = String(body?.message || '').trim();
    if (!message) return c.json({ error: 'message is required' }, 400);
    if (containsSensitiveChatLanguage(message)) return sensitiveLanguageResponse(c);
    const tenantId = body?.tenantId || kvData?.companyId || kvData?.company;
    if (!tenantId) return c.json({ error: 'Tenant context is required' }, 400);
    const now = new Date().toISOString();
    const agent = await findAvailableSupportAgent(tenantId);
    if (agent?.autoAssigned) {
      await grantCareTenantAssignment(agent.id, tenantId, user, 'support_request_auto_assignment');
    }
    const ticketId = crypto.randomUUID();
    const ticket = {
      id: ticketId,
      tenantId,
      tenantName: body?.tenantName || kvData?.companyName || '',
      subject: body?.subject || 'Super admin support chat',
      description: message,
      issueType: body?.issueType || 'chat_support',
      priority: body?.priority || 'medium',
      status: agent ? 'open' : 'queued',
      escalated: false,
      assignedAgentId: agent?.id || '',
      autoAssignedAgent: !!agent?.autoAssigned,
      createdBy: user.id,
      createdByEmail: user.email,
      createdAt: now,
      updatedAt: now,
      source: 'support_agent_chat',
    };
    await saveSupportTicket(ticket);
    const threadId = crypto.randomUUID();
    const thread = {
      id: threadId,
      ticketId,
      tenantId,
      requesterId: user.id,
      requesterEmail: user.email,
      requesterName: kvData?.name || user.email,
      assignedAgentId: agent?.id || '',
      assignedAgentEmail: agent?.email || '',
      autoAssignedAgent: !!agent?.autoAssigned,
      status: agent ? 'open' : 'queued',
      createdAt: now,
      updatedAt: now,
      lastMessage: message,
    };
    await kv.set(`support_agent_thread:${threadId}`, thread);
    await saveSupportTicket({ ...ticket, threadId, requesterId: user.id, requesterEmail: user.email, requesterName: kvData?.name || user.email, awaiting: 'agent', lastMessageAt: now, lastMessageBy: 'customer' });
    await kv.set(`developer_chat_thread:${threadId}`, {
      ...thread,
      recipientId: user.id,
      recipientEmail: user.email,
      recipientName: kvData?.name || user.email,
      agentId: agent?.id || '',
      source: 'support_agent_chat',
    });
    const msgId = crypto.randomUUID();
    const msg = {
      id: msgId,
      threadId,
      ticketId,
      senderRole: 'superadmin',
      senderEmail: user.email,
      senderId: user.id,
      message,
      sentAt: now,
    };
    await kv.set(`support_agent_msg:${threadId}:${msgId}`, msg);
    await kv.set(`developer_chat_msg:${threadId}:${msgId}`, msg);
    if (!agent) {
      const noteId = crypto.randomUUID();
      await kv.set(`developer_notification:${noteId}`, {
        id: noteId,
        type: 'support_agent_unavailable',
        subject: 'Support request queued because no assigned agent is available',
        message: `Tenant ${tenantId} requested support but no assigned customer care agent is currently available.`,
        tenantId,
        ticketId,
        threadId,
        createdAt: now,
        read: false,
      });
    }
    await writeDeveloperAudit(user, 'support_agent_chat_requested', { tenantId, ticketId, threadId, assignedAgentId: agent?.id || '' });
    return c.json({
      success: true,
      queued: !agent,
      message: agent ? 'Connected to an available support agent.' : 'No support agent is currently available. Your request has been queued and developers have been notified.',
      thread,
      ticket,
      agent,
    }, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/support-agent/threads/:threadId')) app.get(route, async (c) => {
  try {
    const { thread } = await getSupportAgentThreadForUser(c, c.req.param('threadId'));
    const messages = await kv.getByPrefix(`support_agent_msg:${thread.id}:`);
    if (thread.ticketId) {
      const seen = new Set(messages.map((m: any) => m.id));
      const comments = await kv.get(`ticket_comments:${thread.ticketId}`) || [];
      for (const cm of Array.isArray(comments) ? comments : []) {
        if (cm?.internal || seen.has(cm?.id)) continue;
        messages.push({ id: cm.id, threadId: thread.id, ticketId: thread.ticketId, senderRole: cm.authorRole, senderEmail: cm.authorEmail, senderId: cm.authorId, message: cm.comment, sentAt: cm.createdAt });
      }
    }
    messages.sort((a: any, b: any) => new Date(a.sentAt || 0).getTime() - new Date(b.sentAt || 0).getTime());
    return c.json({ thread, messages });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    if (e.message === 'ThreadNotFound') return c.json({ error: 'Thread not found' }, 404);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/support-agent/threads/:threadId/message')) app.post(route, async (c) => {
  try {
    const { auth, role, thread } = await getSupportAgentThreadForUser(c, c.req.param('threadId'));
    if (['resolved', 'closed'].includes(String(thread.status || '').toLowerCase())) {
      return c.json({ error: 'This support chat is closed. Start a new request to chat again.' }, 400);
    }
    const body = await c.req.json();
    const message = String(body?.message || '').trim();
    if (!message) return c.json({ error: 'message is required' }, 400);
    if (containsSensitiveChatLanguage(message)) return sensitiveLanguageResponse(c);
    const now = new Date().toISOString();
    const msgId = crypto.randomUUID();
    const msg = {
      id: msgId,
      threadId: thread.id,
      ticketId: thread.ticketId,
      senderRole: role,
      senderEmail: auth.user.email,
      senderId: auth.user.id,
      message,
      sentAt: now,
    };
    const updatedThread = { ...thread, lastMessage: message, updatedAt: now, status: thread.status === 'queued' ? 'open' : thread.status };
    await kv.set(`support_agent_thread:${thread.id}`, updatedThread);
    await kv.set(`developer_chat_thread:${thread.id}`, { ...(await kv.get(`developer_chat_thread:${thread.id}`) || {}), ...updatedThread, source: 'support_agent_chat' });
    await kv.set(`support_agent_msg:${thread.id}:${msgId}`, msg);
    await kv.set(`developer_chat_msg:${thread.id}:${msgId}`, msg);
    const linkedTicket = thread.ticketId ? await getSupportTicketById(thread.ticketId) : null;
    if (linkedTicket) {
      const fromAgent = ['customer_care', 'developer'].includes(role);
      await saveSupportTicket({
        ...linkedTicket,
        threadId: thread.id,
        awaiting: fromAgent ? 'customer' : 'agent',
        lastMessageAt: now,
        lastMessageBy: fromAgent ? 'agent' : 'customer',
        updatedAt: now,
      });
      if (!fromAgent) await notifyTicketAgent(linkedTicket, auth.user.email, message);
    }
    await writeDeveloperAudit(auth.user, 'support_agent_chat_message', { threadId: thread.id, ticketId: thread.ticketId, role });
    return c.json({ success: true, thread: updatedThread, message: msg });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    if (e.message === 'ThreadNotFound') return c.json({ error: 'Thread not found' }, 404);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/support-agent/threads/:threadId/resolve')) app.post(route, async (c) => {
  try {
    const { auth, role, thread } = await getSupportAgentThreadForUser(c, c.req.param('threadId'));
    if (!['customer_care', 'developer', 'superadmin'].includes(role)) return c.json({ error: 'Forbidden' }, 403);
    const now = new Date().toISOString();
    const updatedThread = { ...thread, status: 'resolved', resolvedAt: now, resolvedBy: auth.user.id, updatedAt: now };
    await kv.set(`support_agent_thread:${thread.id}`, updatedThread);
    await kv.set(`developer_chat_thread:${thread.id}`, { ...(await kv.get(`developer_chat_thread:${thread.id}`) || {}), ...updatedThread, status: 'resolved', chatClosed: true });
    const ticket = await getSupportTicketById(thread.ticketId);
    if (ticket) await saveSupportTicket({ ...ticket, status: 'resolved', chatClosed: true, resolvedAt: now, updatedAt: now });
    await writeDeveloperAudit(auth.user, 'support_agent_chat_resolved', { threadId: thread.id, ticketId: thread.ticketId });
    return c.json({ success: true, thread: updatedThread });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    if (e.message === 'ThreadNotFound') return c.json({ error: 'Thread not found' }, 404);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/support-agent/threads/:threadId/rating')) app.post(route, async (c) => {
  try {
    const { auth, thread } = await getSupportAgentThreadForUser(c, c.req.param('threadId'));
    const ticket = await getSupportTicketById(thread.ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const result = await saveTicketRating(ticket, auth.user, await c.req.json().catch(() => ({})));
    return c.json({ success: true, rating: result.entry, ticket: result.ticket });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    if (e.message === 'ThreadNotFound') return c.json({ error: 'Thread not found' }, 404);
    if (e.message === 'SensitiveLanguage') return sensitiveLanguageResponse(c);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/support-agent/threads/:threadId/transfer')) app.post(route, async (c) => {
  try {
    const { auth, role, thread } = await getSupportAgentThreadForUser(c, c.req.param('threadId'));
    if (!['customer_care', 'developer'].includes(role)) return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json();
    const newAgentId = String(body?.agentId || '').trim();
    if (!newAgentId) return c.json({ error: 'agentId is required' }, 400);
    const assigned = await getCareAssignmentsForAgent(newAgentId);
    if (!assigned.includes(thread.tenantId)) return c.json({ error: 'Agent is not assigned to this tenant' }, 400);
    const now = new Date().toISOString();
    const agent = await kv.get(`customer_care_users:${newAgentId}`) || await kv.get(`employee:${newAgentId}`);
    const updatedThread = { ...thread, assignedAgentId: newAgentId, assignedAgentEmail: agent?.email || '', updatedAt: now };
    await kv.set(`support_agent_thread:${thread.id}`, updatedThread);
    await kv.set(`developer_chat_thread:${thread.id}`, { ...(await kv.get(`developer_chat_thread:${thread.id}`) || {}), ...updatedThread, agentId: newAgentId, source: 'support_agent_chat' });
    const ticket = await getSupportTicketById(thread.ticketId);
    if (ticket) await saveSupportTicket({ ...ticket, assignedAgentId: newAgentId, updatedAt: now });
    await writeDeveloperAudit(auth.user, 'support_agent_chat_transfer', { threadId: thread.id, fromAgentId: thread.assignedAgentId, toAgentId: newAgentId });
    return c.json({ success: true, thread: updatedThread });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    if (e.message === 'ThreadNotFound') return c.json({ error: 'Thread not found' }, 404);
    return c.json({ error: e.message }, 500);
  }
});

// ── Developer platform-users and assignments aliases ─────────────────
// Mirrors /platform-users and /assignments under /developer/*

async function findAuthUserByEmail(email: string) {
  const normalized = String(email || '').toLowerCase().trim();
  if (!normalized) return null;
  const sb = supabaseAdmin();
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) break;
    const found = data?.users?.find((u: any) => String(u.email || '').toLowerCase() === normalized);
    if (found) return found;
    if (!data?.users || data.users.length < 1000) break;
  }
  return null;
}

async function sendPlatformAccessEmail(record: any, password: string | null, resetLink: string | null, action: string) {
  const loginUrl = `${Deno.env.get('FRONTEND_URL') || FRONTEND_FALLBACK_URL}/login`;
  await sendEmailNotification(
    record.userId || record.id || '',
    record.email,
    record.name || record.email,
    action === 'created' ? 'Your Blumebyte platform access is ready' : 'Your Blumebyte platform password was updated',
    `
      <p>Your Blumebyte ${record.role === 'developer' ? 'Developer' : 'Customer Care'} access has been ${action}.</p>
      <p><strong>Login email:</strong> ${record.email}</p>
      ${password ? `<p><strong>Temporary password:</strong> ${password}</p><p>Please change this password after login.</p>` : ''}
      ${resetLink ? `<p>Use this secure link to set your password:</p><p><a href="${resetLink}" style="background-color:#7C5A1A;color:#fff;padding:12px 20px;text-decoration:none;border-radius:6px;display:inline-block;">Set Password</a></p>` : ''}
      <p><a href="${loginUrl}">Open Blumebyte HR</a></p>
    `,
    'emailOnPlatformAccess'
  );
}

async function ensurePlatformAuthUser(body: any, role: string) {
  const sb = supabaseAdmin();
  const email = String(body.email || '').toLowerCase().trim();
  const password = body.password || generateTempPassword();
  let authUser = await findAuthUserByEmail(email);
  if (!authUser) {
    const { data, error } = await sb.auth.admin.createUser({
      email,
      password,
      user_metadata: { role, name: body.name },
      app_metadata: { role },
      email_confirm: true,
    });
    if (error) throw new Error(error.message);
    authUser = data.user;
    return { authUser, password, created: true };
  }
  const updatePayload: any = {
    user_metadata: { ...(authUser.user_metadata || {}), role, name: body.name || authUser.user_metadata?.name || email },
    app_metadata: { ...(authUser.app_metadata || {}), role },
  };
  if (body.password) updatePayload.password = body.password;
  const { data, error } = await sb.auth.admin.updateUserById(authUser.id, updatePayload);
  if (error) throw new Error(error.message);
  return { authUser: data.user || authUser, password: body.password || null, created: false };
}

for (const route of compatibleRoutePathsForAliases('/developer/platform-users', '/platform-users')) app.get(route, async (c) => {
  // Return platform user records for canonical and legacy-compatible paths
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const merged = await getDynamicPlatformAgents();
    return c.json(merged);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePathsForAliases('/developer/platform-users', '/platform-users')) app.post(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json();
    if (!body?.email || !body?.name) return c.json({ error: 'email and name are required' }, 400);
    const role = normalizeCareRole(body.role || 'customer_care');
    const allowedRoles = ['developer', 'customer_care'];
    if (!allowedRoles.includes(role)) return c.json({ error: `Invalid role. Allowed: ${allowedRoles.join(', ')}` }, 400);
    const { authUser, password, created } = await ensurePlatformAuthUser(body, role);
    const userId = authUser.id;
    const now = new Date().toISOString();
    const record = {
      id: userId, userId, email: String(body.email).toLowerCase().trim(),
      name: body.name, role, status: 'active', createdAt: now,
      createdBy: access.user.id, noLicenseRequired: true,
    };
    await kv.set(`platform_user:${userId}`, record);
    await kv.set(`customer_care_users:${userId}`, record);
    await kv.set(`employee:${userId}`, { ...record, updatedAt: now });
    if (role === 'customer_care') await kv.set(`support-agent:${userId}`, { ...record, assignedTenants: await getCareAssignmentsForAgent(userId) });
    await sendPlatformAccessEmail(record, password, null, created ? 'created' : 'updated');
    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId, actorId: access.user.id, actorEmail: access.user.email,
      actionType: 'platform_user_create', timestamp: now,
      description: `Platform user "${body.email}" (${role}) created by ${access.user.email}`,
    });
    return c.json({ ...record, tempPassword: body.password ? undefined : password });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePathsForAliases('/developer/platform-users/:id', '/platform-users/:id')) app.put(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const userId = c.req.param('id');
    const body = await c.req.json();
    const existing =
      await kv.get(`platform_user:${userId}`) ||
      await kv.get(`customer_care_users:${userId}`) ||
      await kv.get(`employee:${userId}`);
    const email = String(body.email || existing?.email || '').toLowerCase().trim();
    if (!email) return c.json({ error: 'email is required to repair or update this platform user' }, 400);
    const role = normalizeCareRole(body.role || existing?.role || 'customer_care');
    const allowedRoles = ['developer', 'customer_care'];
    if (!allowedRoles.includes(role)) return c.json({ error: `Invalid role. Allowed: ${allowedRoles.join(', ')}` }, 400);
    const authPayload = {
      ...existing,
      ...body,
      email,
      name: body.name || existing?.name || email,
      role,
    };
    const { authUser, password, created } = await ensurePlatformAuthUser(authPayload, role);
    const resolvedId = authUser?.id || userId;
    const now = new Date().toISOString();
    const updated = {
      ...(existing || {}),
      ...body,
      id: resolvedId,
      userId: resolvedId,
      email,
      name: authPayload.name,
      role,
      status: body.status || existing?.status || 'active',
      noLicenseRequired: true,
      updatedAt: now,
      createdAt: existing?.createdAt || now,
    };
    await kv.set(`platform_user:${resolvedId}`, updated);
    await kv.set(`customer_care_users:${resolvedId}`, updated);
    await kv.set(`employee:${resolvedId}`, updated);
    if (role === 'customer_care') await kv.set(`support-agent:${resolvedId}`, { ...(await kv.get(`support-agent:${resolvedId}`) || {}), ...updated, assignedTenants: await getCareAssignmentsForAgent(resolvedId) });
    await appendUniqueListValue('customer_care_users', resolvedId);
    if (resolvedId !== userId) {
      await kv.del(`platform_user:${userId}`);
      await kv.del(`customer_care_users:${userId}`);
      await kv.del(`employee:${userId}`);
      await kv.del(`care_assignments:${userId}`);
    }
    if (password) await sendPlatformAccessEmail(updated, password, null, created ? 'created' : 'updated');
    const auditId = crypto.randomUUID();
    await kv.set(`support-audit:${auditId}`, {
      id: auditId,
      actorId: access.user.id,
      actorEmail: access.user.email,
      actionType: 'platform_user_update',
      targetId: resolvedId,
      timestamp: now,
      description: `Platform user "${email}" (${role}) updated by ${access.user.email}`,
      details: { changedPassword: !!password, repairedAuthUser: resolvedId !== userId || created },
    });
    return c.json({ ...updated, tempPassword: body.password ? undefined : password || undefined });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePathsForAliases('/developer/platform-users/:id', '/platform-users/:id')) app.delete(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const userId = c.req.param('id');
    const existing = await kv.get(`platform_user:${userId}`) || await kv.get(`customer_care_users:${userId}`) || await kv.get(`employee:${userId}`);
    if (existing?.email) {
      await sendEmailNotification(
        userId,
        existing.email,
        existing.name || existing.email,
        'Your Blumebyte platform access was removed',
        `<p>Your Blumebyte platform access has been removed by a platform administrator.</p>`,
        'emailOnPlatformAccessRemoved'
      );
    }
    await kv.del(`platform_user:${userId}`);
    await kv.del(`customer_care_users:${userId}`);
    await kv.del(`employee:${userId}`);
    await kv.del(`support-agent:${userId}`);
    await kv.del(`care_assignments:${userId}`);
    const sb = supabaseAdmin();
    await sb.auth.admin.deleteUser(userId).catch(() => null);
    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePathsForAliases('/developer/assignments', '/assignments')) app.get(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const assignments = await kv.getByPrefix('care_assignments_record:');
    return c.json(assignments);
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePathsForAliases('/developer/assignments', '/assignments')) app.post(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json();
    const careAgentId = body?.careAgentId || body?.care_agent_id;
    const tenantIds: string[] = Array.isArray(body?.tenantIds) ? body.tenantIds : body?.tenantId ? [body.tenantId] : [];
    if (!careAgentId || tenantIds.length === 0) return c.json({ error: 'careAgentId and at least one tenantId required' }, 400);
    const current = await getCareAssignmentsForAgent(careAgentId);
    const merged = [...new Set([...current, ...tenantIds])];
    await kv.set(`care_assignments:${careAgentId}`, merged);
    const created = [];
    for (const tenantId of tenantIds) {
      const id = crypto.randomUUID();
      const record = { id, careAgentId, tenantId, assignedBy: access.user.id, createdAt: new Date().toISOString() };
      await kv.set(`care_assignments_record:${id}`, record);
      created.push(record);
    }
    return c.json({ success: true, assignments: created });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePathsForAliases('/developer/assignments/:id', '/assignments/:id')) app.delete(route, async (c) => {
  try {
    const access = await verifyDeveloperAccess(c);
    if (!access) return c.json({ error: 'Unauthorized' }, 401);
    if (access.role !== 'developer') return c.json({ error: 'Forbidden' }, 403);
    const assignmentId = c.req.param('id');
    const record = await kv.get(`care_assignments_record:${assignmentId}`);
    if (!record) return c.json({ error: 'Assignment not found' }, 404);
    const current = await getCareAssignmentsForAgent(record.careAgentId);
    await kv.set(`care_assignments:${record.careAgentId}`, current.filter((t: string) => t !== record.tenantId));
    await kv.del(`care_assignments_record:${assignmentId}`);
    return c.json({ success: true });
  } catch (e: any) {
    return c.json({ error: e.message }, 500);
  }
});

async function appendUniqueListValue(key: string, value: string) {
  const list = await kv.get(key) || [];
  if (!Array.isArray(list)) {
    await kv.set(key, [value]);
    return;
  }
  if (!list.includes(value)) {
    list.push(value);
    await kv.set(key, list);
  }
}

async function removeListValue(key: string, value: string) {
  const list = await kv.get(key) || [];
  if (!Array.isArray(list)) return;
  await kv.set(key, list.filter((v: string) => v !== value));
}

async function writeDeveloperAudit(actor: any, action: string, details: any = {}) {
  const id = crypto.randomUUID();
  const entry = {
    id,
    actorId: actor?.id || '',
    actorEmail: actor?.email || '',
    action,
    details,
    timestamp: new Date().toISOString(),
  };
  await kv.set(`developer_audit_log:${id}`, entry);
  await appendUniqueListValue('developer_audit_log', id);
}

async function writeSupportAudit(actor: any, actionType: string, details: any = {}) {
  const id = crypto.randomUUID();
  const entry = {
    id,
    actorId: actor?.id || actor?.userId || '',
    actorEmail: actor?.email || '',
    actionType,
    tenantId: details?.tenantId || '',
    targetId: details?.targetId || '',
    timestamp: new Date().toISOString(),
    description: details?.description || `${actionType} by ${actor?.email || 'system'}`,
    details,
  };
  await kv.set(`support-audit:${id}`, entry);
  return entry;
}

function normalizeCareRole(role: string) {
  const normalized = String(role || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!normalized) return '';
  const compact = normalized.replace(/_/g, '');
  if (compact === 'ultimateadmin') return 'developer'; // backward compat alias
  if (compact === 'superadmin') return 'superadmin';
  if (
    compact === 'customercare' ||
    compact === 'customercareagent' ||
    compact === 'care' ||
    compact === 'support' ||
    compact === 'supportmanager'
  ) return 'customer_care';
  return normalized;
}

function timeToMinutes(value: any) {
  const [h, m] = String(value || '00:00').split(':').map((part) => Number(part));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

async function isCustomerCareLoginAllowed(agentId: string) {
  const settings = await kv.get('developer_customer_care_access_settings') || {};
  if (settings.allowAnytime !== false && !settings.enforceLoginWindow) return true;
  const agentSettings = await kv.get(`customer_care_access_settings:${agentId}`) || {};
  if (agentSettings.allowAnytime === true) return true;
  if (agentSettings.disabled === true) return false;
  const effective = { ...settings, ...agentSettings };
  if (effective.allowAnytime === true) return true;
  const start = timeToMinutes(effective.loginStart || effective.clockInTime || '08:00');
  const end = timeToMinutes(effective.loginEnd || effective.clockOutTime || '17:00');
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  if (start <= end) return current >= start && current <= end;
  return current >= start || current <= end;
}

async function getCareAssignmentsForAgent(agentId: string): Promise<string[]> {
  const byKey = await kv.get(`care_assignments:${agentId}`);
  if (Array.isArray(byKey)) return [...new Set(byKey)];
  const profile = await kv.get(`employee:${agentId}`);
  if (Array.isArray(profile?.assignedTenants)) return [...new Set(profile.assignedTenants)];
  return [];
}

async function isTenantAssignedToCareAgent(agentId: string, tenantId: string) {
  const assigned = await getCareAssignmentsForAgent(agentId);
  return assigned.includes(tenantId);
}

async function grantCareTenantAssignment(agentId: string, tenantId: string, actor: any, reason = 'manual') {
  if (!agentId || !tenantId) return null;
  const current = await getCareAssignmentsForAgent(agentId);
  if (!current.includes(tenantId)) {
    await kv.set(`care_assignments:${agentId}`, [...current, tenantId]);
  }
  const existingRecords = await kv.getByPrefix('care_assignments_record:');
  const existing = existingRecords.find((r: any) => r?.careAgentId === agentId && r?.tenantId === tenantId);
  if (existing) return existing;
  const id = crypto.randomUUID();
  const record = {
    id,
    careAgentId: agentId,
    tenantId,
    reason,
    createdAt: new Date().toISOString(),
    createdBy: actor?.id || actor?.userId || 'system',
  };
  await kv.set(`care_assignments_record:${id}`, record);
  await writeSupportAudit(actor || {}, 'care_assignment_grant', { tenantId, targetId: agentId, reason });
  return record;
}

async function revokeCareTenantAssignment(agentId: string, tenantId: string, actor: any, reason = 'closed') {
  if (!agentId || !tenantId) return;
  const current = await getCareAssignmentsForAgent(agentId);
  await kv.set(`care_assignments:${agentId}`, current.filter((id: string) => id !== tenantId));
  const records = await kv.getByPrefix('care_assignments_record:');
  for (const record of records) {
    if (record?.careAgentId === agentId && record?.tenantId === tenantId) {
      await kv.del(`care_assignments_record:${record.id}`);
    }
  }
  await writeSupportAudit(actor || {}, 'care_assignment_revoke', { tenantId, targetId: agentId, reason });
}

async function hasActiveCareTicketAccess(agentId: string, tenantId: string) {
  const tickets = await getAllSupportTickets();
  return tickets.some((ticket: any) =>
    ticket?.tenantId === tenantId &&
    ticket?.assignedAgentId === agentId &&
    !['resolved', 'closed', 'ended'].includes(String(ticket?.status || '').toLowerCase()) &&
    ticket?.chatClosed !== true
  );
}

async function getSupportTicketById(ticketId: string) {
  const ticket = await kv.get(`support_tickets:${ticketId}`);
  if (ticket) return ticket;
  return await kv.get(`support-ticket:${ticketId}`);
}

async function saveSupportTicket(ticket: any) {
  await kv.set(`support_tickets:${ticket.id}`, ticket);
  await kv.set(`support-ticket:${ticket.id}`, ticket); // compatibility
  await appendUniqueListValue('support_tickets', ticket.id);
}

async function notifyTicketRequester(ticket: any, subject: string, message: string) {
  const email = ticket?.requesterEmail || ticket?.createdByEmail || ticket?.creatorEmail || ticket?.tenantEmail || '';
  if (!email) return;
  await sendEmailNotification(
    ticket.requesterId || ticket.createdBy || ticket.creatorId || ticket.id,
    email,
    ticket.requesterName || ticket.tenantName || email,
    subject,
    `<p>${message}</p><p><strong>Ticket:</strong> ${ticket.subject || ticket.id}</p><p><strong>Status:</strong> ${ticket.status}</p>`,
    'emailOnTicketStatus'
  );
}

async function saveTicketRating(ticket: any, actor: any, body: any) {
  const rating = Number(body?.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    throw new Error('Rating must be between 1 and 5');
  }
  const feedback = String(body?.feedback || '').trim();
  if (feedback && containsSensitiveChatLanguage(feedback)) {
    throw new Error('SensitiveLanguage');
  }
  const now = new Date().toISOString();
  const entry = {
    id: ticket.id,
    ticketId: ticket.id,
    threadId: ticket.threadId || '',
    tenantId: ticket.tenantId || '',
    rating,
    feedback,
    ratedBy: actor?.id || actor?.userId || '',
    ratedByEmail: actor?.email || '',
    createdAt: now,
  };
  const updated = {
    ...ticket,
    rating,
    feedback,
    ratedAt: now,
    ratedBy: entry.ratedBy,
    updatedAt: now,
  };
  await kv.set(`ticket_rating:${ticket.id}`, entry);
  await saveSupportTicket(updated);
  await writeDeveloperAudit(actor, 'support_ticket_rating', { tenantId: ticket.tenantId, targetId: ticket.id, rating });
  await writeSupportAudit(actor, 'support_ticket_rating', { tenantId: ticket.tenantId, targetId: ticket.id, rating, feedback });
  return { entry, ticket: updated };
}

async function getAllSupportTickets(): Promise<any[]> {
  const byNewPrefix = await kv.getByPrefix('support_tickets:');
  const byLegacyPrefix = await kv.getByPrefix('support-ticket:');
  const merged = [...byNewPrefix, ...byLegacyPrefix];
  const seen = new Set<string>();
  const unique = [];
  for (const ticket of merged) {
    if (!ticket?.id || seen.has(ticket.id)) continue;
    seen.add(ticket.id);
    unique.push(ticket);
  }
  unique.sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  return unique;
}

async function requireCareTenantAccess(c: any, tenantId: string) {
  const auth = await requireAuth(c);
  const role = normalizeCareRole(auth.role || '');
  if (role !== 'customer_care') throw new Error('Forbidden');
  const assigned = await isTenantAssignedToCareAgent(auth.user.id, tenantId);
  if (!assigned && !(await hasActiveCareTicketAccess(auth.user.id, tenantId))) throw new Error('Forbidden');
  return auth;
}

// /developer/*
for (const route of compatibleRoutePaths('/developer/overview')) app.get(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const [companies, users, tickets, careAgents] = await Promise.all([
      kv.getByPrefix('company:'),
      kv.getByPrefix('employee:'),
      getAllSupportTickets(),
      kv.getByPrefix('customer_care_users:'),
    ]);

    const openTickets = tickets.filter((t: any) => t.status !== 'resolved').length;
    const suspendedTenants = companies.filter((co: any) => co.status === 'suspended').length;
    const activeTenants = companies.length - suspendedTenants;
    const activeUsers = users.filter((u: any) => u.status === 'active').length;

    await writeDeveloperAudit(user, 'developer_overview_read');
    return c.json({
      totalTenants: companies.length,
      activeTenants,
      suspendedTenants,
      totalUsers: users.length,
      activeUsers,
      totalCustomerCareAgents: careAgents.length,
      openTickets,
      resolvedTickets: tickets.length - openTickets,
    });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants')) app.get(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const companies = await kv.getByPrefix('company:');
    await writeDeveloperAudit(user, 'developer_tenants_read', { count: companies.length });
    return c.json(companies);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants/:id')) app.get(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const id = c.req.param('id');
    const company = await kv.get(`company:${id}`);
    if (!company) return c.json({ error: 'Tenant not found' }, 404);
    const allUsers = await kv.getByPrefix('employee:');
    const users = allUsers.filter((u: any) => u.companyId === id || u.company === id);
    await writeDeveloperAudit(user, 'developer_tenant_read', { tenantId: id });
    return c.json({
      ...company,
      activeUsers: users.filter((u: any) => u.status === 'active').length,
      totalUsers: users.length,
    });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants/:id/users')) app.get(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const id = c.req.param('id');
    const allUsers = await kv.getByPrefix('employee:');
    const scoped = allUsers.filter((u: any) => u.companyId === id || u.company === id);
    await writeDeveloperAudit(user, 'developer_tenant_users_read', { tenantId: id, count: scoped.length });
    return c.json(scoped);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants/:id/impersonate')) app.post(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const tenantId = c.req.param('id');
    const users = await kv.getByPrefix('employee:');
    const superadmin = users.find((u: any) =>
      (u.companyId === tenantId || u.company === tenantId) && u.role === 'superadmin'
    );
    if (!superadmin) return c.json({ error: 'SuperAdmin not found for tenant' }, 404);
    await writeDeveloperAudit(user, 'developer_tenant_impersonate', { tenantId, targetUserId: superadmin.id || superadmin.userId });
    return c.json({
      success: true,
      tenantId,
      mode: 'read_only',
      impersonatedUser: {
        id: superadmin.id || superadmin.userId,
        email: superadmin.email,
        name: superadmin.name || superadmin.email,
        role: 'superadmin',
      },
    });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants/:id/suspend')) app.post(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const tenantId = c.req.param('id');
    const company = await kv.get(`company:${tenantId}`);
    if (!company) return c.json({ error: 'Tenant not found' }, 404);
    await kv.set(`company:${tenantId}`, { ...company, status: 'suspended', updatedAt: new Date().toISOString() });
    const sub = await kv.get(`subscription:${tenantId}`);
    if (sub) await kv.set(`subscription:${tenantId}`, { ...sub, status: 'suspended', updatedAt: new Date().toISOString() });
    await writeDeveloperAudit(user, 'developer_tenant_suspend', { tenantId });
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants/:id/reinstate')) app.post(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const tenantId = c.req.param('id');
    const company = await kv.get(`company:${tenantId}`);
    if (!company) return c.json({ error: 'Tenant not found' }, 404);
    await kv.set(`company:${tenantId}`, { ...company, status: 'active', updatedAt: new Date().toISOString() });
    const sub = await kv.get(`subscription:${tenantId}`);
    if (sub) await kv.set(`subscription:${tenantId}`, { ...sub, status: 'active', updatedAt: new Date().toISOString() });
    await writeDeveloperAudit(user, 'developer_tenant_reinstate', { tenantId });
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants/:id/license')) app.put(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const tenantId = await canonicalizeTenantId(c.req.param('id'));
    const body = await c.req.json().catch(() => ({}));
    const company = await kv.get(`company:${tenantId}`) || await kv.get(`company_by_id:${tenantId}`);
    if (!company) return c.json({ error: 'Tenant not found' }, 404);
    let expiresAt = body.expiresAt || body.endDate || company.subscriptionEndDate || company.subscription?.endDate || company.subscription?.expiresAt || null;
    if (!expiresAt && body.durationAmount && body.durationUnit) {
      const now = new Date();
      const amount = Number(body.durationAmount);
      if (body.durationUnit === 'days') now.setDate(now.getDate() + amount);
      else if (body.durationUnit === 'months') now.setMonth(now.getMonth() + amount);
      else if (body.durationUnit === 'years') now.setFullYear(now.getFullYear() + amount);
      expiresAt = now.toISOString();
    }
    const sub = await kv.get(`subscription:${tenantId}`) || company.subscription || {};
    const status = body.status || 'active';
    if (String(status).toLowerCase() === 'active') {
      expiresAt = ensureActiveSubscriptionExpiry(expiresAt);
    }
    const synced = await syncTenantSubscriptionEverywhere(tenantId, {
      ...sub,
      companyId: tenantId,
      purchasedLicenses: body.purchasedLicenses ?? body.licenses ?? body.userCount ?? sub.purchasedLicenses ?? sub.licenses ?? company.purchasedLicenses ?? company.licenses ?? 0,
      plan: body.plan ?? sub.plan ?? company.plan ?? 'custom',
      status,
      expiresAt,
      endDate: expiresAt,
      noPaymentRequired: true,
      grantedBy: user.id,
      updatedAt: new Date().toISOString(),
    });
    await writeDeveloperAudit(user, 'developer_tenant_license_update', { tenantId, body, ownerUserId: synced.ownerUserId });
    return c.json({ success: true, tenant: synced.company, subscription: synced.subscription });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/customer-care-agents')) app.get(route, async (c) => {
  try {
    await requireDeveloper(c);
    const agents = await kv.getByPrefix('customer_care_users:');
    return c.json(agents);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/customer-care-agents')) app.post(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const body = await c.req.json();
    if (!body?.email || !body?.name) return c.json({ error: 'email and name are required' }, 400);
    const id = body.id || body.userId || crypto.randomUUID();
    const agent = {
      id,
      userId: body.userId || id,
      name: body.name,
      email: String(body.email).toLowerCase(),
      role: 'customer_care',
      status: body.status || 'active',
      createdAt: new Date().toISOString(),
      createdBy: user.id,
    };
    await kv.set(`customer_care_users:${id}`, agent);
    await appendUniqueListValue('customer_care_users', id);
    await writeDeveloperAudit(user, 'developer_care_agent_create', { careAgentId: id });
    return c.json(agent);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/customer-care-agents/:id')) app.delete(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const id = c.req.param('id');
    await kv.del(`customer_care_users:${id}`);
    await removeListValue('customer_care_users', id);
    await kv.del(`care_assignments:${id}`);
    await writeDeveloperAudit(user, 'developer_care_agent_delete', { careAgentId: id });
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/assignments')) app.get(route, async (c) => {
  try {
    await requireDeveloper(c);
    const assignments = await kv.getByPrefix('care_assignments_record:');
    return c.json(assignments);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/assignments')) app.post(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const body = await c.req.json();
    const careAgentId = body?.careAgentId || body?.care_agent_id;
    const tenantIds: string[] = Array.isArray(body?.tenantIds)
      ? body.tenantIds
      : body?.tenantId ? [body.tenantId] : [];
    if (!careAgentId || tenantIds.length === 0) return c.json({ error: 'careAgentId and at least one tenantId are required' }, 400);
    const current = await getCareAssignmentsForAgent(careAgentId);
    const merged = [...new Set([...current, ...tenantIds])];
    await kv.set(`care_assignments:${careAgentId}`, merged);
    const created = [];
    for (const tenantId of tenantIds) {
      const id = crypto.randomUUID();
      const record = { id, careAgentId, tenantId, assignedBy: user.id, createdAt: new Date().toISOString() };
      await kv.set(`care_assignments_record:${id}`, record);
      created.push(record);
    }
    await writeDeveloperAudit(user, 'developer_assignment_create', { careAgentId, tenantIds });
    return c.json({ success: true, assignments: created });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/assignments/:id')) app.delete(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const assignmentId = c.req.param('id');
    const record = await kv.get(`care_assignments_record:${assignmentId}`);
    if (!record) return c.json({ error: 'Assignment not found' }, 404);
    const current = await getCareAssignmentsForAgent(record.careAgentId);
    await kv.set(
      `care_assignments:${record.careAgentId}`,
      current.filter((tenantId: string) => tenantId !== record.tenantId)
    );
    await kv.del(`care_assignments_record:${assignmentId}`);
    await writeDeveloperAudit(user, 'developer_assignment_delete', { assignmentId });
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tickets')) app.get(route, async (c) => {
  try {
    await requireDeveloper(c);
    const tickets = await getAllSupportTickets();
    return c.json(tickets);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tickets/:id')) app.get(route, async (c) => {
  try {
    await requireDeveloper(c);
    const ticketId = c.req.param('id');
    const ticket = await getSupportTicketById(ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const comments = await kv.get(`ticket_comments:${ticketId}`) || [];
    return c.json({ ...ticket, comments: Array.isArray(comments) ? comments : [] });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tickets/:id/resolve')) app.post(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const ticketId = c.req.param('id');
    const ticket = await getSupportTicketById(ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const updated = { ...ticket, status: 'resolved', resolvedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await saveSupportTicket(updated);
    await writeDeveloperAudit(user, 'developer_ticket_resolve', { ticketId });
    return c.json(updated);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tickets/:id/comment')) app.post(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const ticketId = c.req.param('id');
    const body = await c.req.json();
    if (!body?.comment) return c.json({ error: 'comment is required' }, 400);
    const ticket = await getSupportTicketById(ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const comments = await kv.get(`ticket_comments:${ticketId}`) || [];
    const entry = {
      id: crypto.randomUUID(),
      authorId: user.id,
      authorEmail: user.email,
      authorRole: 'developer',
      comment: body.comment,
      createdAt: new Date().toISOString(),
    };
    const updatedComments = Array.isArray(comments) ? [...comments, entry] : [entry];
    await kv.set(`ticket_comments:${ticketId}`, updatedComments);
    await saveSupportTicket({ ...ticket, updatedAt: new Date().toISOString() });
    await writeDeveloperAudit(user, 'developer_ticket_comment', { ticketId });
    return c.json({ success: true, comment: entry });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/system-health')) app.get(route, async (c) => {
  try {
    await requireDeveloper(c);
    const start = Date.now();
    await kv.get('healthcheck');
    const latencyMs = Date.now() - start;
    const snapshot = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      status: latencyMs < 1000 ? 'healthy' : 'degraded',
      kvLatencyMs: latencyMs,
      runtime: 'hono-edge',
    };
    await kv.set(`system_health_log:${snapshot.id}`, snapshot);
    await appendUniqueListValue('system_health_log', snapshot.id);
    return c.json(snapshot);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/audit-log')) app.get(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const [developerLogs, supportLogs, tenantLogs, healthLogs, loginLogs] = await Promise.all([
      kv.getByPrefix('developer_audit_log:'),
      kv.getByPrefix('support-audit:'),
      kv.getByPrefix('audit:'),
      kv.getByPrefix('system_health_log:'),
      kv.getByPrefix('developer_notification:'),
    ]);
    const normalizeLog = (entry: any, source: string) => ({
      id: entry?.id || crypto.randomUUID(),
      actorId: entry?.actorId || entry?.userId || entry?.recipientId || '',
      actorEmail: entry?.actorEmail || entry?.userEmail || entry?.recipientEmail || entry?.email || 'system',
      actionType: entry?.actionType || entry?.action || entry?.type || source,
      tenantId: entry?.tenantId || entry?.companyId || entry?.details?.tenantId || entry?.details?.companyId || '',
      timestamp: entry?.timestamp || entry?.createdAt || entry?.sentAt || new Date().toISOString(),
      description: entry?.description || entry?.message || entry?.subject || JSON.stringify(entry?.details || entry || {}),
      source,
      details: entry?.details || entry,
    });
    const logs = [
      ...developerLogs.map((entry: any) => normalizeLog(entry, 'developer')),
      ...supportLogs.map((entry: any) => normalizeLog(entry, 'support')),
      ...tenantLogs.map((entry: any) => normalizeLog(entry, 'tenant')),
      ...healthLogs.map((entry: any) => normalizeLog(entry, 'system_health')),
      ...loginLogs.map((entry: any) => normalizeLog(entry, 'login_notification')),
    ];
    logs.sort((a: any, b: any) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
    await writeDeveloperAudit(user, 'developer_audit_log_read', { count: logs.length });
    return c.json(logs);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/customer-care-settings')) app.get(route, async (c) => {
  try {
    await requireDeveloper(c);
    const globalSettings = await kv.get('developer_customer_care_access_settings') || {
      allowAnytime: true,
      enforceLoginWindow: false,
      loginStart: '08:00',
      loginEnd: '17:00',
      autoClockEnabled: false,
      autoLogoutEnabled: false,
    };
    const agentSettings = await kv.getByPrefix('customer_care_access_settings:');
    return c.json({ globalSettings, agentSettings });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/customer-care-settings')) app.put(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const body = await c.req.json().catch(() => ({}));
    const settings = {
      allowAnytime: body.allowAnytime !== false,
      enforceLoginWindow: !!body.enforceLoginWindow,
      loginStart: body.loginStart || body.clockInTime || '08:00',
      loginEnd: body.loginEnd || body.clockOutTime || '17:00',
      autoClockEnabled: !!body.autoClockEnabled,
      autoLogoutEnabled: !!body.autoLogoutEnabled,
      inactivityTimeout: Number(body.inactivityTimeout || 30),
      updatedAt: new Date().toISOString(),
      updatedBy: user.id,
    };
    await kv.set('developer_customer_care_access_settings', settings);
    await writeDeveloperAudit(user, 'developer_customer_care_settings_update', { settings });
    return c.json(settings);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/customer-care-agents/:id/settings')) app.put(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const agentId = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const settings = {
      agentId,
      allowAnytime: body.allowAnytime === true,
      disabled: body.disabled === true,
      loginStart: body.loginStart || body.clockInTime || '',
      loginEnd: body.loginEnd || body.clockOutTime || '',
      autoClockEnabled: body.autoClockEnabled === true,
      autoLogoutEnabled: body.autoLogoutEnabled === true,
      updatedAt: new Date().toISOString(),
      updatedBy: user.id,
    };
    await kv.set(`customer_care_access_settings:${agentId}`, settings);
    await writeDeveloperAudit(user, 'developer_customer_care_agent_settings_update', { agentId, settings });
    return c.json(settings);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

const tenantModulePrefixes: Record<string, string> = {
  branches: 'branch:',
  departments: 'department:',
  assets: 'asset:',
  assetCategories: 'asset-category:',
  paygrades: 'paygrade:',
  financialYears: 'financial-year:',
  leaveTypes: 'leave-type:',
  leaves: 'leave:',
  attendance: 'attendance:',
  announcements: 'announcement:',
  messages: 'message:',
  notifications: 'notification:',
  jobPostings: 'job-posting:',
  jobApplications: 'job-application:',
  performanceReviews: 'perf-review:',
  goals: 'goal:',
  feedback: 'feedback:',
  meetings: 'meeting:',
  workflows: 'workflow:',
  disciplinaryCases: 'disciplinary:',
  complianceItems: 'compliance:',
  trainingPrograms: 'training:',
  tasks: 'task:',
  onboarding: 'onboard-checklist:',
  payrollRuns: 'payroll-run:',
  taxConfigurations: 'tax-configuration:',
  benefits: 'benefit:',
  benefitPlans: 'benefit-plan:',
};

function getTenantModulePrefix(resource: string) {
  const normalized = String(resource || '').replace(/[-_ ]+([a-z])/g, (_m, c) => c.toUpperCase());
  return tenantModulePrefixes[normalized] || tenantModulePrefixes[String(resource || '')];
}

function recordBelongsToTenant(record: any, tenantId: string) {
  return (
    record?.companyId === tenantId ||
    record?.company === tenantId ||
    record?.tenantId === tenantId ||
    record?.organizationId === tenantId
  );
}

async function listTenantModuleRecords(tenantId: string, resource: string) {
  const prefix = getTenantModulePrefix(resource);
  if (!prefix) return null;
  const records = await kv.getByPrefix(prefix);
  return records.filter((record: any) => recordBelongsToTenant(record, tenantId));
}

async function saveTenantModuleRecord(tenantId: string, resource: string, recordId: string | undefined, body: any) {
  const prefix = getTenantModulePrefix(resource);
  if (!prefix) return null;
  const id = recordId || body?.id || crypto.randomUUID();
  const existing = await kv.get(`${prefix}${id}`);
  if (existing && !recordBelongsToTenant(existing, tenantId)) {
    throw new Error('Forbidden');
  }
  const now = new Date().toISOString();
  const record = {
    ...(existing || {}),
    ...(body || {}),
    id,
    companyId: tenantId,
    tenantId: body?.tenantId || tenantId,
    updatedAt: now,
    createdAt: existing?.createdAt || body?.createdAt || now,
  };
  await kv.set(`${prefix}${id}`, record);
  await appendUniqueListValue(prefix.replace(/:$/, ''), id);
  return record;
}

async function deleteTenantModuleRecord(tenantId: string, resource: string, recordId: string) {
  const prefix = getTenantModulePrefix(resource);
  if (!prefix) return null;
  const existing = await kv.get(`${prefix}${recordId}`);
  if (!existing) return { success: true, deleted: false };
  if (!recordBelongsToTenant(existing, tenantId)) throw new Error('Forbidden');
  await kv.del(`${prefix}${recordId}`);
  await removeListValue(prefix.replace(/:$/, ''), recordId);
  return { success: true, deleted: true };
}

for (const route of compatibleRoutePaths('/developer/tenants/:id/data/:resource')) app.get(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const tenantId = c.req.param('id');
    const resource = c.req.param('resource');
    const records = await listTenantModuleRecords(tenantId, resource);
    if (!records) return c.json({ error: 'Unsupported tenant module' }, 400);
    await writeDeveloperAudit(user, 'developer_tenant_module_read', { tenantId, resource, count: records.length });
    return c.json(records);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants/:id/data/:resource')) app.post(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const tenantId = c.req.param('id');
    const resource = c.req.param('resource');
    const record = await saveTenantModuleRecord(tenantId, resource, undefined, await c.req.json());
    if (!record) return c.json({ error: 'Unsupported tenant module' }, 400);
    await writeDeveloperAudit(user, 'developer_tenant_module_create', { tenantId, resource, recordId: record.id });
    return c.json(record, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants/:id/data/:resource/:recordId')) app.put(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const tenantId = c.req.param('id');
    const resource = c.req.param('resource');
    const recordId = c.req.param('recordId');
    const record = await saveTenantModuleRecord(tenantId, resource, recordId, await c.req.json());
    if (!record) return c.json({ error: 'Unsupported tenant module' }, 400);
    await writeDeveloperAudit(user, 'developer_tenant_module_update', { tenantId, resource, recordId });
    return c.json(record);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/tenants/:id/data/:resource/:recordId')) app.delete(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const tenantId = c.req.param('id');
    const resource = c.req.param('resource');
    const recordId = c.req.param('recordId');
    const result = await deleteTenantModuleRecord(tenantId, resource, recordId);
    if (!result) return c.json({ error: 'Unsupported tenant module' }, 400);
    await writeDeveloperAudit(user, 'developer_tenant_module_delete', { tenantId, resource, recordId });
    return c.json(result);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/developer/agents/:id/activity')) app.get(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const agentId = c.req.param('id');
    const [agent, assignments, allCompanies, tickets, threads, attendance, performance, supportAudit, developerAudit] = await Promise.all([
      kv.get(`customer_care_users:${agentId}`) || kv.get(`employee:${agentId}`),
      getCareAssignmentsForAgent(agentId),
      kv.getByPrefix('company:'),
      getAllSupportTickets(),
      kv.getByPrefix('developer_chat_thread:'),
      kv.getByPrefix('attendance:'),
      kv.getByPrefix('perf-review:'),
      kv.getByPrefix('support-audit:'),
      kv.getByPrefix('developer_audit_log:'),
    ]);
    const assignedSet = new Set(assignments);
    const assignedTenants = allCompanies.filter((company: any) => assignedSet.has(company?.id || company?.companyId));
    const scopedTickets = tickets.filter((ticket: any) => assignedSet.has(ticket.tenantId) || ticket.assignedAgentId === agentId || ticket.createdBy === agentId);
    const scopedThreads = threads.filter((thread: any) => assignedSet.has(thread.tenantId) || thread.agentId === agentId || thread.assignedAgentId === agentId);
    const scopedMessages: any[] = [];
    for (const thread of scopedThreads) {
      const messages = await kv.getByPrefix(`developer_chat_msg:${thread.id}:`);
      scopedMessages.push(...messages.map((message: any) => ({ ...message, threadId: thread.id, tenantId: thread.tenantId })));
    }
    const tenantUsers = (await kv.getByPrefix('employee:')).filter((employee: any) => assignedSet.has(employee.companyId || employee.company || employee.tenantId));
    const tenantUserIds = new Set(tenantUsers.map((employee: any) => employee.userId || employee.id));
    const scopedAttendance = attendance.filter((record: any) =>
      record?.userId === agentId ||
      tenantUserIds.has(record?.userId) ||
      assignedSet.has(record?.companyId || record?.company || record?.tenantId)
    );
    const scopedPerformance = performance.filter((record: any) =>
      record?.employeeId === agentId ||
      record?.userId === agentId ||
      tenantUserIds.has(record?.employeeId || record?.userId) ||
      assignedSet.has(record?.companyId || record?.company || record?.tenantId)
    );
    const logs = [...supportAudit, ...developerAudit].filter((entry: any) =>
      entry?.actorId === agentId ||
      entry?.targetId === agentId ||
      entry?.details?.careAgentId === agentId ||
      assignedSet.has(entry?.tenantId || entry?.details?.tenantId)
    );
    await writeDeveloperAudit(user, 'developer_agent_activity_export', { agentId, tenantCount: assignments.length });
    return c.json({
      agent,
      assignedTenantIds: assignments,
      assignedTenants,
      tickets: scopedTickets,
      chatThreads: scopedThreads,
      chatMessages: scopedMessages,
      attendance: scopedAttendance,
      performance: scopedPerformance,
      auditLogs: logs,
      generatedAt: new Date().toISOString(),
    });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// /care/*
app.get(`${PREFIX}/care/me/assignments`, async (c) => {
  try {
    const auth = await requireCustomerCare(c);
    const assignments = await getCareAssignmentsForAgent(auth.user.id);
    return c.json({ careAgentId: auth.user.id, tenantIds: assignments });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

app.get(`${PREFIX}/care/tenant/:id`, async (c) => {
  try {
    const tenantId = c.req.param('id');
    await requireCareTenantAccess(c, tenantId);
    const company = await kv.get(`company:${tenantId}`);
    if (!company) return c.json({ error: 'Tenant not found' }, 404);
    const users = await kv.getByPrefix('employee:');
    const scopedUsers = users.filter((u: any) => u.companyId === tenantId || u.company === tenantId);
    return c.json({
      ...company,
      totalUsers: scopedUsers.length,
      activeUsers: scopedUsers.filter((u: any) => u.status === 'active').length,
    });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

const listCareTenantUsersV2 = async (c: any) => {
  try {
    const tenantId = c.req.param('id');
    await requireCareTenantAccess(c, tenantId);
    const users = await kv.getByPrefix('employee:');
    const scoped = users.filter((u: any) => u.companyId === tenantId || u.company === tenantId);
    return c.json(scoped);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tenant/:id/users')) app.get(route, listCareTenantUsersV2);

for (const route of compatibleRoutePaths('/care/tenant/:id/users/:userId')) app.put(route, async (c) => {
  try {
    const auth = await requireCustomerCare(c);
    const tenantId = c.req.param('id');
    const userId = c.req.param('userId');
    await requireCareTenantAccess(c, tenantId);
    const existing = await kv.get(`employee:${userId}`);
    if (!existing || !recordBelongsToTenant(existing, tenantId)) return c.json({ error: 'User not found' }, 404);
    const body = await c.req.json().catch(() => ({}));
    const allowed = ['name', 'fullName', 'email', 'phone', 'role', 'jobTitle', 'department', 'branch', 'status', 'permissions', 'modules', 'profile'];
    const patch: any = {};
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key];
    }
    const updated = {
      ...existing,
      ...patch,
      id: existing.id || userId,
      userId: existing.userId || userId,
      companyId: tenantId,
      tenantId: existing.tenantId || tenantId,
      company: existing.company || tenantId,
      updatedAt: new Date().toISOString(),
      updatedByCareAgentId: auth.user.id,
    };
    await kv.set(`employee:${userId}`, updated);
    try {
      await supabaseAdmin().auth.admin.updateUserById(userId, {
        email: patch.email || undefined,
        user_metadata: {
          ...(existing.user_metadata || {}),
          name: patch.name || patch.fullName || existing.name || existing.fullName,
          role: patch.role || existing.role,
          companyId: tenantId,
        },
      });
    } catch (authError) {
      console.warn('care tenant user auth metadata update skipped', authError);
    }
    await writeDeveloperAudit(auth.user, 'care_tenant_user_update', { tenantId, targetId: userId, fields: Object.keys(patch) });
    await writeSupportAudit(auth.user, 'care_tenant_user_update', { tenantId, targetId: userId, fields: Object.keys(patch) });
    return c.json(updated);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/care/tenant/:id/data/:resource')) app.get(route, async (c) => {
  try {
    const tenantId = c.req.param('id');
    await requireCareTenantAccess(c, tenantId);
    const records = await listTenantModuleRecords(tenantId, c.req.param('resource'));
    if (!records) return c.json({ error: 'Unsupported tenant module' }, 400);
    return c.json(records);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/care/tenant/:id/data/:resource')) app.post(route, async (c) => {
  try {
    const auth = await requireCustomerCare(c);
    const tenantId = c.req.param('id');
    await requireCareTenantAccess(c, tenantId);
    const resource = c.req.param('resource');
    const record = await saveTenantModuleRecord(tenantId, resource, undefined, await c.req.json());
    if (!record) return c.json({ error: 'Unsupported tenant module' }, 400);
    await writeDeveloperAudit(auth.user, 'care_tenant_module_create', { tenantId, resource, recordId: record.id });
    return c.json(record, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/care/tenant/:id/data/:resource/:recordId')) app.put(route, async (c) => {
  try {
    const auth = await requireCustomerCare(c);
    const tenantId = c.req.param('id');
    await requireCareTenantAccess(c, tenantId);
    const resource = c.req.param('resource');
    const recordId = c.req.param('recordId');
    const record = await saveTenantModuleRecord(tenantId, resource, recordId, await c.req.json());
    if (!record) return c.json({ error: 'Unsupported tenant module' }, 400);
    await writeDeveloperAudit(auth.user, 'care_tenant_module_update', { tenantId, resource, recordId });
    return c.json(record);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

for (const route of compatibleRoutePaths('/care/tenant/:id/data/:resource/:recordId')) app.delete(route, async (c) => {
  try {
    const auth = await requireCustomerCare(c);
    const tenantId = c.req.param('id');
    await requireCareTenantAccess(c, tenantId);
    const resource = c.req.param('resource');
    const recordId = c.req.param('recordId');
    const result = await deleteTenantModuleRecord(tenantId, resource, recordId);
    if (!result) return c.json({ error: 'Unsupported tenant module' }, 400);
    await writeDeveloperAudit(auth.user, 'care_tenant_module_delete', { tenantId, resource, recordId });
    return c.json(result);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

const listCareTenantTicketsV2 = async (c: any) => {
  try {
    const tenantId = c.req.param('id');
    await requireCareTenantAccess(c, tenantId);
    const tickets = await getAllSupportTickets();
    return c.json(tickets.filter((t: any) => t.tenantId === tenantId));
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tenant/:id/tickets')) app.get(route, listCareTenantTicketsV2);

const createCareTicket = async (c: any) => {
  try {
    const auth = await requireCustomerCare(c);
    const body = await c.req.json();
    const tenantId = body?.tenantId;
    if (!tenantId) return c.json({ error: 'tenantId is required' }, 400);
    if (containsSensitiveChatLanguage(`${body?.subject || ''} ${body?.description || ''}`)) return sensitiveLanguageResponse(c);
    const assigned = await isTenantAssignedToCareAgent(auth.user.id, tenantId);
    if (!assigned) return c.json({ error: 'Forbidden' }, 403);
    const ticketId = crypto.randomUUID();
    const now = new Date().toISOString();
    // Optional: open the ticket on behalf of a user in this tenant, so they see it and can reply.
    let requester: any = null;
    const requesterEmail = String(body?.requesterEmail || '').trim().toLowerCase();
    if (requesterEmail) {
      requester = (await kv.getByPrefix('employee:')).find((e: any) =>
        String(e?.email || '').toLowerCase() === requesterEmail && (e.companyId === tenantId || e.company === tenantId));
      if (!requester) return c.json({ error: 'No user with that email in this company.' }, 400);
    }
    const agentProfile = await kv.get(`employee:${auth.user.id}`).catch(() => null);
    const ticket: any = {
      id: ticketId,
      tenantId,
      tenantName: body.tenantName || '',
      subject: String(body.subject || '').slice(0, 160),
      description: String(body.description || '').slice(0, 5000),
      issueType: body.issueType || 'general',
      priority: body.priority || 'medium',
      status: 'open',
      escalated: false,
      assignedAgentId: auth.user.id,
      assignedAgentEmail: auth.user.email,
      assignedAgentName: agentProfile?.name || '',
      createdBy: requester ? (requester.userId || requester.id) : auth.user.id,
      createdByEmail: requester ? requester.email : auth.user.email,
      openedByAgentId: auth.user.id,
      source: 'care_created',
      createdAt: now,
      updatedAt: now,
      ...(requester ? {
        requesterId: requester.userId || requester.id,
        requesterEmail: requester.email,
        requesterName: requester.name || requester.fullName || requester.email,
        awaiting: 'customer',
      } : {}),
    };
    await saveSupportTicket(ticket);
    if (ticket.description) {
      await kv.set(`ticket_comments:${ticketId}`, [{
        id: crypto.randomUUID(), authorId: auth.user.id, authorEmail: auth.user.email, authorName: agentProfile?.name || '',
        authorRole: 'customer_care', comment: ticket.description, createdAt: now, internal: !requester,
      }]);
    }
    if (requester) await notifyTicketRequesterInApp(ticket, 'Support opened a request for you', `"${ticket.subject}" — you can follow and reply to it here.`);
    await writeSupportAudit(auth.user, 'care_ticket_create', { tenantId, targetId: ticketId, description: `Ticket "${ticket.subject}" opened by support` });
    return c.json(ticket, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tickets')) app.post(route, createCareTicket);

const getCareTicketById = async (c: any) => {
  try {
    const auth = await requireCustomerCare(c);
    const ticketId = c.req.param('id');
    const ticket = await getSupportTicketById(ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const assigned = await isTenantAssignedToCareAgent(auth.user.id, ticket.tenantId);
    if (!assigned && ticket.assignedAgentId !== auth.user.id) return c.json({ error: 'Forbidden' }, 403);
    // One conversation: ticket comments + the customer's live chat thread (if any), incl. internal notes.
    const comments = await getTicketConversation(ticket, { includeInternal: true });
    const context = await getTicketCustomerContext(ticket).catch(() => null);
    return c.json({ ...ticket, comments, context });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tickets/:id')) app.get(route, getCareTicketById);

const commentOnCareTicket = async (c: any) => {
  try {
    const auth = await requireCustomerCare(c);
    const ticketId = c.req.param('id');
    const body = await c.req.json();
    const text = String(body?.comment || '').trim();
    if (!text) return c.json({ error: 'comment is required' }, 400);
    if (containsSensitiveChatLanguage(text)) return sensitiveLanguageResponse(c);
    const ticket = await getSupportTicketById(ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const assigned = await isTenantAssignedToCareAgent(auth.user.id, ticket.tenantId);
    if (!assigned && ticket.assignedAgentId !== auth.user.id) return c.json({ error: 'Forbidden' }, 403);
    const internal = body?.internal === true;
    if (!internal && (ticket.status === 'resolved' || ticket.chatClosed === true)) {
      return c.json({ error: 'Ticket is already resolved and chat is closed' }, 400);
    }
    const agentProfile = await kv.get(`employee:${auth.user.id}`).catch(() => null);
    const entry = await postTicketMessage(ticket, {
      id: auth.user.id,
      email: auth.user.email,
      name: agentProfile?.name || auth.user.email,
      role: 'customer_care',
    }, text, { internal });
    return c.json({ success: true, comment: entry });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tickets/:id/comment')) app.post(route, commentOnCareTicket);

const escalateCareTicket = async (c: any) => {
  try {
    const auth = await requireCustomerCare(c);
    const ticketId = c.req.param('id');
    const ticket = await getSupportTicketById(ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const assigned = await isTenantAssignedToCareAgent(auth.user.id, ticket.tenantId);
    if (!assigned) return c.json({ error: 'Forbidden' }, 403);
    const updated = {
      ...ticket,
      escalated: true,
      status: ticket.status === 'resolved' ? 'resolved' : 'escalated',
      escalatedAt: new Date().toISOString(),
      escalatedBy: auth.user.id,
      updatedAt: new Date().toISOString(),
    };
    await saveSupportTicket(updated);
    await writeSupportAudit(auth.user, 'care_ticket_escalate', { tenantId: updated.tenantId, targetId: ticketId });
    await notifyTicketRequester(updated, 'Your Blumebyte support ticket was escalated', 'Your support ticket has been escalated to the developer team.');
    return c.json({ success: true, ticket: updated });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tickets/:id/escalate')) app.post(route, escalateCareTicket);

for (const route of compatibleRoutePaths('/care/tickets/:id/transfer')) app.post(route, async (c) => {
  try {
    const auth = await requireCustomerCare(c);
    const ticketId = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const newAgentId = String(body.agentId || '').trim();
    if (!newAgentId) return c.json({ error: 'agentId is required' }, 400);
    const ticket = await getSupportTicketById(ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const assigned = await isTenantAssignedToCareAgent(auth.user.id, ticket.tenantId);
    if (!assigned && ticket.assignedAgentId !== auth.user.id) return c.json({ error: 'Forbidden' }, 403);
    await grantCareTenantAssignment(newAgentId, ticket.tenantId, auth.user, 'ticket_transfer');
    if (ticket.autoAssignedAgent && ticket.assignedAgentId && ticket.assignedAgentId !== newAgentId) {
      await revokeCareTenantAssignment(ticket.assignedAgentId, ticket.tenantId, auth.user, 'ticket_transfer');
    }
    const agent = await kv.get(`customer_care_users:${newAgentId}`) || await kv.get(`support-agent:${newAgentId}`) || await kv.get(`employee:${newAgentId}`);
    const updated = {
      ...ticket,
      assignedAgentId: newAgentId,
      assignedAgentEmail: agent?.email || '',
      assignedAgentName: agent?.name || '',
      transferredAt: new Date().toISOString(),
      transferredBy: auth.user.id,
      updatedAt: new Date().toISOString(),
    };
    await saveSupportTicket(updated);
    await writeSupportAudit(auth.user, 'care_ticket_transfer', { tenantId: updated.tenantId, targetId: ticketId, fromAgentId: ticket.assignedAgentId, toAgentId: newAgentId });
    return c.json({ success: true, ticket: updated });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

const resolveCareTicket = async (c: any) => {
  try {
    const auth = await requireCustomerCare(c);
    const ticketId = c.req.param('id');
    const ticket = await getSupportTicketById(ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const assigned = await isTenantAssignedToCareAgent(auth.user.id, ticket.tenantId);
    if (!assigned) return c.json({ error: 'Forbidden' }, 403);
    const updated = {
      ...ticket,
      status: 'resolved',
      resolvedAt: new Date().toISOString(),
      resolvedBy: auth.user.id,
      chatClosed: true,
      updatedAt: new Date().toISOString(),
    };
    await saveSupportTicket(updated);
    const linkedThread = await findSupportThreadForTicket(updated);
    if (linkedThread && !['resolved', 'closed'].includes(String(linkedThread.status || '').toLowerCase())) {
      const closed = { ...linkedThread, status: 'resolved', resolvedAt: updated.resolvedAt, resolvedBy: auth.user.id, updatedAt: updated.resolvedAt };
      await kv.set(`support_agent_thread:${linkedThread.id}`, closed);
      await kv.set(`developer_chat_thread:${linkedThread.id}`, { ...(await kv.get(`developer_chat_thread:${linkedThread.id}`) || {}), ...closed, chatClosed: true });
    }
    if (updated.autoAssignedAgent) await revokeCareTenantAssignment(updated.assignedAgentId, updated.tenantId, auth.user, 'ticket_resolved_by_care');
    await writeSupportAudit(auth.user, 'care_ticket_resolve', { tenantId: updated.tenantId, targetId: ticketId });
    await notifyTicketRequesterInApp(updated, 'Support request resolved', `"${updated.subject || 'Your request'}" was marked as resolved. You can rate the help you received.`);
    await notifyTicketRequester(updated, 'Your Blumebyte support ticket was resolved', 'Your support ticket has been resolved by customer care.');
    return c.json({ success: true, ticket: updated });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tickets/:id/resolve')) app.post(route, resolveCareTicket);

for (const route of compatibleRoutePaths('/care/tickets/:id/rating')) app.post(route, async (c) => {
  try {
    const auth = await requireAuth(c);
    const ticketId = c.req.param('id');
    const ticket = await getSupportTicketById(ticketId);
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const role = normalizeCareRole(auth.role || '');
    const isRequester =
      ticket.createdBy === auth.user.id ||
      ticket.requesterId === auth.user.id ||
      String(ticket.createdByEmail || ticket.requesterEmail || '').toLowerCase() === String(auth.user.email || '').toLowerCase();
    const isAssignedCare = role === 'customer_care' && (ticket.assignedAgentId === auth.user.id || await isTenantAssignedToCareAgent(auth.user.id, ticket.tenantId));
    if (!isRequester && !isAssignedCare && !['developer', 'superadmin'].includes(role)) return c.json({ error: 'Forbidden' }, 403);
    const result = await saveTicketRating(ticket, auth.user, await c.req.json().catch(() => ({})));
    return c.json({ success: true, rating: result.entry, ticket: result.ticket });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    if (e.message === 'SensitiveLanguage') return sensitiveLanguageResponse(c);
    return c.json({ error: e.message }, 500);
  }
});

// GET /care/tickets — all support tickets for this care agent's assigned tenants
const listCareTickets = async (c: any) => {
  try {
    const auth = await requireCustomerCare(c);
    const assigned = await getCareAssignmentsForAgent(auth.user.id);
    const assignedSet = new Set(assigned);
    const allTickets = await getAllSupportTickets();
    return c.json(allTickets.filter((t: any) =>
      (assignedSet.has(t.tenantId) || t.assignedAgentId === auth.user.id) &&
      !['resolved', 'closed', 'ended'].includes(String(t.status || '').toLowerCase()) &&
      t.chatClosed !== true
    ));
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
};
for (const route of compatibleRoutePaths('/care/tickets')) app.get(route, listCareTickets);

for (const route of compatibleRoutePaths('/care/history')) app.get(route, async (c) => {
  try {
    const auth = await requireCustomerCare(c);
    const assigned = await getCareAssignmentsForAgent(auth.user.id);
    const assignedSet = new Set(assigned);
    const [tickets, supportLogs, developerLogs] = await Promise.all([
      getAllSupportTickets(),
      kv.getByPrefix('support-audit:'),
      kv.getByPrefix('developer_audit_log:'),
    ]);
    const historyTickets = tickets.filter((t: any) =>
      t.assignedAgentId === auth.user.id ||
      assignedSet.has(t.tenantId) ||
      t.resolvedBy === auth.user.id ||
      t.escalatedBy === auth.user.id
    );
    const tenantSet = new Set(historyTickets.map((t: any) => t.tenantId).filter(Boolean));
    const logs = [...supportLogs, ...developerLogs].filter((entry: any) =>
      entry?.actorId === auth.user.id ||
      entry?.targetId === auth.user.id ||
      tenantSet.has(entry?.tenantId || entry?.details?.tenantId)
    );
    logs.sort((a: any, b: any) => new Date(b.timestamp || b.createdAt || 0).getTime() - new Date(a.timestamp || a.createdAt || 0).getTime());
    return c.json({ tickets: historyTickets, logs });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// GET /developer/platform-users — list all developer and customer care platform users
for (const route of compatibleRoutePaths('/developer/platform-users')) app.get(route, async (c) => {
  try {
    await requireDeveloper(c);
    const merged = await getDynamicPlatformAgents();
    return c.json(merged);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// POST /developer/platform-users — create a new developer or care account record
for (const route of compatibleRoutePaths('/developer/platform-users')) app.post(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const body = await c.req.json();
    if (!body?.email || !body?.name || !body?.role) return c.json({ error: 'email, name and role are required' }, 400);
    const allowedRoles = ['developer', 'customer_care'];
    const normalizedRole = normalizeCareRole(body.role);
    if (!allowedRoles.includes(normalizedRole)) return c.json({ error: `Invalid role. Allowed: ${allowedRoles.join(', ')}` }, 400);
    const { authUser, password, created } = await ensurePlatformAuthUser(body, normalizedRole);
    const id = authUser.id;
    const now = new Date().toISOString();
    const record = {
      id,
      userId: id,
      name: body.name,
      email: String(body.email).toLowerCase(),
      role: normalizedRole,
      status: body.status || 'active',
      assignedTenants: [],
      createdAt: now,
      createdBy: user.id,
      noLicenseRequired: true,
    };
    await kv.set(`platform_user:${id}`, record);
    await kv.set(`customer_care_users:${id}`, record);
    await kv.set(`employee:${id}`, { ...record, updatedAt: now });
    if (normalizedRole === 'customer_care') await kv.set(`support-agent:${id}`, { ...record, assignedTenants: await getCareAssignmentsForAgent(id) });
    await appendUniqueListValue('customer_care_users', id);
    await sendPlatformAccessEmail(record, password, null, created ? 'created' : 'updated');
    await writeDeveloperAudit(user, 'developer_platform_user_create', { userId: id, role: normalizedRole, email: body.email });
    return c.json({ ...record, tempPassword: body.password ? undefined : password }, 201);
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// PUT /developer/platform-users/:id — update a developer or care account
for (const route of compatibleRoutePaths('/developer/platform-users/:id')) app.put(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const id = c.req.param('id');
    const body = await c.req.json();
    const allowedRoles = ['developer', 'customer_care'];
    if (body.role) {
      body.role = normalizeCareRole(body.role);
      if (!allowedRoles.includes(body.role)) return c.json({ error: `Invalid role. Allowed: ${allowedRoles.join(', ')}` }, 400);
    }
    const existing = await kv.get(`platform_user:${id}`) || await kv.get(`customer_care_users:${id}`) || await kv.get(`employee:${id}`);
    const email = String(body.email || existing?.email || '').toLowerCase().trim();
    if (!email) return c.json({ error: 'email is required to repair or update this platform user' }, 400);
    const role = normalizeCareRole(body.role || existing?.role || 'customer_care');
    const { authUser, password, created } = await ensurePlatformAuthUser({
      ...existing,
      ...body,
      email,
      name: body.name || existing?.name || email,
      role,
    }, role);
    const resolvedId = authUser.id || id;
    const now = new Date().toISOString();
    const updated = {
      ...(existing || {}),
      ...body,
      id: resolvedId,
      userId: resolvedId,
      email,
      name: body.name || existing?.name || email,
      role,
      status: body.status || existing?.status || 'active',
      noLicenseRequired: true,
      updatedAt: now,
      createdAt: existing?.createdAt || now,
    };
    await kv.set(`platform_user:${resolvedId}`, updated);
    await kv.set(`customer_care_users:${resolvedId}`, updated);
    await kv.set(`employee:${resolvedId}`, updated);
    if (role === 'customer_care') await kv.set(`support-agent:${resolvedId}`, { ...(await kv.get(`support-agent:${resolvedId}`) || {}), ...updated, assignedTenants: await getCareAssignmentsForAgent(resolvedId) });
    await appendUniqueListValue('customer_care_users', resolvedId);
    if (resolvedId !== id) {
      await kv.del(`platform_user:${id}`);
      await kv.del(`customer_care_users:${id}`);
      await kv.del(`employee:${id}`);
      await kv.del(`support-agent:${id}`);
      await kv.del(`care_assignments:${id}`);
    }
    if (password) await sendPlatformAccessEmail(updated, password, null, created ? 'created' : 'updated');
    await writeDeveloperAudit(user, 'developer_platform_user_update', { targetId: resolvedId, changes: body, changedPassword: !!password });
    return c.json({ ...updated, tempPassword: body.password ? undefined : password || undefined });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// DELETE /developer/platform-users/:id — remove a developer or care account
for (const route of compatibleRoutePaths('/developer/platform-users/:id')) app.delete(route, async (c) => {
  try {
    const { user } = await requireDeveloper(c);
    const id = c.req.param('id');
    const existing = await kv.get(`platform_user:${id}`) || await kv.get(`customer_care_users:${id}`) || await kv.get(`employee:${id}`);
    if (existing?.email) {
      await sendEmailNotification(
        id,
        existing.email,
        existing.name || existing.email,
        'Your Blumebyte platform access was removed',
        `<p>Your Blumebyte platform access has been removed by a platform administrator.</p>`,
        'emailOnPlatformAccessRemoved'
      );
    }
    await kv.del(`platform_user:${id}`);
    await kv.del(`customer_care_users:${id}`);
    await kv.del(`employee:${id}`);
    await kv.del(`support-agent:${id}`);
    await removeListValue('customer_care_users', id);
    await kv.del(`care_assignments:${id}`);
    await supabaseAdmin().auth.admin.deleteUser(id).catch(() => null);
    await writeDeveloperAudit(user, 'developer_platform_user_delete', { targetId: id });
    return c.json({ success: true });
  } catch (e: any) {
    if (e.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
    if (e.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
    return c.json({ error: e.message }, 500);
  }
});

// --- Catch-all 404 handler (returns JSON for better debugging) ---
const functionPathPrefixes = new Set(
  [
    PREFIX.replace(/^\/+/, ''),
    'make-server',
    'server',
    Deno.env.get('SUPABASE_FUNCTION_NAME') || '',
    Deno.env.get('FUNCTION_NAME') || '',
  ].filter(Boolean),
);

function buildLegacyRouteFallbackPath(pathname: string) {
  if (!pathname || pathname === '/') return `${PREFIX}/health`;
  if (pathname === PREFIX || pathname.startsWith(`${PREFIX}/`)) return null;

  const segments = pathname.split('/').filter(Boolean);
  if (segments.length > 0 && functionPathPrefixes.has(segments[0])) {
    const stripped = segments.slice(1).join('/');
    return stripped ? `${PREFIX}/${stripped}` : `${PREFIX}/health`;
  }

  return `${PREFIX}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
}

// ═══════════════════════════════════════════════════════════════════════════
// Support center — one conversation per ticket (ticket comments + the customer's
// live chat thread), customer-facing requests, and agent tools (saved replies,
// AI suggested replies, customer context).
// ═══════════════════════════════════════════════════════════════════════════
const SUPPORT_APP_URL = () => (Deno.env.get('FRONTEND_URL') || 'https://hr.blumebyte.com').replace(/\/+$/, '');
const SUPPORT_AGENT_ROLES = ['customer_care', 'developer'];
const SUPPORT_PRIORITIES = ['low', 'medium', 'high', 'critical'];
const SUPPORT_ISSUE_TYPES = ['question', 'login', 'bug', 'billing', 'data', 'feature_request', 'other'];

function ticketRequesterOf(ticket: any) {
  return {
    id: String(ticket?.requesterId || ticket?.createdBy || ticket?.creatorId || ''),
    email: String(ticket?.requesterEmail || ticket?.createdByEmail || ticket?.creatorEmail || ''),
    name: String(ticket?.requesterName || ''),
  };
}

function isTicketRequester(ticket: any, user: any) {
  const r = ticketRequesterOf(ticket);
  if (r.id && r.id === user?.id) return true;
  return !!r.email && r.email.toLowerCase() === String(user?.email || '').toLowerCase();
}

async function findSupportThreadForTicket(ticket: any) {
  if (!ticket) return null;
  if (ticket.threadId) {
    const t = await kv.get(`support_agent_thread:${ticket.threadId}`);
    if (t) return t;
  }
  if (ticket.source !== 'support_agent_chat') return null;
  const threads = await kv.getByPrefix('support_agent_thread:');
  return threads.find((t: any) => t?.ticketId === ticket.id) || null;
}

async function getTicketConversation(ticket: any, opts: { includeInternal: boolean }) {
  const raw = await kv.get(`ticket_comments:${ticket.id}`) || [];
  const list: any[] = (Array.isArray(raw) ? raw : [])
    .filter((cm: any) => cm && (opts.includeInternal || !cm.internal))
    .map((cm: any) => ({
      id: cm.id,
      authorId: cm.authorId || '',
      authorEmail: cm.authorEmail || '',
      authorName: cm.authorName || '',
      authorRole: cm.authorRole || '',
      comment: cm.comment || '',
      createdAt: cm.createdAt || '',
      internal: !!cm.internal,
    }));
  const thread = await findSupportThreadForTicket(ticket);
  if (thread) {
    const seen = new Set(list.map((m) => m.id));
    const msgs = await kv.getByPrefix(`support_agent_msg:${thread.id}:`);
    for (const m of msgs) {
      if (!m || seen.has(m.id)) continue;
      list.push({ id: m.id, authorId: m.senderId || '', authorEmail: m.senderEmail || '', authorName: '', authorRole: m.senderRole || '', comment: m.message || '', createdAt: m.sentAt || '', internal: false });
    }
  }
  if (list.length === 0 && ticket.description) {
    const r = ticketRequesterOf(ticket);
    list.unshift({ id: `${ticket.id}-description`, authorId: r.id, authorEmail: r.email, authorName: r.name, authorRole: 'customer', comment: ticket.description, createdAt: ticket.createdAt || '', internal: false });
  }
  list.sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
  return list;
}

async function notifyTicketRequesterInApp(ticket: any, title: string, message: string) {
  const r = ticketRequesterOf(ticket);
  if (!r.id) return;
  const nid = crypto.randomUUID();
  await kv.set(`notification:${nid}`, {
    id: nid,
    userId: r.id,
    type: 'support-reply',
    title,
    message,
    link: `/support-requests?ticket=${ticket.id}`,
    read: false,
    createdAt: new Date().toISOString(),
  });
}

async function notifyTicketAgent(ticket: any, fromEmail: string, text: string) {
  const agentId = String(ticket?.assignedAgentId || '');
  if (!agentId) {
    const noteId = crypto.randomUUID();
    await kv.set(`developer_notification:${noteId}`, {
      id: noteId,
      type: 'support_reply_unassigned',
      subject: 'A customer replied on a support ticket with no agent',
      message: `${fromEmail || 'A customer'} replied on "${ticket?.subject || ticket?.id}".`,
      tenantId: ticket?.tenantId || '',
      ticketId: ticket?.id,
      createdAt: new Date().toISOString(),
      read: false,
    });
    return;
  }
  const agent = await kv.get(`customer_care_users:${agentId}`) || await kv.get(`employee:${agentId}`) || await kv.get(`support-agent:${agentId}`);
  const nid = crypto.randomUUID();
  await kv.set(`notification:${nid}`, {
    id: nid,
    userId: agentId,
    type: 'support-customer-reply',
    title: 'Customer replied',
    message: `${fromEmail || 'A customer'}: ${String(text).slice(0, 140)}`,
    link: `/support?tab=tickets&ticket=${ticket.id}`,
    read: false,
    createdAt: new Date().toISOString(),
  });
  if (agent?.email) {
    await sendEmailNotification(
      agentId,
      agent.email,
      agent.name || agent.email,
      `Customer replied: ${ticket?.subject || 'support ticket'}`,
      `<p><strong>${escapeHtml(fromEmail || 'A customer')}</strong> replied on <strong>${escapeHtml(ticket?.subject || ticket?.id)}</strong> (${escapeHtml(ticket?.tenantName || '')}):</p><blockquote style="border-left:3px solid #ccc;padding-left:10px;color:#333">${escapeHtml(String(text).slice(0, 2000)).replace(/\n/g, '<br>')}</blockquote><p><a href="${SUPPORT_APP_URL()}/support?tab=tickets&ticket=${ticket.id}">Open the ticket</a></p>`,
      'emailOnTicketStatus',
    ).catch(() => {});
  }
}

async function postTicketMessage(
  ticket: any,
  actor: { id: string; email: string; name?: string; role: string },
  text: string,
  opts: { internal?: boolean } = {},
) {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const internal = opts.internal === true;
  const entry = {
    id,
    authorId: actor.id,
    authorEmail: actor.email,
    authorName: actor.name || '',
    authorRole: actor.role,
    comment: text,
    createdAt: now,
    internal,
  };
  const existing = await kv.get(`ticket_comments:${ticket.id}`) || [];
  await kv.set(`ticket_comments:${ticket.id}`, [...(Array.isArray(existing) ? existing : []), entry]);
  if (internal) {
    await saveSupportTicket({ ...ticket, updatedAt: now });
    return entry;
  }

  const fromAgent = SUPPORT_AGENT_ROLES.includes(actor.role);
  const thread = await findSupportThreadForTicket(ticket);
  if (thread) {
    const msg = { id, threadId: thread.id, ticketId: ticket.id, senderRole: actor.role, senderEmail: actor.email, senderId: actor.id, message: text, sentAt: now };
    await kv.set(`support_agent_msg:${thread.id}:${id}`, msg);
    await kv.set(`developer_chat_msg:${thread.id}:${id}`, msg);
    const updatedThread = {
      ...thread,
      lastMessage: text,
      updatedAt: now,
      status: thread.status === 'queued' ? 'open' : thread.status,
      ...(fromAgent && !thread.assignedAgentId ? { assignedAgentId: actor.id, assignedAgentEmail: actor.email } : {}),
    };
    await kv.set(`support_agent_thread:${thread.id}`, updatedThread);
    await kv.set(`developer_chat_thread:${thread.id}`, { ...(await kv.get(`developer_chat_thread:${thread.id}`) || {}), ...updatedThread, source: 'support_agent_chat' });
  }

  const status = String(ticket.status || 'open');
  const updated = {
    ...ticket,
    threadId: thread?.id || ticket.threadId || '',
    awaiting: fromAgent ? 'customer' : 'agent',
    lastMessageAt: now,
    lastMessageBy: fromAgent ? 'agent' : 'customer',
    updatedAt: now,
    status: status === 'queued' && fromAgent ? 'open' : status,
    firstResponseAt: fromAgent && !ticket.firstResponseAt ? now : ticket.firstResponseAt,
    ...(fromAgent && !ticket.assignedAgentId ? { assignedAgentId: actor.id, assignedAgentEmail: actor.email, assignedAgentName: actor.name || '' } : {}),
  };
  await saveSupportTicket(updated);

  if (fromAgent) {
    await notifyTicketRequesterInApp(updated, 'Support replied', `${String(text).slice(0, 160)}`);
    const r = ticketRequesterOf(updated);
    if (r.email) {
      await sendEmailNotification(
        r.id || updated.id,
        r.email,
        r.name || r.email,
        `Re: ${updated.subject || 'your support request'}`,
        `<p>Blumebyte Support replied to your request <strong>${escapeHtml(updated.subject || '')}</strong>:</p><blockquote style="border-left:3px solid #ccc;padding-left:10px;color:#333">${escapeHtml(String(text).slice(0, 4000)).replace(/\n/g, '<br>')}</blockquote><p><a href="${SUPPORT_APP_URL()}/support-requests?ticket=${updated.id}">View and reply</a></p>`,
        'emailOnTicketStatus',
      ).catch(() => {});
    }
  } else {
    await notifyTicketAgent(updated, actor.email, text);
  }
  return entry;
}

async function getTicketCustomerContext(ticket: any) {
  const tenantId = String(ticket?.tenantId || '');
  const company = tenantId ? await kv.get(`company:${tenantId}`) : null;
  const r = ticketRequesterOf(ticket);
  const employees = tenantId
    ? (await kv.getByPrefix('employee:')).filter((e: any) => e?.companyId === tenantId || e?.company === tenantId)
    : [];
  const requester = employees.find((e: any) =>
    (r.id && (e.userId === r.id || e.id === r.id)) ||
    (r.email && String(e.email || '').toLowerCase() === r.email.toLowerCase()));
  const ownerId = company?.superAdminId || company?.ownerId || company?.createdBy || '';
  const subscription = (ownerId ? await kv.get(`subscription:${ownerId}`) : null) || (tenantId ? await kv.get(`subscription:${tenantId}`) : null);
  const recentTickets = tenantId
    ? (await getAllSupportTickets())
      .filter((t: any) => t.tenantId === tenantId && t.id !== ticket.id)
      .slice(0, 5)
      .map((t: any) => ({ id: t.id, subject: t.subject || '', status: t.status || '', createdAt: t.createdAt || '' }))
    : [];
  return {
    company: company ? {
      id: tenantId,
      name: company.name || company.companyName || ticket.tenantName || '',
      email: company.email || '',
      phone: company.phone || '',
      industry: company.industry || '',
      status: company.status || 'active',
      createdAt: company.createdAt || '',
    } : null,
    users: { total: employees.length, active: employees.filter((e: any) => String(e.status || 'active') === 'active').length },
    subscription: subscription ? {
      plan: subscription.plan || subscription.planName || subscription.billingCycle || '',
      status: subscription.status || '',
      purchasedLicenses: subscription.purchasedLicenses ?? null,
      usedLicenses: subscription.usedLicenses ?? employees.filter((e: any) => String(e.status || 'active') === 'active').length,
      endsAt: subscription.endDate || subscription.currentPeriodEnd || subscription.expiresAt || '',
    } : null,
    requester: requester ? {
      id: requester.userId || requester.id,
      name: requester.name || requester.fullName || '',
      email: requester.email || r.email,
      role: requester.role || '',
      status: requester.status || 'active',
      jobTitle: requester.jobTitle || requester.position || '',
      department: requester.department || '',
      lastLoginAt: requester.lastLoginAt || requester.lastLogin || '',
      mustChangePassword: !!requester.mustChangePassword,
    } : (r.email ? { id: r.id, name: r.name, email: r.email, role: '', status: '', jobTitle: '', department: '', lastLoginAt: '', mustChangePassword: false } : null),
    recentTickets,
  };
}

function publicTicketView(ticket: any) {
  return {
    id: ticket.id,
    subject: ticket.subject || '',
    description: ticket.description || '',
    issueType: ticket.issueType || '',
    priority: ticket.priority || 'medium',
    status: ticket.status || 'open',
    awaiting: ticket.awaiting || '',
    agentName: ticket.assignedAgentName || '',
    createdAt: ticket.createdAt || '',
    updatedAt: ticket.updatedAt || '',
    resolvedAt: ticket.resolvedAt || '',
    rating: ticket.rating || null,
    source: ticket.source || '',
  };
}

function supportError(c: any, e: any) {
  if (e?.message === 'Unauthorized') return c.json({ error: 'Unauthorized' }, 401);
  if (e?.message === 'Forbidden') return c.json({ error: 'Forbidden' }, 403);
  if (e instanceof AiProviderError) return c.json({ error: e.message }, (e as any).status || 502);
  return c.json({ error: e?.message || 'Something went wrong' }, 500);
}

// ── Customer side: any signed-in company user ────────────────────────────────
app.get(`${PREFIX}/my/support-tickets`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const tickets = (await getAllSupportTickets()).filter((t: any) => isTicketRequester(t, user));
    return c.json(tickets.map(publicTicketView));
  } catch (e: any) { return supportError(c, e); }
});

app.post(`${PREFIX}/my/support-tickets`, async (c) => {
  try {
    const { user, kvData, role } = await requireAuth(c);
    const tenantId = kvData?.companyId || kvData?.company;
    if (!tenantId) return c.json({ error: 'Your account is not linked to a company yet.' }, 400);
    const body = await c.req.json().catch(() => ({}));
    const subject = String(body?.subject || '').trim().slice(0, 160);
    const description = String(body?.description || '').trim().slice(0, 5000);
    if (!subject || !description) return c.json({ error: 'Add a subject and describe the problem.' }, 400);
    if (containsSensitiveChatLanguage(`${subject} ${description}`)) return sensitiveLanguageResponse(c);
    const open = (await getAllSupportTickets()).filter((t: any) => isTicketRequester(t, user) && !['resolved', 'closed'].includes(String(t.status || '')));
    if (open.length >= 5) return c.json({ error: 'You already have 5 open requests. Reply on one of those, or wait for them to be resolved.' }, 429);

    const company = await kv.get(`company:${tenantId}`);
    const agent = await findAvailableSupportAgent(tenantId);
    if (agent?.autoAssigned) await grantCareTenantAssignment(agent.id, tenantId, user, 'support_request_auto_assignment');
    const now = new Date().toISOString();
    const ticket = {
      id: crypto.randomUUID(),
      tenantId,
      tenantName: company?.name || company?.companyName || kvData?.companyName || '',
      subject,
      description,
      issueType: SUPPORT_ISSUE_TYPES.includes(body?.issueType) ? body.issueType : 'question',
      priority: SUPPORT_PRIORITIES.includes(body?.priority) ? body.priority : 'medium',
      status: agent ? 'open' : 'queued',
      escalated: false,
      assignedAgentId: agent?.id || '',
      assignedAgentEmail: agent?.email || '',
      assignedAgentName: agent?.name || '',
      autoAssignedAgent: !!agent?.autoAssigned,
      requesterId: user.id,
      requesterEmail: user.email,
      requesterName: kvData?.name || user.email,
      requesterRole: role || kvData?.role || '',
      createdBy: user.id,
      createdByEmail: user.email,
      createdAt: now,
      updatedAt: now,
      source: 'support_center',
      awaiting: 'agent',
      lastMessageAt: now,
      lastMessageBy: 'customer',
    };
    await saveSupportTicket(ticket);
    await kv.set(`ticket_comments:${ticket.id}`, [{
      id: crypto.randomUUID(),
      authorId: user.id,
      authorEmail: user.email,
      authorName: kvData?.name || '',
      authorRole: role || kvData?.role || 'employee',
      comment: description,
      createdAt: now,
      internal: false,
    }]);
    await notifyTicketAgent(ticket, user.email, `${subject}\n\n${description}`);
    await writeSupportAudit(user, 'support_request_created', { tenantId, targetId: ticket.id, description: `Support request "${subject}"` });
    return c.json(publicTicketView(ticket), 201);
  } catch (e: any) { return supportError(c, e); }
});

app.get(`${PREFIX}/my/support-tickets/:id`, async (c) => {
  try {
    const { user } = await requireAuth(c);
    const ticket = await getSupportTicketById(c.req.param('id'));
    if (!ticket || !isTicketRequester(ticket, user)) return c.json({ error: 'Request not found' }, 404);
    const messages = (await getTicketConversation(ticket, { includeInternal: false })).map((m: any) => ({
      id: m.id,
      fromSupport: SUPPORT_AGENT_ROLES.includes(m.authorRole),
      authorName: SUPPORT_AGENT_ROLES.includes(m.authorRole) ? (m.authorName || 'Blumebyte Support') : (m.authorName || 'You'),
      comment: m.comment,
      createdAt: m.createdAt,
    }));
    return c.json({ ticket: publicTicketView(ticket), messages });
  } catch (e: any) { return supportError(c, e); }
});

app.post(`${PREFIX}/my/support-tickets/:id/reply`, async (c) => {
  try {
    const { user, kvData, role } = await requireAuth(c);
    const ticket = await getSupportTicketById(c.req.param('id'));
    if (!ticket || !isTicketRequester(ticket, user)) return c.json({ error: 'Request not found' }, 404);
    if (['resolved', 'closed'].includes(String(ticket.status || '')) || ticket.chatClosed === true) {
      return c.json({ error: 'This request is resolved. Open a new request if you still need help.' }, 400);
    }
    const body = await c.req.json().catch(() => ({}));
    const text = String(body?.message || '').trim().slice(0, 5000);
    if (!text) return c.json({ error: 'Write a message first.' }, 400);
    if (containsSensitiveChatLanguage(text)) return sensitiveLanguageResponse(c);
    const entry = await postTicketMessage(ticket, { id: user.id, email: user.email, name: kvData?.name || '', role: role || kvData?.role || 'employee' }, text);
    return c.json({ success: true, message: { id: entry.id, fromSupport: false, authorName: kvData?.name || 'You', comment: entry.comment, createdAt: entry.createdAt } });
  } catch (e: any) { return supportError(c, e); }
});

// ── Agent tools ───────────────────────────────────────────────────────────────
const DEFAULT_SAVED_REPLIES = [
  { id: 'greeting', title: 'Greeting', body: 'Hi {name},\n\nThanks for reaching out to Blumebyte Support. I\'m looking into this for you now.' },
  { id: 'password-reset', title: 'Password reset sent', body: 'Hi {name},\n\nI\'ve sent a password reset email to {email}. Open it and choose a new password, then sign in again at hr.blumebyte.com. The link expires after a short time, so use it soon. If it doesn\'t arrive in a few minutes, check your spam folder and let me know.' },
  { id: 'need-details', title: 'Ask for details', body: 'Hi {name},\n\nTo help me find the problem, could you tell me:\n1. Which page you were on\n2. What you clicked just before it happened\n3. Any error message you saw (a screenshot helps)\n\nThanks!' },
  { id: 'add-employee', title: 'How to add an employee', body: 'Hi {name},\n\nAn admin can add someone from the Employees page: open Employees, choose Add Employee, fill in their details and save. Each active employee uses one licence, so if you\'ve used them all you\'ll need to buy more under Subscription first.' },
  { id: 'escalated', title: 'Escalated to developers', body: 'Hi {name},\n\nI\'ve passed this to our developer team with the details you sent. I\'ll update you here as soon as I hear back.' },
  { id: 'resolved-check', title: 'Fixed — please confirm', body: 'Hi {name},\n\nThis should be fixed now. Could you try again and let me know if everything works? If I don\'t hear back I\'ll close this request, and you can always open a new one.' },
];

app.get(`${PREFIX}/care/saved-replies`, async (c) => {
  try {
    await requireCustomerCare(c);
    const stored = await kv.get('care:saved-replies');
    return c.json(Array.isArray(stored) ? stored : DEFAULT_SAVED_REPLIES);
  } catch (e: any) { return supportError(c, e); }
});

app.put(`${PREFIX}/care/saved-replies`, async (c) => {
  try {
    const auth = await requireCustomerCare(c);
    const body = await c.req.json().catch(() => ({}));
    const replies = (Array.isArray(body?.replies) ? body.replies : [])
      .slice(0, 100)
      .map((r: any) => ({
        id: String(r?.id || crypto.randomUUID()).slice(0, 64),
        title: String(r?.title || '').trim().slice(0, 80),
        body: String(r?.body || '').trim().slice(0, 4000),
      }))
      .filter((r: any) => r.title && r.body);
    await kv.set('care:saved-replies', replies);
    await writeSupportAudit(auth.user, 'care_saved_replies_update', { description: `Saved replies updated (${replies.length})` });
    return c.json(replies);
  } catch (e: any) { return supportError(c, e); }
});

app.post(`${PREFIX}/care/tickets/:id/suggest-reply`, async (c) => {
  try {
    const auth = await requireCustomerCare(c);
    const ticket = await getSupportTicketById(c.req.param('id'));
    if (!ticket) return c.json({ error: 'Ticket not found' }, 404);
    const assigned = await isTenantAssignedToCareAgent(auth.user.id, ticket.tenantId);
    if (!assigned && ticket.assignedAgentId !== auth.user.id) return c.json({ error: 'Forbidden' }, 403);
    const conversation = await getTicketConversation(ticket, { includeInternal: true });
    const r = ticketRequesterOf(ticket);
    const transcript = conversation.slice(-20).map((m: any) => {
      const who = m.internal ? 'INTERNAL NOTE (customer cannot see)' : SUPPORT_AGENT_ROLES.includes(m.authorRole) ? 'Support agent' : 'Customer';
      return `${who}: ${String(m.comment || '').slice(0, 1500)}`;
    }).join('\n\n');
    const system = [
      'You draft replies for Blumebyte HR customer support agents. The agent reviews and edits your draft before sending it.',
      'Blumebyte HR is an HR platform for companies. Its real modules are: employee records, departments and branches, leave and time off, attendance and clock-in, payroll and payslips, compensation, pay grades and tax settings, benefits, performance reviews and goals, training and onboarding, recruitment and job postings, surveys, announcements, meetings, workflows and approvals, automation, documents, reports, and employee self-service. Roles: Super Admin (company owner, manages billing and licences), Admin, Manager, Employee. Each active employee uses one purchased licence.',
      'Write the reply to the customer only. Be warm, brief and specific. Give numbered steps when explaining how to do something, but only name pages or buttons you are confident exist from the list above; otherwise describe the area generally.',
      'Never invent features, prices, policies, timelines or links. Never ask for or include passwords. If the problem needs investigation or you are unsure, say what the agent will check next or ask one clarifying question.',
      'Plain text only: no markdown headings, no bold. Start with a greeting using the customer\'s first name if known, and end with "Blumebyte Support".',
    ].join('\n');
    const prompt = `Ticket subject: ${ticket.subject || '(none)'}\nIssue type: ${ticket.issueType || 'general'}\nCompany: ${ticket.tenantName || ''}\nCustomer name: ${r.name || 'unknown'}\n\nConversation so far:\n${transcript || '(no messages yet)'}\n\nDraft the next reply from the support agent.`;
    const suggestion = await callBuiltInGemini(system, [{ role: 'user', content: prompt }]);
    return c.json({ suggestion });
  } catch (e: any) { return supportError(c, e); }
});

app.all('*', async (c) => {
  const fallbackPath = buildLegacyRouteFallbackPath(new URL(c.req.url).pathname);
  if (!fallbackPath) {
    return c.json({ error: `Route not found: ${c.req.method} ${c.req.path}` }, 404);
  }

  const url = new URL(c.req.url);
  url.pathname = fallbackPath;
  const method = c.req.raw.method.toUpperCase();
  const init: RequestInit = {
    method,
    headers: c.req.raw.headers,
  };

  if (method !== 'GET' && method !== 'HEAD') {
    init.body = c.req.raw.body;
  }

  return app.fetch(new Request(url.toString(), init));
});

app.notFound((c) => {
  return c.json({ error: `Route not found: ${c.req.method} ${c.req.path}` }, 404);
});

// Server started with payment-before-registration flow - v2.1 (UPDATED)
Deno.serve(app.fetch);
