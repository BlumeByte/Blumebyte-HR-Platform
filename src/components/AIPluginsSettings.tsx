import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, Pencil, Plus, Power, Sparkles, Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner@2.0.3';
import { api, invalidateCache } from '../lib/api-client';
import { useAuth } from '../lib/auth-context';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Textarea } from './ui/textarea';
import { confirmAction } from '../lib/confirm-dialog';

type Provider = 'anthropic' | 'openai';

interface PluginView {
  id: string;
  name: string;
  provider: Provider;
  model: string;
  instructions: string;
  keyHint: string;
  active: boolean;
  updatedAt: string;
}

interface ModelOption { id: string; label: string }

const FALLBACK_MODELS: Record<Provider, ModelOption[]> = {
  anthropic: [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (most capable)' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (fast, balanced)' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, lowest cost)' },
  ],
  openai: [
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gpt-5-mini', label: 'GPT-5 mini' },
    { id: 'gpt-4.1', label: 'GPT-4.1' },
  ],
};

const PROVIDERS: { id: Provider; name: string; keyLabel: string; keyPlaceholder: string; keyHelp: string; keyUrl: string }[] = [
  {
    id: 'anthropic',
    name: 'Claude (Anthropic)',
    keyLabel: 'Anthropic API key',
    keyPlaceholder: 'sk-ant-…',
    keyHelp: 'Create a key in the Claude Console under API keys.',
    keyUrl: 'https://platform.claude.com/settings/keys',
  },
  {
    id: 'openai',
    name: 'ChatGPT (OpenAI)',
    keyLabel: 'OpenAI API key',
    keyPlaceholder: 'sk-…',
    keyHelp: 'Create a key in the OpenAI dashboard under API keys.',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
];

const EMPTY_FORM = { name: '', provider: 'anthropic' as Provider, model: 'claude-opus-5-5', apiKey: '', instructions: '' };

const PATH = '/ai-plugins';

/** Settings → AI plugins: connect Claude or ChatGPT to power the in-app HR assistant. */
export function AIPluginsSettings() {
  const { accessToken } = useAuth();
  const [plugins, setPlugins] = useState<PluginView[]>([]);
  const [models, setModels] = useState<Record<Provider, ModelOption[]>>(FALLBACK_MODELS);
  const [limit, setLimit] = useState(5);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; text: string }>>({});

  const load = useCallback(async () => {
    if (!accessToken) return;
    invalidateCache(PATH, accessToken);
    try {
      const data = await api(PATH, { token: accessToken });
      setPlugins(data.plugins || []);
      if (data.providers) setModels(data.providers);
      if (data.limit) setLimit(data.limit);
      setLoadError('');
    } catch (error: any) {
      setLoadError(error?.status === 404 ? 'AI plugins need the latest server update. Deploy the edge function, then reload this page.' : error?.message || 'Could not load AI plugins.');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => { load(); }, [load]);

  const provider = PROVIDERS.find(p => p.id === form.provider)!;
  const editingPlugin = plugins.find(p => p.id === editingId);

  const startNew = () => {
    setForm({ ...EMPTY_FORM, name: plugins.length ? `AI plugin ${plugins.length + 1}` : 'HR assistant' });
    setEditingId('new');
  };

  const startEdit = (plugin: PluginView) => {
    setForm({ name: plugin.name, provider: plugin.provider, model: plugin.model, apiKey: '', instructions: plugin.instructions || '' });
    setEditingId(plugin.id);
  };

  const changeProvider = (next: Provider) => {
    setForm(f => ({ ...f, provider: next, model: models[next]?.[0]?.id || '' }));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken) return;
    setSaving(true);
    try {
      const body = { ...form, apiKey: form.apiKey.trim() };
      if (editingId === 'new') {
        await api(PATH, { token: accessToken, method: 'POST', body: body as any });
        toast.success('AI plugin created');
      } else if (editingId) {
        await api(`${PATH}/${editingId}`, { token: accessToken, method: 'PUT', body: body as any });
        toast.success('AI plugin updated');
      }
      setEditingId(null);
      setForm(EMPTY_FORM);
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Could not save the plugin');
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (id: string, action: () => Promise<void>) => {
    setBusyId(id);
    try {
      await action();
    } catch (error: any) {
      toast.error(error?.message || 'Something went wrong');
    } finally {
      setBusyId(null);
    }
  };

  const activate = (id: string) => runAction(id, async () => {
    await api(`${PATH}/${id}/activate`, { token: accessToken!, method: 'POST' });
    toast.success(id === 'none' ? 'Switched to the built-in assistant' : 'Plugin is now powering the HR assistant');
    await load();
  });

  const remove = async (plugin: PluginView) => {
    if (!await confirmAction(`Delete "${plugin.name}"? Its saved API key will be removed.`)) return;
    runAction(plugin.id, async () => {
      await api(`${PATH}/${plugin.id}`, { token: accessToken!, method: 'DELETE' });
      toast.success('Plugin deleted');
      await load();
    });
  };

  const test = (plugin: PluginView) => runAction(plugin.id, async () => {
    const result = await api(`${PATH}/${plugin.id}/test`, { token: accessToken!, method: 'POST' });
    setTestResult(prev => ({
      ...prev,
      [plugin.id]: result.ok
        ? { ok: true, text: `Connected in ${(result.ms / 1000).toFixed(1)}s: “${result.reply}”` }
        : { ok: false, text: result.error || 'Connection failed' },
    }));
  });

  const activePlugin = plugins.find(p => p.active);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-primary" />AI plugins
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Connect your own Claude or ChatGPT account to power the HR assistant your team sees in the dashboard. Usage is billed to your provider account.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading plugins…</div>
        ) : loadError ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">{loadError}</div>
        ) : (
          <>
            <div className="rounded-lg border bg-muted/50 p-3 text-sm">
              <span className="text-muted-foreground">HR assistant is using: </span>
              <span className="font-medium">{activePlugin ? `${activePlugin.name} (${activePlugin.provider === 'anthropic' ? 'Claude' : 'ChatGPT'} · ${activePlugin.model})` : 'Built-in Blumebyte assistant'}</span>
            </div>

            {plugins.length === 0 && editingId === null && (
              <div className="rounded-xl border border-dashed p-6 text-center">
                <p className="font-medium">No AI plugins yet</p>
                <p className="mt-1 text-sm text-muted-foreground">Create one with your Claude or ChatGPT API key. You can add custom instructions, such as your leave policy or tone of voice.</p>
              </div>
            )}

            <ul className="space-y-3">
              {plugins.map(plugin => (
                <li key={plugin.id} className={`rounded-xl border p-4 ${plugin.active ? 'border-primary/60 bg-primary/5' : ''}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium flex items-center gap-2">
                        {plugin.name}
                        {plugin.active && <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground"><CheckCircle2 className="h-3 w-3" />Active</span>}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {plugin.provider === 'anthropic' ? 'Claude' : 'ChatGPT'} · {plugin.model} · <KeyRound className="inline h-3 w-3" /> {plugin.keyHint}
                      </p>
                      {plugin.instructions && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">Instructions: {plugin.instructions}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" disabled={busyId === plugin.id} onClick={() => test(plugin)}>
                        {busyId === plugin.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}<span className="ml-1">Test</span>
                      </Button>
                      {plugin.active ? (
                        <Button size="sm" variant="outline" disabled={busyId === 'none'} onClick={() => activate('none')}><Power className="h-3.5 w-3.5 mr-1" />Turn off</Button>
                      ) : (
                        <Button size="sm" disabled={busyId === plugin.id} onClick={() => activate(plugin.id)}><Power className="h-3.5 w-3.5 mr-1" />Use this</Button>
                      )}
                      <Button size="sm" variant="ghost" aria-label={`Edit ${plugin.name}`} onClick={() => startEdit(plugin)}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button size="sm" variant="ghost" aria-label={`Delete ${plugin.name}`} className="text-destructive" onClick={() => remove(plugin)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </div>
                  </div>
                  {testResult[plugin.id] && (
                    <p className={`mt-2 text-xs ${testResult[plugin.id].ok ? 'text-green-700 dark:text-green-400' : 'text-destructive'}`}>{testResult[plugin.id].text}</p>
                  )}
                </li>
              ))}
            </ul>

            {editingId !== null ? (
              <form onSubmit={save} className="space-y-4 rounded-xl border p-4">
                <p className="font-medium">{editingId === 'new' ? 'New AI plugin' : `Edit ${editingPlugin?.name || 'plugin'}`}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="ai-plugin-name">Name</Label>
                    <Input id="ai-plugin-name" value={form.name} maxLength={60} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Provider</Label>
                    <div role="radiogroup" className="grid grid-cols-2 gap-2">
                      {PROVIDERS.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          role="radio"
                          aria-checked={form.provider === p.id}
                          onClick={() => changeProvider(p.id)}
                          className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${form.provider === p.id ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-muted'}`}
                        >
                          {p.id === 'anthropic' ? 'Claude' : 'ChatGPT'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ai-plugin-model">Model</Label>
                    <select
                      id="ai-plugin-model"
                      value={form.model}
                      onChange={e => setForm(f => ({ ...f, model: e.target.value }))}
                      className="h-9 w-full rounded-md border border-input bg-input-background px-3 text-sm"
                    >
                      {(models[form.provider] || []).map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ai-plugin-key">{provider.keyLabel}</Label>
                    <Input
                      id="ai-plugin-key"
                      type="password"
                      autoComplete="off"
                      value={form.apiKey}
                      placeholder={editingId !== 'new' && editingPlugin?.provider === form.provider ? `Saved (${editingPlugin.keyHint}). Leave blank to keep.` : provider.keyPlaceholder}
                      onChange={e => setForm(f => ({ ...f, apiKey: e.target.value }))}
                      required={editingId === 'new' || editingPlugin?.provider !== form.provider}
                    />
                    <p className="text-xs text-muted-foreground">{provider.keyHelp} <a href={provider.keyUrl} target="_blank" rel="noreferrer" className="underline">Get a key</a>. Stored encrypted; never shown again.</p>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ai-plugin-instructions">Custom instructions (optional)</Label>
                  <Textarea
                    id="ai-plugin-instructions"
                    rows={4}
                    maxLength={4000}
                    value={form.instructions}
                    placeholder="For example: Our annual leave is 20 days. Requests need 2 weeks' notice. Answer in a warm, simple tone."
                    onChange={e => setForm(f => ({ ...f, instructions: e.target.value }))}
                  />
                  <p className="text-xs text-muted-foreground">Added to every conversation. Don’t include passwords or private employee data.</p>
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={saving}>{saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{editingId === 'new' ? 'Create plugin' : 'Save changes'}</Button>
                  <Button type="button" variant="outline" onClick={() => { setEditingId(null); setForm(EMPTY_FORM); }}>Cancel</Button>
                </div>
              </form>
            ) : (
              plugins.length < limit && (
                <Button variant="outline" onClick={startNew}><Plus className="h-4 w-4 mr-1" />Create AI plugin</Button>
              )
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
