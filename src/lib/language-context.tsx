import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';

export interface Language {
  code: string;
  name: string;
  nativeName: string;
  region: string;
}

export const LANGUAGES: Language[] = [
  // Default
  { code: 'en', name: 'English', nativeName: 'English', region: 'Global' },

  // European
  { code: 'fr', name: 'French', nativeName: 'Français', region: 'European' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', region: 'European' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', region: 'European' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', region: 'European' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', region: 'European' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', region: 'European' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', region: 'European' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', region: 'European' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська', region: 'European' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska', region: 'European' },
  { code: 'da', name: 'Danish', nativeName: 'Dansk', region: 'European' },
  { code: 'no', name: 'Norwegian', nativeName: 'Norsk', region: 'European' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi', region: 'European' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština', region: 'European' },
  { code: 'sk', name: 'Slovak', nativeName: 'Slovenčina', region: 'European' },
  { code: 'ro', name: 'Romanian', nativeName: 'Română', region: 'European' },
  { code: 'hu', name: 'Hungarian', nativeName: 'Magyar', region: 'European' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά', region: 'European' },
  { code: 'bg', name: 'Bulgarian', nativeName: 'Български', region: 'European' },
  { code: 'hr', name: 'Croatian', nativeName: 'Hrvatski', region: 'European' },
  { code: 'sr', name: 'Serbian', nativeName: 'Српски', region: 'European' },

  // Middle East & South Asia
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', region: 'Middle East' },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית', region: 'Middle East' },
  { code: 'fa', name: 'Persian', nativeName: 'فارسی', region: 'Middle East' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', region: 'South Asia' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', region: 'South Asia' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', region: 'South Asia' },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', region: 'South Asia' },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', region: 'South Asia' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', region: 'South Asia' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', region: 'South Asia' },

  // East & Southeast Asia
  { code: 'zh-CN', name: 'Chinese (Simplified)', nativeName: '中文 (简体)', region: 'East Asia' },
  { code: 'zh-TW', name: 'Chinese (Traditional)', nativeName: '中文 (繁體)', region: 'East Asia' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', region: 'East Asia' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', region: 'East Asia' },
  { code: 'th', name: 'Thai', nativeName: 'ภาษาไทย', region: 'Southeast Asia' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', region: 'Southeast Asia' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', region: 'Southeast Asia' },
  { code: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu', region: 'Southeast Asia' },
  { code: 'tl', name: 'Filipino', nativeName: 'Filipino', region: 'Southeast Asia' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', region: 'Central Asia' },

  // African Languages
  { code: 'af', name: 'Afrikaans', nativeName: 'Afrikaans', region: 'African' },
  { code: 'am', name: 'Amharic', nativeName: 'አማርኛ', region: 'African' },
  { code: 'ha', name: 'Hausa', nativeName: 'Hausa', region: 'African' },
  { code: 'ig', name: 'Igbo', nativeName: 'Igbo', region: 'African' },
  { code: 'lg', name: 'Luganda', nativeName: 'Luganda', region: 'African' },
  { code: 'mg', name: 'Malagasy', nativeName: 'Malagasy', region: 'African' },
  { code: 'ny', name: 'Chichewa', nativeName: 'Chichewa', region: 'African' },
  { code: 'rw', name: 'Kinyarwanda', nativeName: 'Kinyarwanda', region: 'African' },
  { code: 'sn', name: 'Shona', nativeName: 'chiShona', region: 'African' },
  { code: 'so', name: 'Somali', nativeName: 'Soomaali', region: 'African' },
  { code: 'st', name: 'Sesotho', nativeName: 'Sesotho', region: 'African' },
  { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', region: 'African' },
  { code: 'tn', name: 'Setswana', nativeName: 'Setswana', region: 'African' },
  { code: 'xh', name: 'Xhosa', nativeName: 'isiXhosa', region: 'African' },
  { code: 'yo', name: 'Yoruba', nativeName: 'Yorùbá', region: 'African' },
  { code: 'zu', name: 'Zulu', nativeName: 'isiZulu', region: 'African' },
];

const STORAGE_KEY = 'blumebyte_language';
const CACHE_PREFIX = 'bbTx1:';
const CACHE_MAX_ENTRIES = 4000;
const RTL_LANGS = new Set(['ar', 'he', 'fa', 'ur']);

/** Tags whose text content must not be translated. */
const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'IFRAME', 'OBJECT', 'CODE', 'PRE', 'SVG',
]);

/** Inline tags that sit inside a sentence; their text is translated together with the sentence. */
const INLINE_TAGS = new Set([
  'A', 'ABBR', 'B', 'BDI', 'CITE', 'DFN', 'EM', 'I', 'KBD', 'MARK', 'Q', 'S', 'SMALL', 'SPAN',
  'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR',
]);

/** Attributes people read (placeholders, tooltips, screen-reader labels, image text). */
const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const;

/** Product names that must never be translated. */
const BRAND_RE = /\b(BlumeByte HR|Blumebyte HR|BlumeByte|Blumebyte|Paystack|Supabase|Google|WhatsApp|ChatGPT|Claude)\b/g;

/** Requests to the translation endpoint: batched, a few at a time. */
const MAX_BATCH_ITEMS = 60;
const MAX_BATCH_CHARS = 4500;
const MAX_PARALLEL_REQUESTS = 4;
const FETCH_DEBOUNCE_MS = 120;

// ---------- module-level translation state ----------

let currentLang = 'en';
let mutationObserver: MutationObserver | null = null;
let fetchTimer: ReturnType<typeof setTimeout> | null = null;
let isProviderMounted = false;
/** Called with true/false while network translation is in flight (drives the progress hint). */
let busyListener: ((busy: boolean) => void) | null = null;

/** Original English text of each text node we have translated, and what we wrote. */
const originalNodes = new Map<Text, string>();
const translatedNodes = new Map<Text, string>();
/** Same for attributes: element -> attr -> { original, translated }. */
const originalAttrs = new Map<Element, Map<string, { original: string; translated?: string }>>();

/** Units waiting for a network translation, keyed by source string. */
const pending = new Map<string, Unit>();

interface Unit {
  /** Source sent to the translator (HTML-escaped; sentence groups wrapped in numbered spans). */
  source: string;
  apply: (translatedHtml: string) => boolean;
  visible: boolean;
  /** For sentence groups: translate the pieces one by one if the translator mangles the markup. */
  fallback?: () => Unit[];
}

// ---------- persistent cache ----------

const memoryCache = new Map<string, Map<string, string>>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function cacheFor(lang: string): Map<string, string> {
  let cache = memoryCache.get(lang);
  if (cache) return cache;
  cache = new Map();
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + lang);
    if (raw) for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, string>)) cache.set(k, v);
  } catch {
    /* corrupt or blocked storage: start empty */
  }
  memoryCache.set(lang, cache);
  return cache;
}

