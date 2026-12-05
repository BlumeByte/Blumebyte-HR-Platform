// AI plugins: each company can connect its own Claude (Anthropic) or ChatGPT
// (OpenAI) account to power the in-app HR assistant. API keys are encrypted
// at rest and never returned to the browser; only a short hint is shown.
import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";

export type AiProvider = "anthropic" | "openai";

export interface AiPlugin {
  id: string;
  name: string;
  provider: AiProvider;
  model: string;
  instructions: string;
  encryptedKey: { iv: string; data: string };
  keyHint: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

interface AiPluginStore {
  plugins: AiPlugin[];
  activeId: string | null;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export const PROVIDER_MODELS: Record<AiProvider, { id: string; label: string }[]> = {
  anthropic: [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5 (most capable)" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (fast, balanced)" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (fastest, lowest cost)" },
  ],
  openai: [
    { id: "gpt-5", label: "GPT-5" },
    { id: "gpt-5-mini", label: "GPT-5 mini" },
    { id: "gpt-4.1", label: "GPT-4.1" },
  ],
};

const MAX_PLUGINS = 5;
const storeKey = (companyId: string) => `ai-plugins:${companyId}`;

// ---------- encryption ----------

let cachedKey: CryptoKey | null = null;
async function encryptionKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;
  const secret = Deno.env.get("AI_PLUGIN_SECRET") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret) throw new Error("AI plugin encryption secret is not configured");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`blumebyte-ai-plugins:${secret}`));
  cachedKey = await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
  return cachedKey;
}

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (text: string) => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));

async function encryptSecret(plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(), new TextEncoder().encode(plain)));
  return { iv: toB64(iv), data: toB64(data) };
}

async function decryptSecret(payload: { iv: string; data: string }) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(payload.iv) }, await encryptionKey(), fromB64(payload.data));
  return new TextDecoder().decode(plain);
}

const keyHint = (key: string) => (key.length > 8 ? `${key.slice(0, 6)}…${key.slice(-4)}` : "••••");

// ---------- provider calls ----------

export class AiProviderError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

async function callAnthropic(apiKey: string, model: string, system: string, turns: ChatTurn[]): Promise<string> {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  // Opus/Sonnet 5.5 support server-side refusal fallbacks; Haiku does not.
  const supportsFallbacks = model === "claude-opus-5-5" || model === "claude-sonnet-5-5";
  try {
    const response: any = supportsFallbacks
      ? await client.beta.messages.create({
          model,
          max_tokens: 16000,
          system,
          messages: turns,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        } as any)
      : await client.messages.create({ model, max_tokens: 16000, system, messages: turns });

    if (response.stop_reason === "refusal") {
      return "I can't help with that request. Please contact your HR team directly.";
    }
    const text = (response.content || [])
      .filter((block: any) => block.type === "text")
      .map((block: any) => block.text)
      .join("\n")
      .trim();
    if (!text) throw new AiProviderError("Claude returned an empty response. Please try again.");
    return text;
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    if (error instanceof Anthropic.AuthenticationError) throw new AiProviderError("The Claude API key was rejected. Ask your admin to update the AI plugin.", 401);
    if (error instanceof Anthropic.PermissionDeniedError) throw new AiProviderError("This Claude API key does not have access to the selected model.", 403);
    if (error instanceof Anthropic.NotFoundError) throw new AiProviderError(`Claude model "${model}" was not found. Pick another model in the AI plugin.`, 400);
    if (error instanceof Anthropic.RateLimitError) throw new AiProviderError("Claude is rate limited right now. Please try again in a minute.", 429);
    if (error instanceof Anthropic.BadRequestError) throw new AiProviderError(`Claude rejected the request: ${error.message}`, 400);
    if (error instanceof Anthropic.APIError) throw new AiProviderError(`Claude API error (${error.status ?? "network"}). Please try again.`);
    throw new AiProviderError("Could not reach Claude. Please try again.");
  }
}

