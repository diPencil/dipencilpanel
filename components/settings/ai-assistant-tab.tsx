'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ArrowDown, ArrowUp, KeyRound, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  getAiSettingsState,
  saveAiSettings,
  addAiKey,
  fetchProviderModels,
  activateAiKey,
  moveAiKey,
  deleteAiKey,
  type AiSettingsState,
} from '@/app/actions/settings/ai-settings';

const PROVIDER_OPTIONS: Array<{ value: string; label: string; keyHint: string }> = [
  { value: 'gemini', label: 'Google Gemini', keyHint: 'From Google AI Studio - starts with "AIza"' },
  { value: 'openrouter', label: 'OpenRouter', keyHint: 'From openrouter.ai - starts with "sk-or-"' },
  { value: 'groq', label: 'Groq', keyHint: 'From console.groq.com - starts with "gsk_"' },
  { value: 'meta', label: 'Meta Model API', keyHint: 'From dev.meta.ai - starts with "LLM_"' },
];

const providerLabel = (value: string) =>
  PROVIDER_OPTIONS.find((p) => p.value === value)?.label ?? value;

function fmt(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

export function AiAssistantTab() {
  const [state, setState] = useState<AiSettingsState | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newProvider, setNewProvider] = useState('gemini');
  const [newModel, setNewModel] = useState('gemini-3.6-flash');
  const [newKey, setNewKey] = useState('');
  const [liveModels, setLiveModels] = useState<string[] | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [manualModel, setManualModel] = useState(false);

  const changeProvider = (value: string) => {
    setNewProvider(value);
    setLiveModels(null);
    setManualModel(false);
  };

  const handleFetchModels = async () => {
    if (!newKey.trim()) {
      toast.error('Paste the API key below first, then load its models');
      return;
    }
    setLoadingModels(true);
    try {
      const res = await fetchProviderModels({
        provider: newProvider as 'gemini' | 'openrouter' | 'groq' | 'meta',
        apiKey: newKey.trim(),
      });
      if (res.success) {
        setLiveModels(res.data);
        setManualModel(false);
        if (!res.data.includes(newModel)) setNewModel(res.data[0]);
        toast.success(`Loaded ${res.data.length} models from the provider`);
      } else {
        toast.error(res.error || 'Could not load the model list');
      }
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    getAiSettingsState().then((res) => {
      if (res.success) setState(res.data);
      else setForbidden(true);
    });
  }, []);

  if (forbidden) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        These settings are available to the platform operator only.
      </div>
    );
  }
  if (!state) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground p-6">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }

  const apply = (res: { success: boolean; data?: AiSettingsState; error?: string }, okMsg: string) => {
    if (res.success && res.data) {
      setState(res.data);
      toast.success(okMsg);
    } else {
      toast.error(res.error || 'Something went wrong');
    }
  };

  const handleSaveGlobal = async () => {
    setSaving(true);
    try {
      const res = await saveAiSettings({
        enabled: state.enabled,
        dailyLimitPerCompany: state.dailyLimitPerCompany,
        dailyLimitPerUser: state.dailyLimitPerUser,
      });
      apply(res, 'AI Assistant settings saved');
    } finally {
      setSaving(false);
    }
  };

  const handleAddKey = async () => {
    if (!newKey.trim()) {
      toast.error('Paste the provider API key first');
      return;
    }
    setAdding(true);
    try {
      const res = await addAiKey({
        provider: newProvider as 'gemini' | 'openrouter' | 'groq' | 'meta',
        model: newModel.trim(),
        apiKey: newKey.trim(),
        activate: true,
      });
      if (res.success) setNewKey('');
      apply(res, 'Key added');
    } finally {
      setAdding(false);
    }
  };

  const handleActivate = async (id: string) => {
    setBusyKeyId(id);
    try {
      apply(await activateAiKey(id), 'Active key switched');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleMove = async (id: string, direction: 'up' | 'down') => {
    setBusyKeyId(id);
    try {
      apply(await moveAiKey(id, direction), 'Key order updated');
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyKeyId(id);
    try {
      apply(await deleteAiKey(id), 'Key deleted');
    } finally {
      setBusyKeyId(null);
    }
  };

  const newProviderMeta =
    PROVIDER_OPTIONS.find((p) => p.value === newProvider) ?? PROVIDER_OPTIONS[0];

  return (
    <div className="space-y-6">
      {/* Global switches */}
      <div className="rounded-xl border border-border bg-card p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold flex items-center gap-2">
              <KeyRound className="h-4 w-4" /> AI Assistant (Super Feliz)
            </h3>
            <p className="text-sm text-muted-foreground mt-1">
              Platform-wide switches. Provider keys are managed in the table below.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Label htmlFor="ai-enabled" className="text-sm">Enabled</Label>
            <Switch
              id="ai-enabled"
              checked={state.enabled}
              onCheckedChange={(v) => setState({ ...state, enabled: v })}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="ai-limit-company">Daily limit per company</Label>
            <Input
              id="ai-limit-company"
              type="number"
              min={1}
              value={state.dailyLimitPerCompany}
              onChange={(e) =>
                setState({ ...state, dailyLimitPerCompany: Number(e.target.value) || 0 })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ai-limit-user">Daily limit per user</Label>
            <Input
              id="ai-limit-user"
              type="number"
              min={1}
              value={state.dailyLimitPerUser}
              onChange={(e) =>
                setState({ ...state, dailyLimitPerUser: Number(e.target.value) || 0 })
              }
            />
          </div>
        </div>
        <Button onClick={handleSaveGlobal} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
          Save settings
        </Button>
      </div>

      {/* Provider keys */}
      <div className="rounded-xl border border-border bg-card p-6 space-y-4">
        <div>
          <h3 className="text-base font-semibold">Provider keys</h3>
          <p className="text-sm text-muted-foreground mt-1">
            The <strong>active</strong> key picks the serving provider; that provider's keys
            then rotate in order - on a quota or invalid-key error the chat moves to the
            next key of the same provider automatically. Keys are stored encrypted and
            are never displayed - this table shows status and dates only.
          </p>
        </div>

        {state.keys.length === 0 ? (
          <p className="text-sm text-muted-foreground">No keys yet. Add the first one below.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b border-border">
                  <th className="py-2 pr-3 font-medium">Provider</th>
                  <th className="py-2 pr-3 font-medium">Model</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Added</th>
                  <th className="py-2 pr-3 font-medium">Activated</th>
                  <th className="py-2 pr-3 font-medium">First used</th>
                  <th className="py-2 pr-3 font-medium">Last error</th>
                  <th className="py-2 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {state.keys.map((k, idx) => (
                  <tr key={k.id} className="border-b border-border/50 align-top">
                    <td className="py-2.5 pr-3">{providerLabel(k.provider)}</td>
                    <td className="py-2.5 pr-3">{k.model}</td>
                    <td className="py-2.5 pr-3">
                      {k.isActive ? (
                        <span className="text-emerald-600 font-semibold">Active</span>
                      ) : (
                        <span className="text-muted-foreground">Inactive</span>
                      )}
                      {state.servingKeyId === k.id && (
                        <span className="block text-xs font-semibold text-emerald-600">
                          Serving now
                        </span>
                      )}
                      {k.status === 'invalid' && (
                        <span className="block text-xs font-semibold text-red-600">Invalid</span>
                      )}
                      {k.status === 'cooldown' && (
                        <span className="block text-xs font-semibold text-amber-600">
                          Cooldown until {fmt(k.cooldownUntil)}
                        </span>
                      )}
                      {k.status === 'ok' && state.servingKeyId !== k.id && (
                        <span className="block text-xs text-muted-foreground">Available</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{fmt(k.createdAt)}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{fmt(k.activatedAt)}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{fmt(k.firstUsedAt)}</td>
                    <td className="py-2.5 pr-3">
                      {k.lastError ? (
                        <span className="text-red-600">
                          {k.lastError}
                          {k.lastErrorType && (
                            <span className="block text-xs">({k.lastErrorType})</span>
                          )}
                          <span className="block text-xs text-muted-foreground">{fmt(k.lastErrorAt)}</span>
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleMove(k.id, 'up')}
                          disabled={
                            busyKeyId === k.id ||
                            idx === 0 ||
                            state.keys[idx - 1]?.provider !== k.provider
                          }
                          title="Move up in this provider's queue"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleMove(k.id, 'down')}
                          disabled={
                            busyKeyId === k.id ||
                            idx === state.keys.length - 1 ||
                            state.keys[idx + 1]?.provider !== k.provider
                          }
                          title="Move down in this provider's queue"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                        {!k.isActive && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleActivate(k.id)}
                            disabled={busyKeyId === k.id}
                          >
                            {busyKeyId === k.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              'Activate'
                            )}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => void handleDelete(k.id)}
                          disabled={busyKeyId === k.id}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="border-t border-border pt-4 space-y-3">
          <p className="text-sm font-medium">Add a key</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Provider</Label>
              <Select value={newProvider} onValueChange={changeProvider}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROVIDER_OPTIONS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ai-new-model">Model</Label>
              {liveModels && !manualModel ? (
                <>
                  <Select value={newModel} onValueChange={setNewModel}>
                    <SelectTrigger id="ai-new-model">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {liveModels.map((m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="flex items-center gap-3">
                    <p className="text-xs text-muted-foreground">
                      Live from the provider API ({liveModels.length} models this key can use).
                    </p>
                    <button
                      type="button"
                      className="text-xs underline text-muted-foreground shrink-0"
                      onClick={() => setManualModel(true)}
                    >
                      Type manually
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <Input
                    id="ai-new-model"
                    value={newModel}
                    onChange={(e) => setNewModel(e.target.value)}
                    placeholder="gemini-3.6-flash"
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleFetchModels()}
                      disabled={loadingModels || !newKey.trim()}
                    >
                      {loadingModels ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                      )}
                      Load live models
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Paste the API key below, then load the models it can really use.
                    </p>
                  </div>
                </>
              )}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ai-new-key">API key</Label>
            <Input
              id="ai-new-key"
              type="password"
              autoComplete="off"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder={newProviderMeta.keyHint}
            />
            <p className="text-xs text-muted-foreground">
              {newProviderMeta.keyHint}. The new key becomes the active one.
            </p>
          </div>
          <Button onClick={handleAddKey} disabled={adding}>
            {adding ? (
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
            ) : (
              <Plus className="h-4 w-4 mr-2" />
            )}
            Add key
          </Button>
        </div>
      </div>
    </div>
  );
}