function scheduleCacheSave(lang: string) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const cache = memoryCache.get(lang);
    if (!cache) return;
    while (cache.size > CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
    try {
      localStorage.setItem(CACHE_PREFIX + lang, JSON.stringify(Object.fromEntries(cache)));
    } catch {
      // Storage full: drop other languages' caches and keep this one in memory only.
      Object.keys(localStorage).filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_PREFIX + lang).forEach(k => localStorage.removeItem(k));
    }
  }, 1000);
}

// ---------- helpers ----------

const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const protectBrands = (html: string) => html.replace(BRAND_RE, '<span translate="no">$1</span>');
const hasLetters = (t: string) => /\p{L}/u.test(t);
/** Text that should stay as-is: emails, links, codes, numbers, dates, prices. */
const isUntranslatable = (t: string) =>
  !hasLetters(t) || /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(t) || /^(https?:\/\/|www\.)\S+$/.test(t) || /^[A-Z0-9_-]{2,}$/.test(t);

function splitSpace(text: string) {
  const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
  return { lead: m[1], core: m[2], trail: m[3] };
}

function htmlToText(html: string): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return tpl.content.textContent ?? '';
}

function isSkipped(el: Element | null): boolean {
  if (!el) return true;
  if (SKIP_TAGS.has(el.tagName.toUpperCase())) return true;
  if (el.closest('[translate="no"], .notranslate, [contenteditable="true"]')) return true;
  return false;
}