async function callOpenAI(apiKey: string, model: string, system: string, turns: ChatTurn[]): Promise<string> {
  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: system }, ...turns],
        max_completion_tokens: 4000,
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new AiProviderError("Could not reach OpenAI. Please try again.");
  }
  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.json())?.error?.message || "";
    } catch { /* ignore */ }
    if (response.status === 401) throw new AiProviderError("The OpenAI API key was rejected. Ask your admin to update the AI plugin.", 401);
    if (response.status === 404) throw new AiProviderError(`OpenAI model "${model}" was not found or is not available to this key.`, 400);
    if (response.status === 429) throw new AiProviderError("OpenAI is rate limited or out of credit. Please try again later.", 429);
    throw new AiProviderError(`OpenAI error (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const data = await response.json();
  const text = String(data?.choices?.[0]?.message?.content || "").trim();
  if (!text) throw new AiProviderError("ChatGPT returned an empty response. Please try again.");
  return text;
}

export async function callPlugin(plugin: AiPlugin, system: string, turns: ChatTurn[]): Promise<string> {
  const apiKey = await decryptSecret(plugin.encryptedKey);
  return plugin.provider === "anthropic"
    ? callAnthropic(apiKey, plugin.model, system, turns)
    : callOpenAI(apiKey, plugin.model, system, turns);
}

// ---------- storage helpers ----------

async function readStore(kv: any, companyId: string): Promise<AiPluginStore> {
  const stored = await kv.get(storeKey(companyId));
  return { plugins: Array.isArray(stored?.plugins) ? stored.plugins : [], activeId: stored?.activeId ?? null };
}

export async function getActivePlugin(kv: any, companyId: string | null | undefined): Promise<AiPlugin | null> {
  if (!companyId) return null;
  const store = await readStore(kv, companyId);
  return store.plugins.find((p) => p.id === store.activeId) || null;
}

const publicPlugin = (plugin: AiPlugin, activeId: string | null) => ({
  id: plugin.id,
  name: plugin.name,
  provider: plugin.provider,
  model: plugin.model,
  instructions: plugin.instructions,
  keyHint: plugin.keyHint,
  active: plugin.id === activeId,
  createdAt: plugin.createdAt,
  updatedAt: plugin.updatedAt,
});

function validate(body: any, requireKey: boolean) {
  const name = String(body?.name ?? "").trim().slice(0, 60);
  const provider = body?.provider;
  const model = String(body?.model ?? "").trim().slice(0, 80);
  const instructions = String(body?.instructions ?? "").trim().slice(0, 4000);
  const apiKey = String(body?.apiKey ?? "").trim();
  if (!name) return { error: "Give the plugin a name." };
  if (provider !== "anthropic" && provider !== "openai") return { error: "Choose Claude or ChatGPT as the provider." };
  if (!/^[a-zA-Z0-9._:-]+$/.test(model)) return { error: "Choose a valid model." };
  if (requireKey && !apiKey) return { error: "Paste the API key for this provider." };
  if (apiKey && (apiKey.length < 20 || apiKey.length > 300 || /\s/.test(apiKey))) return { error: "That API key doesn't look right." };
  return { value: { name, provider: provider as AiProvider, model, instructions, apiKey } };
}

// ---------- routes ----------

interface Deps {
  PREFIX: string;
  kv: any;
  requireAuth: (c: any) => Promise<{ user: any; role: string }>;
  requireAdminOrAbove: (c: any) => Promise<{ user: any; role: string }>;
  resolveCompanyScope: (userId: string) => Promise<string[] | null>;
  handleError: (e: any, c: any, context?: string) => any;
}

export function addAiPluginRoutes(app: any, deps: Deps) {
  const { PREFIX, kv, requireAdminOrAbove, resolveCompanyScope, handleError } = deps;

  const adminCompany = async (c: any) => {
    const { user } = await requireAdminOrAbove(c);
    const companyId = (await resolveCompanyScope(user.id))?.[0];
    if (!companyId) throw new Error("CompanyNotFound");
    return { user, companyId };
  };

  const fail = (e: any, c: any, context: string) => {
    if (e?.message === "CompanyNotFound") return c.json({ error: "Company not found" }, 404);
    if (e instanceof AiProviderError) return c.json({ ok: false, error: e.message }, 200);
    return handleError(e, c, context);
  };

  app.get(`${PREFIX}/ai-plugins`, async (c: any) => {
    try {
      const { companyId } = await adminCompany(c);
      const store = await readStore(kv, companyId);
      return c.json({
        plugins: store.plugins.map((p) => publicPlugin(p, store.activeId)),
        activeId: store.activeId,
        providers: PROVIDER_MODELS,
        limit: MAX_PLUGINS,
      });
    } catch (e) {
      return fail(e, c, "ai-plugins:list");
    }
  });

  app.post(`${PREFIX}/ai-plugins`, async (c: any) => {
    try {
      const { user, companyId } = await adminCompany(c);
      const parsed = validate(await c.req.json().catch(() => ({})), true);
      if (parsed.error) return c.json({ error: parsed.error }, 400);
      const store = await readStore(kv, companyId);
      if (store.plugins.length >= MAX_PLUGINS) return c.json({ error: `You can have up to ${MAX_PLUGINS} AI plugins.` }, 400);
      const now = new Date().toISOString();
      const { apiKey, ...rest } = parsed.value!;
      const plugin: AiPlugin = {
        id: crypto.randomUUID(),
        ...rest,
        encryptedKey: await encryptSecret(apiKey),
        keyHint: keyHint(apiKey),
        createdAt: now,
        updatedAt: now,
        createdBy: user.id,
      };
      store.plugins.push(plugin);
      if (!store.activeId) store.activeId = plugin.id;
      await kv.set(storeKey(companyId), store);
      return c.json({ plugin: publicPlugin(plugin, store.activeId) }, 201);
    } catch (e) {
      return fail(e, c, "ai-plugins:create");
    }
  });

  app.put(`${PREFIX}/ai-plugins/:id`, async (c: any) => {
    try {
      const { companyId } = await adminCompany(c);
      const parsed = validate(await c.req.json().catch(() => ({})), false);
      if (parsed.error) return c.json({ error: parsed.error }, 400);
      const store = await readStore(kv, companyId);
      const plugin = store.plugins.find((p) => p.id === c.req.param("id"));
      if (!plugin) return c.json({ error: "Plugin not found" }, 404);
      const { apiKey, ...rest } = parsed.value!;
      if (rest.provider !== plugin.provider && !apiKey) return c.json({ error: "Paste an API key for the new provider." }, 400);
      Object.assign(plugin, rest, { updatedAt: new Date().toISOString() });
      if (apiKey) {
        plugin.encryptedKey = await encryptSecret(apiKey);
        plugin.keyHint = keyHint(apiKey);
      }
      await kv.set(storeKey(companyId), store);
      return c.json({ plugin: publicPlugin(plugin, store.activeId) });
    } catch (e) {
      return fail(e, c, "ai-plugins:update");
    }
  });

  app.delete(`${PREFIX}/ai-plugins/:id`, async (c: any) => {
    try {
      const { companyId } = await adminCompany(c);
      const store = await readStore(kv, companyId);
      const id = c.req.param("id");
      if (!store.plugins.some((p) => p.id === id)) return c.json({ error: "Plugin not found" }, 404);
      store.plugins = store.plugins.filter((p) => p.id !== id);
      if (store.activeId === id) store.activeId = null;
      await kv.set(storeKey(companyId), store);
      return c.json({ success: true, activeId: store.activeId });
    } catch (e) {
      return fail(e, c, "ai-plugins:delete");
    }
  });

  // Set which plugin powers the assistant; id "none" switches back to the built-in assistant.
  app.post(`${PREFIX}/ai-plugins/:id/activate`, async (c: any) => {
    try {
      const { companyId } = await adminCompany(c);
      const store = await readStore(kv, companyId);
      const id = c.req.param("id");
      if (id !== "none" && !store.plugins.some((p) => p.id === id)) return c.json({ error: "Plugin not found" }, 404);
      store.activeId = id === "none" ? null : id;
      await kv.set(storeKey(companyId), store);
      return c.json({ success: true, activeId: store.activeId });
    } catch (e) {
      return fail(e, c, "ai-plugins:activate");
    }
  });

  app.post(`${PREFIX}/ai-plugins/:id/test`, async (c: any) => {
    try {
      const { companyId } = await adminCompany(c);
      const store = await readStore(kv, companyId);
      const plugin = store.plugins.find((p) => p.id === c.req.param("id"));
      if (!plugin) return c.json({ error: "Plugin not found" }, 404);
      const started = Date.now();
      const reply = await callPlugin(plugin, "You are testing a connection. Reply with one short friendly sentence confirming you are connected.", [
        { role: "user", content: "Are you connected?" },
      ]);
      return c.json({ ok: true, reply: reply.slice(0, 300), ms: Date.now() - started });
    } catch (e) {
      return fail(e, c, "ai-plugins:test");
    }
  });
}
