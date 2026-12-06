import { publicAnonKey } from '../utils/supabase/info';
import { fetchFunctionsUrl } from './functions-base';

const OFFLINE_MESSAGE = 'We could not reach the Blumebyte server. Check your internet connection and try again. If the problem continues, the service may be under maintenance.';

async function safeFetch(path: string, init: RequestInit) {
  try {
    return await fetchFunctionsUrl(path, init);
  } catch (err: any) {
    const error: any = new Error(OFFLINE_MESSAGE);
    error.status = 0;
    error.offline = true;
    error.cause = err;
    throw error;
  }
}

// PERFORMANCE: Simple in-memory cache for GET requests
const requestCache = new Map<string, { data: any; timestamp: number }>();
// 20s: switching tabs and remounting panels reuses fresh-enough data; every
// save clears the cache, and the dashboards' 60s refresh always refetches.
const CACHE_TTL = 20000;
// Bumped by every save: GETs that started before a save are not reused or cached.
let cacheGeneration = 0;
// Identical GETs already on the way share one request.
const inFlight = new Map<string, Promise<any>>();

type ApiOptions = Omit<RequestInit, 'body'> & {
  token?: string | null;
  body?: any;
};

export function authHeaders(userToken?: string | null, json = true): Record<string, string> {
  const h: Record<string, string> = {
    apikey: publicAnonKey,
    Authorization: `Bearer ${userToken || publicAnonKey}`,
  };
  if (userToken) h['X-User-Token'] = userToken;
  if (json) h['Content-Type'] = 'application/json';
  return h;
}

export async function api(path: string, options: ApiOptions = {}) {
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    const result = await apiRequest(path, options);
    cacheGeneration++;
    inFlight.clear();
    requestCache.clear();
    return result;
  }
  const key = `${path}:${options.token || 'anon'}`;
  const cached = requestCache.get(key);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) return cached.data;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const gen = cacheGeneration;
  const request = apiRequest(path, options, gen).finally(() => { if (inFlight.get(key) === request) inFlight.delete(key); });
  inFlight.set(key, request);
  return request;
}

async function apiRequest(path: string, options: ApiOptions = {}, gen = cacheGeneration) {
  const { token, ...fetchOpts } = options;
  const method = (fetchOpts.method || 'GET').toUpperCase();
  const needsJson = method !== 'GET' && fetchOpts.body;
  
  // PERFORMANCE: Check cache for GET requests
  if (method === 'GET') {
    const cacheKey = `${path}:${token || 'anon'}`;
    const cached = requestCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      return cached.data;
    }
  }
  
  // CRITICAL FIX: Stringify body if it's an object
  let bodyToSend = fetchOpts.body;
  if (bodyToSend && typeof bodyToSend === 'object' && !(bodyToSend instanceof FormData)) {
    bodyToSend = JSON.stringify(bodyToSend);
  }
  
  const res = await safeFetch(path, {
    ...fetchOpts,
    body: bodyToSend,
    headers: {
      ...authHeaders(token, !!needsJson),
      ...(fetchOpts.headers || {}),
    },
  });
  
  // Handle non-JSON responses
  const text = await res.text();
  let data;
  
  try {
    data = JSON.parse(text);
  } catch (parseError) {
    console.error(`API response for ${method} ${path}: ${res.status}`, text.substring(0, 500));
     
    // If server returned HTML or non-JSON, provide a cleaner error
    if (text.trim().startsWith('<')) {
      const error: any = new Error(`Server error (${res.status}). Please check the server logs or try again later.`);
      error.status = res.status;
      error.responseText = text;
      throw error;
    }
     
    const error: any = new Error(`Invalid server response for ${path} (${res.status}). Response: ${text.substring(0, 100)}`);
    error.status = res.status;
    error.responseText = text;
    throw error;
  }
  
  if (!res.ok) {
    // Create a custom error object with additional context
    const error: any = new Error(data.error || `Request failed (${res.status})`);
    error.status = res.status;
    error.accountInactive = data.accountInactive;
    error.subscriptionInactive = data.subscriptionInactive;
    error.noSuperAdmin = data.noSuperAdmin;
    error.needsSubscription = data.needsSubscription;
    error.needsLicenses = data.needsLicenses;
    throw error;
  }
  
  // PERFORMANCE: Cache successful GET responses
  if (method === 'GET' && gen === cacheGeneration) {
    const cacheKey = `${path}:${token || 'anon'}`;
    requestCache.set(cacheKey, { data, timestamp: Date.now() });
    
    // Clean up old cache entries (keep last 100)
    if (requestCache.size > 100) {
      const entries = Array.from(requestCache.entries());
      entries.sort((a, b) => b[1].timestamp - a[1].timestamp);
      requestCache.clear();
      entries.slice(0, 100).forEach(([key, value]) => requestCache.set(key, value));
    }
  }
  
  return data;
}

// Invalidate a specific cache entry (e.g., after a realtime event so the next
// fetch always hits the server rather than a stale cached response).
export function invalidateCache(path: string, token?: string | null) {
  const cacheKey = `${path}:${token || 'anon'}`;
  requestCache.delete(cacheKey);
}

// Clear the entire GET cache (e.g., when the SuperAdmin switches companies so
// every subsequent fetch goes straight to the server with no stale data).
export function clearAllCache() {
  requestCache.clear();
}

// File upload helper function
export async function apiUpload(path: string, formData: FormData, token?: string | null) {
  requestCache.clear();
  const res = await safeFetch(path, {
    method: 'POST',
    headers: {
      apikey: publicAnonKey,
      Authorization: `Bearer ${token || publicAnonKey}`,
      ...(token ? { 'X-User-Token': token } : {}),
    },
    body: formData,
  });
  
  const text = await res.text();
  let data;
  
  try {
    data = JSON.parse(text);
  } catch (parseError) {
    console.error(`Upload API response for ${path}: ${res.status}`, text);
    const error: any = new Error(`Server returned an invalid response for ${path} (${res.status}). Please try again later.`);
    error.status = res.status;
    error.responseText = text;
    throw error;
  }
  
  if (!res.ok) {
    const error: any = new Error(data.error || `Upload failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  
  return data;
}

// apiClient object for components that need direct Response access
export const apiClient = {
  async get(path: string, token?: string | null): Promise<Response> {
      return fetchFunctionsUrl(path, {
      method: 'GET',
      headers: authHeaders(token, false),
    });
  },
  
  async post(path: string, body: any, token?: string | null): Promise<Response> {
      return fetchFunctionsUrl(path, {
      method: 'POST',
      headers: authHeaders(token, true),
      body: JSON.stringify(body),
    });
  },
  
  async put(path: string, body: any, token?: string | null): Promise<Response> {
      return fetchFunctionsUrl(path, {
      method: 'PUT',
      headers: authHeaders(token, true),
      body: JSON.stringify(body),
    });
  },
  
  async delete(path: string, token?: string | null): Promise<Response> {
      return fetchFunctionsUrl(path, {
      method: 'DELETE',
      headers: authHeaders(token, false),
    });
  },

  async patch(path: string, body: any, token?: string | null): Promise<Response> {
      return fetchFunctionsUrl(path, {
      method: 'PATCH',
      headers: authHeaders(token, true),
      body: JSON.stringify(body),
    });
  },
};