/** English source for a node, noticing when React has replaced the text since we translated it. */
function getSourceText(node: Text): string {
  const current = node.textContent ?? '';
  const original = originalNodes.get(node);
  const written = translatedNodes.get(node);
  if (original === undefined || (written !== undefined && current !== written)) {
    originalNodes.set(node, current);
    translatedNodes.delete(node);
    return current;
  }
  return original;
}

function writeNode(node: Text, value: string) {
  if (!node.isConnected || node.textContent === value) return;
  node.textContent = value;
  translatedNodes.set(node, value);
}

function isInViewport(el: Element | null): boolean {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.bottom > -100 && r.top < window.innerHeight + 300 && r.width > 0;
}

/** The block a text node belongs to: nearest ancestor that is not an inline element. */
function blockOf(node: Text): Element | null {
  let el = node.parentElement;
  while (el && INLINE_TAGS.has(el.tagName.toUpperCase()) && el.parentElement && el.parentElement !== document.body) el = el.parentElement;
  return el;
}

/**
 * A block has mixed content when it has its own text next to inline elements
 * that also have text (a sentence with a link or bold words in it). Those are
 * translated as one sentence so the grammar comes out right.
 */
function hasMixedContent(block: Element): boolean {
  let ownText = false;
  let inlineText = false;
  for (const child of Array.from(block.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE && hasLetters(child.textContent || '')) ownText = true;
    else if (child.nodeType === Node.ELEMENT_NODE && INLINE_TAGS.has((child as Element).tagName.toUpperCase()) && hasLetters(child.textContent || '')) inlineText = true;
    if (ownText && inlineText) return true;
  }
  return false;
}

