// Currency conversion utilities for Paystack payments
// Supports GHS (Ghana Cedis), NGN (Nigerian Naira), and USD

import * as kv from './kv_store.ts';

interface ExchangeRateCache {
  rates: Record<string, number>;
  timestamp: number;
}

let cachedRates: ExchangeRateCache | null = null;
const CACHE_DURATION = 3600000; // 1 hour
const LAST_GOOD_RATES_KEY = 'fx-rates:usd';
// Used only if the rate service has never answered (no saved rates at all).
const EMERGENCY_RATES: Record<string, number> = { USD: 1, GHS: 11.9, NGN: 1370 }; // approx. Dec 2026

async function fetchRates(): Promise<Record<string, number>> {
  const sources = ['https://open.er-api.com/v6/latest/USD', 'https://api.exchangerate-api.com/v4/latest/USD'];
  let lastError: unknown;
  for (const url of sources) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const rates = data?.rates;
      if (!rates || typeof rates !== 'object' || !(Number(rates.GHS) > 0)) throw new Error('Invalid exchange rate data');
      return rates;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * USD exchange rates. Order: in-memory (1 hour) → live service → last rates
 * saved in the database → emergency defaults. Saving the last good rates means
 * a quote at checkout and the check after payment use the same rate even if
 * the rate service is briefly down.
 */
async function getAllRates(): Promise<Record<string, number>> {
  if (cachedRates && Date.now() - cachedRates.timestamp < CACHE_DURATION) {
    return cachedRates.rates;
  }
  try {
    const rates = await fetchRates();
    cachedRates = { rates, timestamp: Date.now() };
    kv.set(LAST_GOOD_RATES_KEY, { rates, fetchedAt: new Date().toISOString() }).catch(() => {});
    return rates;
  } catch (error) {
    console.error('Error fetching exchange rates:', error);
    const saved = await kv.get(LAST_GOOD_RATES_KEY).catch(() => null);
    if (saved?.rates && Number(saved.rates.GHS) > 0) {
      // Retry the live service in 10 minutes rather than an hour.
      cachedRates = { rates: saved.rates, timestamp: Date.now() - CACHE_DURATION + 600000 };
      return saved.rates;
    }
    return EMERGENCY_RATES;
  }
}

/** Rates for showing local prices on the website (display only; charges use getPaystackCurrency). */
export async function getDisplayRates(codes: string[]): Promise<{ rates: Record<string, number>; fetchedAt: string }> {
  const all = await getAllRates();
  const rates: Record<string, number> = {};
  for (const code of codes) {
    const rate = Number(all[code]);
    if (rate > 0) rates[code] = rate;
  }
  return { rates, fetchedAt: new Date(cachedRates?.timestamp || Date.now()).toISOString() };
}

/**
 * Returns the Paystack currency to use.
 * Reads PAYSTACK_CURRENCY env var; defaults to 'GHS'.
 * Supported: 'GHS', 'NGN', 'USD'
 */
export function getPaystackCurrency(): string {
  const currency = Deno.env.get('PAYSTACK_CURRENCY') || 'GHS';
  const supported = ['GHS', 'NGN', 'USD'];
  if (!supported.includes(currency.toUpperCase())) {
    return 'GHS';
  }
  return currency.toUpperCase();
}

/**
 * Converts a USD amount to the configured Paystack currency,
 * returned in the currency's smallest unit (pesewas, kobo, cents).
 */
export async function usdToPaystackAmount(usdAmount: number): Promise<{ amountSmallestUnit: number; amountDisplay: number; currency: string }> {
  const currency = getPaystackCurrency();
  const rates = await getAllRates();

  let amountDisplay: number;

  if (currency === 'USD') {
    amountDisplay = usdAmount;
  } else {
    const rate = rates[currency];
    if (!rate) throw new Error(`Exchange rate not found for ${currency}`);
    amountDisplay = Math.round(usdAmount * rate * 100) / 100;
  }

  // All Paystack currencies use ×100 for smallest unit (pesewas, kobo, cents)
  const amountSmallestUnit = Math.round(amountDisplay * 100);

  return { amountSmallestUnit, amountDisplay, currency };
}

// ── Legacy exports kept for backward compatibility ──────────────────────────

export async function getUsdToGhsRate(): Promise<number> {
  const rates = await getAllRates();
  return rates.GHS ?? EMERGENCY_RATES.GHS;
}

export async function convertUsdToGhs(usdAmount: number): Promise<number> {
  const rate = await getUsdToGhsRate();
  return Math.round(usdAmount * rate * 100) / 100;
}

export function ghsToPesewas(ghsAmount: number): number {
  return Math.round(ghsAmount * 100);
}

export async function usdToPesewas(usdAmount: number): Promise<number> {
  const ghsAmount = await convertUsdToGhs(usdAmount);
  return ghsToPesewas(ghsAmount);
}
