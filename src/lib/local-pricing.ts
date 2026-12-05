import { useEffect, useState } from 'react';
import { api } from './api-client';

/**
 * Shows Blumebyte's USD prices in the visitor's own currency.
 *
 * The currency is guessed from the device's time zone (which matches the
 * country far better than the browser language), then the language region,
 * and can be changed by the visitor. Rates come from our backend (the same
 * rates Paystack charges are calculated with), with a public rate service as
 * a fallback. Prices shown are estimates; the charge itself is in the
 * Paystack currency at checkout.
 */

export const PRICE_USD = { monthly: 3.55, yearly: 30.6, yearlyPerMonth: 2.55 };

export const DISPLAY_CURRENCIES: { code: string; name: string }[] = [
  { code: 'USD', name: 'US dollar' },
  { code: 'GHS', name: 'Ghanaian cedi' },
  { code: 'NGN', name: 'Nigerian naira' },
  { code: 'KES', name: 'Kenyan shilling' },
  { code: 'ZAR', name: 'South African rand' },
  { code: 'UGX', name: 'Ugandan shilling' },
  { code: 'TZS', name: 'Tanzanian shilling' },
  { code: 'RWF', name: 'Rwandan franc' },
  { code: 'XOF', name: 'West African CFA franc' },
  { code: 'XAF', name: 'Central African CFA franc' },
  { code: 'EGP', name: 'Egyptian pound' },
  { code: 'MAD', name: 'Moroccan dirham' },
  { code: 'ETB', name: 'Ethiopian birr' },
  { code: 'ZMW', name: 'Zambian kwacha' },
  { code: 'BWP', name: 'Botswana pula' },
  { code: 'EUR', name: 'Euro' },
  { code: 'GBP', name: 'British pound' },
  { code: 'CAD', name: 'Canadian dollar' },
  { code: 'AUD', name: 'Australian dollar' },
  { code: 'INR', name: 'Indian rupee' },
  { code: 'AED', name: 'UAE dirham' },
  { code: 'SAR', name: 'Saudi riyal' },
];
const SUPPORTED = new Set(DISPLAY_CURRENCIES.map(c => c.code));

const ZONE_CURRENCY: Record<string, string> = {
  'Africa/Accra': 'GHS', 'Africa/Lagos': 'NGN', 'Africa/Nairobi': 'KES', 'Africa/Johannesburg': 'ZAR',
  'Africa/Kampala': 'UGX', 'Africa/Dar_es_Salaam': 'TZS', 'Africa/Kigali': 'RWF', 'Africa/Cairo': 'EGP',
  'Africa/Casablanca': 'MAD', 'Africa/Addis_Ababa': 'ETB', 'Africa/Lusaka': 'ZMW', 'Africa/Gaborone': 'BWP',
  'Africa/Abidjan': 'XOF', 'Africa/Dakar': 'XOF', 'Africa/Bamako': 'XOF', 'Africa/Ouagadougou': 'XOF',
  'Africa/Lome': 'XOF', 'Africa/Porto-Novo': 'XOF', 'Africa/Niamey': 'XOF', 'Africa/Bissau': 'XOF',
  'Africa/Douala': 'XAF', 'Africa/Libreville': 'XAF', 'Africa/Brazzaville': 'XAF', 'Africa/Malabo': 'XAF',
  'Africa/Ndjamena': 'XAF', 'Africa/Bangui': 'XAF',
  'Europe/London': 'GBP', 'Europe/Dublin': 'EUR', 'Asia/Kolkata': 'INR', 'Asia/Calcutta': 'INR',
  'Asia/Dubai': 'AED', 'Asia/Riyadh': 'SAR', 'Australia/Sydney': 'AUD', 'Australia/Melbourne': 'AUD',
  'Australia/Brisbane': 'AUD', 'Australia/Perth': 'AUD', 'Australia/Adelaide': 'AUD',
  'America/Toronto': 'CAD', 'America/Vancouver': 'CAD', 'America/Edmonton': 'CAD', 'America/Winnipeg': 'CAD',
  'America/Halifax': 'CAD',
};
const EURO_ZONES = ['Paris', 'Berlin', 'Madrid', 'Rome', 'Amsterdam', 'Brussels', 'Vienna', 'Lisbon', 'Helsinki', 'Athens', 'Luxembourg', 'Bratislava', 'Ljubljana', 'Tallinn', 'Riga', 'Vilnius', 'Malta', 'Zagreb'];
const REGION_CURRENCY: Record<string, string> = {
  GH: 'GHS', NG: 'NGN', KE: 'KES', ZA: 'ZAR', UG: 'UGX', TZ: 'TZS', RW: 'RWF', EG: 'EGP', MA: 'MAD', ET: 'ETB',
  ZM: 'ZMW', BW: 'BWP', CI: 'XOF', SN: 'XOF', ML: 'XOF', BF: 'XOF', TG: 'XOF', BJ: 'XOF', NE: 'XOF',
  CM: 'XAF', GA: 'XAF', CG: 'XAF', GB: 'GBP', IE: 'EUR', FR: 'EUR', DE: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR',
  BE: 'EUR', AT: 'EUR', PT: 'EUR', FI: 'EUR', GR: 'EUR', CA: 'CAD', AU: 'AUD', IN: 'INR', AE: 'AED', SA: 'SAR',
};