function collectTextNodes(root: Node): Text[] {
  const nodes: Text[] = [];
  if (root.nodeType === Node.TEXT_NODE) {
    if (!isSkipped((root as Text).parentElement) && hasLetters(root.textContent || '')) nodes.push(root as Text);
    return nodes;
  }
  if (root.nodeType !== Node.ELEMENT_NODE || isSkipped(root as Element)) return nodes;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (isSkipped(node.parentElement)) return NodeFilter.FILTER_REJECT;
      return hasLetters(node.textContent || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  let n: Node | null;
  while ((n = walker.nextNode())) nodes.push(n as Text);
  return nodes;
}

function singleUnit(node: Text): Unit | null {
  const { lead, core, trail } = splitSpace(getSourceText(node));
  if (!core || isUntranslatable(core)) return null;
  return {
    source: protectBrands(escapeHtml(core)),
    visible: isInViewport(node.parentElement),
    apply: html => {
      const value = htmlToText(html).trim();
      if (!value) return false;
      writeNode(node, lead + value + trail);
      return true;
    },
  };
}

/** Turn text nodes into translation units (single strings, or whole sentences with inline markup). */
function buildUnits(nodes: Text[]): Unit[] {
  const units: Unit[] = [];
  const grouped = new Map<Element, Text[]>();
  for (const node of nodes) {
    const block = blockOf(node);
    if (block && hasMixedContent(block)) {
      const list = grouped.get(block) ?? [];
      list.push(node);
      grouped.set(block, list);
    } else {
      const unit = singleUnit(node);
      if (unit) units.push(unit);
    }
  }
  grouped.forEach((list, block) => {
    // Keep document order and every text node of the block, so the sentence is complete.
    const all = collectTextNodes(block).filter(n => blockOf(n) === block);
    const parts = all.map(n => splitSpace(getSourceText(n)));
    const source = parts
      .map((p, i) => `${p.lead}<span id="s${i}">${protectBrands(escapeHtml(p.core))}</span>${p.trail}`)
      .join('');
    units.push({
      source,
      visible: isInViewport(block),
      fallback: () => all.map(singleUnit).filter((u): u is Unit => !!u),
      apply: html => {
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        const values = parts.map((_, i) => tpl.content.querySelector(`#s${i}`)?.textContent ?? null);
        if (values.some(v => v === null)) return false;
        all.forEach((node, i) => writeNode(node, parts[i].lead + (values[i] as string).trim() + parts[i].trail));
        return true;
      },
    });
  });
  return units;
}

function buildAttrUnits(root: ParentNode): Unit[] {
  const units: Unit[] = [];
  const selector = TRANSLATABLE_ATTRS.map(a => `[${a}]`).join(',');
  const elements = [
    ...(root instanceof Element && root.matches(selector) ? [root] : []),
    ...Array.from(root.querySelectorAll(selector)),
  ];
  for (const el of elements) {
    if (isSkipped(el)) continue;
    for (const attr of TRANSLATABLE_ATTRS) {
      const current = el.getAttribute(attr);
      if (!current) continue;
      let record = originalAttrs.get(el);
      if (!record) originalAttrs.set(el, (record = new Map()));
      let entry = record.get(attr);
      if (!entry || (entry.translated !== undefined && entry.translated !== current)) {
        entry = { original: current };
        record.set(attr, entry);
      }
      const source = entry.original.trim();
      if (!source || isUntranslatable(source)) continue;
      const e = entry;
      units.push({
        source: protectBrands(escapeHtml(source)),
        visible: false,
        apply: html => {
          const value = htmlToText(html).trim();
          if (!value) return false;
          if (el.getAttribute(attr) !== value) el.setAttribute(attr, value);
          e.translated = value;
          return true;
        },
      });
    }
  }
  return units;
}

/** Apply cached translations straight away; queue the rest for the network. */
function translateRoots(roots: Node[], lang: string) {
  const cache = cacheFor(lang);
  const units: Unit[] = [];
  for (const root of roots) {
    units.push(...buildUnits(collectTextNodes(root)));
    if (root.nodeType === Node.ELEMENT_NODE || root === document.body) units.push(...buildAttrUnits(root as ParentNode));
  }
  for (const unit of units) {
    const hit = cache.get(unit.source);
    if (hit === undefined || !unit.apply(hit)) {
      const existing = pending.get(unit.source);
      if (existing) {
        const prevApply = existing.apply;
        existing.apply = html => { const a = prevApply(html); const b = unit.apply(html); return a && b; };
        existing.visible ||= unit.visible;
      } else {
        pending.set(unit.source, unit);
      }
    }
  }
  // Our own writes create mutation records; drop them so they don't trigger another pass.
  mutationObserver?.takeRecords();
  if (pending.size) scheduleFetch(lang);
}

function scheduleFetch(lang: string) {
  if (fetchTimer) clearTimeout(fetchTimer);
  fetchTimer = setTimeout(() => { fetchPending(lang); }, FETCH_DEBOUNCE_MS);
}

async function requestBatch(sources: string[], lang: string): Promise<string[] | null> {
  const body = new URLSearchParams();
  sources.forEach(s => body.append('q', s));
  try {
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/t?client=gtx&sl=en&tl=${encodeURIComponent(lang)}&format=html`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    // One string -> plain string; several -> array of strings (or [text, lang] pairs).
    const list = Array.isArray(data) ? data : [data];
    return list.map((item: any) => (Array.isArray(item) ? String(item[0]) : String(item)));
  } catch (err) {
    console.warn(`[translation] batch of ${sources.length} failed for ${lang}:`, err);
    return null;
  }
}

async function fetchPending(lang: string) {
  if (lang !== currentLang || !pending.size) return;
  // Visible text first so what the reader is looking at changes first.
  const units = [...pending.values()].sort((a, b) => Number(b.visible) - Number(a.visible));
  pending.clear();
  const batches: Unit[][] = [];
  let batch: Unit[] = [];
  let chars = 0;
  for (const unit of units) {
    if (batch.length && (batch.length >= MAX_BATCH_ITEMS || chars + unit.source.length > MAX_BATCH_CHARS)) {
      batches.push(batch);
      batch = [];
      chars = 0;
    }
    batch.push(unit);
    chars += unit.source.length;
  }
  if (batch.length) batches.push(batch);

  busyListener?.(true);
  const cache = cacheFor(lang);
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const b = batches[next++];
      const result = await requestBatch(b.map(u => u.source), lang);
      if (lang !== currentLang) return;
      if (!result || result.length !== b.length) continue;
      stopObserver();
      const retry: Unit[] = [];
      b.forEach((unit, i) => {
        if (unit.apply(result[i])) cache.set(unit.source, result[i]);
        else if (unit.fallback) retry.push(...unit.fallback());
      });
      if (retry.length) {
        retry.forEach(u => { const hit = cache.get(u.source); if (hit === undefined || !u.apply(hit)) pending.set(u.source, u); });
        if (pending.size) scheduleFetch(lang);
      }
      if (isProviderMounted) startObserver();
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_REQUESTS, batches.length) }, worker));
  scheduleCacheSave(lang);
  if (lang === currentLang) busyListener?.(pending.size > 0);
}

/** Restore everything to English. */
function restoreOriginal() {
  originalNodes.forEach((original, node) => {
    if (node.isConnected && translatedNodes.has(node)) node.textContent = original;
  });
  originalNodes.clear();
  translatedNodes.clear();
  originalAttrs.forEach((attrs, el) => {
    attrs.forEach((entry, attr) => {
      if (el.isConnected && entry.translated !== undefined) el.setAttribute(attr, entry.original);
    });
  });
  originalAttrs.clear();
  pending.clear();
}

/** Forget nodes React has removed so the maps don't grow forever in a long session. */
function pruneDetached() {
  originalNodes.forEach((_, node) => { if (!node.isConnected) { originalNodes.delete(node); translatedNodes.delete(node); } });
  originalAttrs.forEach((_, el) => { if (!el.isConnected) originalAttrs.delete(el); });
}

function startObserver() {
  if (mutationObserver) return;
  mutationObserver = new MutationObserver(records => {
    if (currentLang === 'en') return;
    const roots = new Set<Node>();
    for (const r of records) {
      if (r.type === 'characterData') roots.add(r.target);
      else if (r.type === 'attributes') roots.add(r.target);
      else r.addedNodes.forEach(n => roots.add(n));
    }
    if (roots.size) translateRoots([...roots], currentLang);
    if (originalNodes.size > 5000) pruneDetached();
  });
  mutationObserver.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...TRANSLATABLE_ATTRS],
  });
}

function stopObserver() {
  if (mutationObserver) {
    // Handle anything React changed just before we disconnect.
    const records = mutationObserver.takeRecords();
    mutationObserver.disconnect();
    mutationObserver = null;
    if (records.length && currentLang !== 'en') {
      const roots = new Set<Node>();
      records.forEach(r => (r.type === 'childList' ? r.addedNodes.forEach(n => roots.add(n)) : roots.add(r.target)));
      translateRoots([...roots], currentLang);
    }
  }
}

function setDocumentLanguage(code: string) {
  const html = document.documentElement;
  html.lang = code;
  html.dir = RTL_LANGS.has(code.split('-')[0]) ? 'rtl' : 'ltr';
}

function applyLanguage(code: string) {
  if (fetchTimer) { clearTimeout(fetchTimer); fetchTimer = null; }
  if (mutationObserver) { mutationObserver.disconnect(); mutationObserver = null; }
  restoreOriginal();
  setDocumentLanguage(code);
  if (code === 'en') { busyListener?.(false); return; }
  translateRoots([document.body], code);
  if (isProviderMounted) startObserver();
}

/** Pick the first language in the browser's preference list that we support. */
export function detectBrowserLanguage(): string {
  const prefs = (navigator.languages?.length ? navigator.languages : [navigator.language]).filter(Boolean);
  const aliases: Record<string, string> = { nb: 'no', nn: 'no', iw: 'he', fil: 'tl', in: 'id', ji: 'yi' };
  for (const tag of prefs) {
    const t = tag.toLowerCase();
    if (t.startsWith('zh')) return /-(tw|hk|mo)|hant/.test(t) ? 'zh-TW' : 'zh-CN';
    const base = aliases[t.split('-')[0]] ?? t.split('-')[0];
    if (base === 'en') return 'en';
    if (LANGUAGES.some(l => l.code === base)) return base;
  }
  return 'en';
}

// ---------- React context ----------

interface LanguageContextType {
  selectedLanguage: Language;
  setLanguage: (code: string) => void;
  languages: Language[];
  /** Call this after new content is added to trigger immediate re-translation. */
  retranslate: () => void;
  /** True when the language came from the browser settings rather than the user's choice. */
  autoDetected: boolean;
  /** True while translations are being fetched. */
  translating: boolean;
}

const LanguageContext = createContext<LanguageContextType>({
  selectedLanguage: LANGUAGES[0],
  setLanguage: () => {},
  languages: LANGUAGES,
  retranslate: () => {},
  autoDetected: false,
  translating: false,
});

export function useLanguage() {
  return useContext(LanguageContext);
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  // An explicit choice wins; otherwise follow the browser's language settings.
  const [initial] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    const savedLang = LANGUAGES.find(l => l.code === saved);
    if (savedLang) return { lang: savedLang, auto: false };
    const detected = LANGUAGES.find(l => l.code === detectBrowserLanguage()) ?? LANGUAGES[0];
    return { lang: detected, auto: detected.code !== 'en' };
  });
  const [selectedLang, setSelectedLang] = useState<Language>(initial.lang);
  const [autoDetected, setAutoDetected] = useState(initial.auto);
  const [translating, setTranslating] = useState(false);

  useEffect(() => {
    isProviderMounted = true;
    busyListener = setTranslating;
    return () => {
      isProviderMounted = false;
      busyListener = null;
      if (mutationObserver) { mutationObserver.disconnect(); mutationObserver = null; }
    };
  }, []);

  useEffect(() => {
    currentLang = selectedLang.code;
    // After React has committed this render.
    const timer = setTimeout(() => applyLanguage(selectedLang.code), 0);
    return () => clearTimeout(timer);
  }, [selectedLang.code]);

  const retranslate = useCallback(() => {
    if (currentLang !== 'en') translateRoots([document.body], currentLang);
  }, []);

  const setLanguage = useCallback((code: string) => {
    const lang = LANGUAGES.find(l => l.code === code) ?? LANGUAGES[0];
    setSelectedLang(lang);
    setAutoDetected(false);
    try { localStorage.setItem(STORAGE_KEY, lang.code); } catch { /* ignore */ }
  }, []);

  const keepAutoLanguage = useCallback(() => {
    setAutoDetected(false);
    try { localStorage.setItem(STORAGE_KEY, selectedLang.code); } catch { /* ignore */ }
  }, [selectedLang.code]);

  return (
    <LanguageContext.Provider value={{ selectedLanguage: selectedLang, setLanguage, languages: LANGUAGES, retranslate, autoDetected, translating }}>
      {children}
      {autoDetected && selectedLang.code !== 'en' && (
        <AutoTranslateNotice language={selectedLang} onKeep={keepAutoLanguage} onEnglish={() => setLanguage('en')} />
      )}
      {translating && selectedLang.code !== 'en' && (
        <div role="status" className="fixed right-4 top-4 z-[10001] rounded-full bg-[#1f3d31] px-3 py-1.5 text-xs font-medium text-white shadow-lg">
          <span translate="no">{selectedLang.nativeName}</span> …
        </div>
      )}
    </LanguageContext.Provider>
  );
}

function AutoTranslateNotice({ language, onKeep, onEnglish }: { language: Language; onKeep: () => void; onEnglish: () => void }) {
  return (
    <div role="region" aria-label="Translation" className="fixed inset-x-3 top-3 z-[10001] mx-auto max-w-xl rounded-2xl border border-[#e5e1d6] bg-white p-3 text-sm text-[#1f2a24] shadow-2xl sm:flex sm:items-center sm:gap-3 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <p className="flex-1 leading-snug">
        This page has been translated to <strong translate="no">{language.nativeName}</strong> to match your browser's language. Machine translation may not be perfect.
      </p>
      <div className="mt-2 flex gap-2 sm:mt-0">
        <button type="button" onClick={onEnglish} translate="no" className="rounded-full border border-[#1f3d31] px-3 py-1.5 text-xs font-semibold text-[#1f3d31] dark:border-slate-500 dark:text-slate-100">
          English
        </button>
        <button type="button" onClick={onKeep} className="rounded-full bg-[#1f3d31] px-3 py-1.5 text-xs font-semibold text-white dark:bg-[#6fb383] dark:text-[#10201a]">
          OK
        </button>
      </div>
    </div>
  );
}