const STORAGE_KEY = 'bbPriceCurrency';
const RATES_KEY = 'bbFxRates1';
const RATES_MAX_AGE = 6 * 60 * 60 * 1000;

export function detectCurrency(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && SUPPORTED.has(saved)) return saved;
  } catch {}
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (ZONE_CURRENCY[zone]) return ZONE_CURRENCY[zone];
    if (zone.startsWith('Europe/') && EURO_ZONES.some(city => zone.endsWith(city))) return 'EUR';
    if (zone.startsWith('America/') || zone.startsWith('US/')) return 'USD';
  } catch {}
  for (const lang of navigator.languages || [navigator.language]) {
    const region = (lang.split('-')[1] || '').toUpperCase();
    if (REGION_CURRENCY[region]) return REGION_CURRENCY[region];
  }
  return 'USD';
}

export interface PricingRates {
  rates: Record<string, number>;
  chargeCurrency: string;
  updatedAt: string;
}

async function loadRates(): Promise<PricingRates> {
  try {
    const cached = JSON.parse(localStorage.getItem(RATES_KEY) || 'null');
    if (cached?.rates && Date.now() - Date.parse(cached.savedAt) < RATES_MAX_AGE) return cached;
  } catch {}
  let result: PricingRates | null = null;
  try {
    const data: any = await api('/public/pricing');
    if (data?.rates?.USD) result = { rates: data.rates, chargeCurrency: data.chargeCurrency || 'GHS', updatedAt: data.ratesUpdatedAt };
  } catch {}
  if (!result) {
    const res = await fetch('https://open.er-api.com/v6/latest/USD');
    const data = await res.json();
    if (!data?.rates) throw new Error('No exchange rates');
    result = { rates: data.rates, chargeCurrency: 'GHS', updatedAt: new Date((data.time_last_update_unix || Date.now() / 1000) * 1000).toISOString() };
  }
  try {
    localStorage.setItem(RATES_KEY, JSON.stringify({ ...result, savedAt: new Date().toISOString() }));
  } catch {}
  return result;
}

export function formatMoney(amount: number, currency: string) {
  const digits = amount >= 1000 ? 0 : 2;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(digits)}`;
  }
}

/** The visitor's currency, the rates, and a converter from USD. */
export function useLocalPricing() {
  const [currency, setCurrencyState] = useState<string>(() => (typeof window === 'undefined' ? 'USD' : detectCurrency()));
  const [data, setData] = useState<PricingRates | null>(null);

  useEffect(() => {
    let alive = true;
    loadRates().then(r => alive && setData(r)).catch(() => {});
    return () => { alive = false; };
  }, []);

  const setCurrency = (code: string) => {
    setCurrencyState(code);
    try { localStorage.setItem(STORAGE_KEY, code); } catch {}
  };

  const rate = currency === 'USD' ? 1 : data?.rates?.[currency];
  const convert = (usd: number) => (rate ? usd * rate : null);
  const format = (usd: number) => {
    const local = convert(usd);
    return local == null ? formatMoney(usd, 'USD') : formatMoney(local, currency);
  };
  const chargeCurrency = data?.chargeCurrency || 'GHS';
  const chargeRate = data?.rates?.[chargeCurrency];

  return {
    currency,
    setCurrency,
    ready: currency === 'USD' || !!rate,
    isLocal: currency !== 'USD' && !!rate,
    format,
    formatUsd: (usd: number) => formatMoney(usd, 'USD'),
    chargeCurrency,
    formatCharge: (usd: number) => (chargeRate ? formatMoney(usd * chargeRate, chargeCurrency) : null),
    updatedAt: data?.updatedAt || null,
  };
}
