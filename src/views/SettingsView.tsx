import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Copy, KeyRound, Loader2, LogOut, Plus, Shield, Trash2 } from 'lucide-react';
import type { ApiKeyDTO, UserProfileDTO } from '../shared/types.ts';
import { authFetch, logOut, signInWithGoogle } from '../lib/firebase.ts';
import { copyToClipboard, formatDateTime } from '../lib/format.ts';

interface SettingsViewProps {
  firebaseUser: User | null;
}

export function SettingsView({ firebaseUser }: SettingsViewProps) {
  const [profile, setProfile] = useState<UserProfileDTO | null>(null);
  const [keys, setKeys] = useState<ApiKeyDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [keyName, setKeyName] = useState('');
  const [keyScope, setKeyScope] = useState<'ingest' | 'read' | 'admin'>('ingest');
  const [creatingKey, setCreatingKey] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedNewKey, setCopiedNewKey] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  async function loadAccountData() {
    if (!firebaseUser) {
      setProfile(null);
      setKeys([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [meRes, keysRes] = await Promise.all([
        authFetch('/api/v1/me'),
        authFetch('/api/v1/api-keys'),
      ]);
      const meData = await meRes.json();
      const keysData = await keysRes.json();
      if (!meRes.ok) throw new Error(meData.error || 'Failed to load profile.');
      setProfile(meData.user);
      if (keysRes.ok) setKeys(keysData.apiKeys ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load account settings.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAccountData();
  }, [firebaseUser?.uid]);

  async function handleSignIn() {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in was cancelled.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await authFetch('/api/v1/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: profile.displayName,
          orgName: profile.orgName,
          notificationPrefs: profile.notificationPrefs,
          securityPrefs: profile.securityPrefs,
          projectConfig: profile.projectConfig,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save settings.');
      setProfile(data.user);
      setMessage('Settings saved to PostgreSQL.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateKey(e: React.FormEvent) {
    e.preventDefault();
    if (!keyName.trim()) return;
    setCreatingKey(true);
    setError(null);
    setRevealedKey(null);
    try {
      const res = await authFetch('/api/v1/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name: keyName.trim(), roleScope: keyScope }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate API key.');
      setKeys((prev) => [data.apiKey, ...prev]);
      setRevealedKey(data.secretValue);
      setKeyName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate API key.');
    } finally {
      setCreatingKey(false);
    }
  }

  async function handleRevokeKey(keyId: string) {
    setError(null);
    try {
      const res = await authFetch(`/api/v1/api-keys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to revoke key.');
      }
      setKeys((prev) => prev.map((k) => (k.keyId === keyId ? { ...k, isActive: false } : k)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke API key.');
    }
  }

  if (!firebaseUser) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Settings</h1>
          <p className="mt-1 text-sm text-slate-400">
            Manage your developer profile, API keys, security preferences, notifications, and project configuration
          </p>
        </div>

        <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-8 max-w-lg">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-[#0B0F17] border border-slate-800 flex items-center justify-center">
              <Shield className="h-5 w-5 text-cyan-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Sign in to manage keys and settings</h2>
              <p className="text-xs text-slate-400">
                API keys and account preferences are protected per authenticated user
              </p>
            </div>
          </div>

          {error && <p className="mt-4 text-xs text-rose-400">{error}</p>}

          <button
            type="button"
            onClick={handleSignIn}
            disabled={signingIn}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-500 disabled:opacity-60 transition-colors"
          >
            {signingIn && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Sign in with Google</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Settings</h1>
          <p className="mt-1 text-sm text-slate-400">
            Signed in as {firebaseUser.email} · Stored securely in PostgreSQL
          </p>
        </div>
        <button
          type="button"
          onClick={() => logOut()}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-300 bg-[#111826] border border-slate-800 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign out</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-[#111826] border border-rose-500/40 p-4 text-xs text-rose-400">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-xl bg-[#111826] border border-emerald-500/40 p-4 text-xs text-emerald-400">
          {message}
        </div>
      )}

      {/* API Key Management */}
      <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <KeyRound className="h-4 w-4 text-cyan-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">API Key Management</h2>
            <p className="text-xs text-slate-400">
              Generate scoped keys for SDK event ingestion. Keys are stored exclusively as SHA-256 hashes.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateKey} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            required
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            placeholder="Key label (e.g. prod-agent-runner)"
            className="flex-1 rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
          />
          <select
            aria-label="API key scope"
            value={keyScope}
            onChange={(e) => setKeyScope(e.target.value as 'ingest' | 'read' | 'admin')}
            className="rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
          >
            <option value="ingest">ingest (write events)</option>
            <option value="read">read (query traces)</option>
            <option value="admin">admin (full access)</option>
          </select>
          <button
            type="submit"
            disabled={creatingKey}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-500 disabled:opacity-60 whitespace-nowrap"
          >
            {creatingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            <span>Generate Key</span>
          </button>
        </form>

        {revealedKey && (
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/40 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-emerald-300 font-medium">
                Copy your new API key now — it will not be shown again:
              </span>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(revealedKey);
                  if (ok) {
                    setCopiedNewKey(true);
                    setTimeout(() => setCopiedNewKey(false), 1800);
                  }
                }}
                className="inline-flex items-center gap-1 text-emerald-300 hover:underline whitespace-nowrap"
              >
                {copiedNewKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedNewKey ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="mt-2 font-mono text-white break-all">{revealedKey}</div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 font-medium">Name</th>
                <th className="py-2 font-medium">Key Prefix</th>
                <th className="py-2 font-medium">Scope</th>
                <th className="py-2 font-medium">Status</th>
                <th className="py-2 font-medium">Created</th>
                <th className="py-2 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {keys.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    No API keys generated yet.
                  </td>
                </tr>
              ) : (
                keys.map((k) => (
                  <tr key={k.keyId}>
                    <td className="py-2.5 text-slate-200 font-medium">{k.name}</td>
                    <td className="py-2.5 font-mono text-slate-400">{k.keyPrefix}</td>
                    <td className="py-2.5 font-mono text-cyan-400">{k.roleScope}</td>
                    <td className="py-2.5">
                      <span className={k.isActive ? 'text-emerald-400' : 'text-slate-500'}>
                        {k.isActive ? 'Active' : 'Revoked'}
                      </span>
                    </td>
                    <td className="py-2.5 font-mono text-slate-400 whitespace-nowrap">
                      {formatDateTime(k.createdAt)}
                    </td>
                    <td className="py-2.5 text-right">
                      {k.isActive && (
                        <button
                          type="button"
                          onClick={() => handleRevokeKey(k.keyId)}
                          className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Revoke</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Profile, Security, Notifications & Project Config */}
      {loading || !profile ? (
        <div className="py-12 flex justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
        </div>
      ) : (
        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Profile */}
            <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5 space-y-4">
              <h2 className="text-sm font-semibold text-white">User Profile</h2>
              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="prof-name" className="block text-slate-400 mb-1">Display Name</label>
                  <input
                    id="prof-name"
                    type="text"
                    value={profile.displayName}
                    onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
                    className="w-full rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2 text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="prof-org" className="block text-slate-400 mb-1">Organization</label>
                  <input
                    id="prof-org"
                    type="text"
                    value={profile.orgName}
                    onChange={(e) => setProfile({ ...profile, orgName: e.target.value })}
                    className="w-full rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2 text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="text-slate-500">
                  Role: <span className="text-slate-200 capitalize">{profile.role}</span> · Email: {profile.email}
                </div>
              </div>
            </div>

            {/* Project Config */}
            <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5 space-y-4">
              <h2 className="text-sm font-semibold text-white">Project Configuration</h2>
              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="proj-name" className="block text-slate-400 mb-1">Project Slug</label>
                  <input
                    id="proj-name"
                    type="text"
                    value={profile.projectConfig.projectName}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        projectConfig: { ...profile.projectConfig, projectName: e.target.value },
                      })
                    }
                    className="w-full rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2 font-mono text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="proj-env" className="block text-slate-400 mb-1">Environment</label>
                    <select
                      id="proj-env"
                      value={profile.projectConfig.environment}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          projectConfig: {
                            ...profile.projectConfig,
                            environment: e.target.value as 'development' | 'staging' | 'production',
                          },
                        })
                      }
                      className="w-full rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2 text-white focus:border-blue-500 focus:outline-none"
                    >
                      <option value="development">development</option>
                      <option value="staging">staging</option>
                      <option value="production">production</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="proj-hash" className="block text-slate-400 mb-1">Hash Algorithm</label>
                    <input
                      id="proj-hash"
                      type="text"
                      value={profile.projectConfig.defaultHashAlgorithm}
                      readOnly
                      className="w-full rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2 font-mono text-slate-400"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Security Preferences */}
            <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-white">Security Preferences</h2>
              {(
                [
                  ['autoVerifyOnComplete', 'Automatically verify hash chain when execution completes'],
                  ['strictAgentAllowlist', 'Flag unregistered agents in Anomaly Center'],
                  ['requireSignedIngestion', 'Require API key or Bearer token for /api/v1/events'],
                ] as const
              ).map(([field, label]) => (
                <label key={field} className="flex items-center gap-2.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profile.securityPrefs[field]}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        securityPrefs: { ...profile.securityPrefs, [field]: e.target.checked },
                      })
                    }
                    className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-500"
                  />
                  <span>{label}</span>
                </label>
              ))}
              <div className="pt-2">
                <label htmlFor="sec-ret" className="block text-slate-400 mb-1">Event Retention (days)</label>
                <input
                  id="sec-ret"
                  type="number"
                  min={7}
                  max={3650}
                  value={profile.securityPrefs.retentionDays}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      securityPrefs: {
                        ...profile.securityPrefs,
                        retentionDays: Math.max(7, Number(e.target.value) || 90),
                      },
                    })
                  }
                  className="w-32 rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-1.5 font-mono text-white"
                />
              </div>
            </div>

            {/* Notification Settings */}
            <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-white">Notification Settings</h2>
              <label className="flex items-center gap-2.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profile.notificationPrefs.emailTampering}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      notificationPrefs: {
                        ...profile.notificationPrefs,
                        emailTampering: e.target.checked,
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-500"
                />
                <span>Alert on detected tampering or broken hash chains</span>
              </label>
              <label className="flex items-center gap-2.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profile.notificationPrefs.emailCritical}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      notificationPrefs: {
                        ...profile.notificationPrefs,
                        emailCritical: e.target.checked,
                      },
                    })
                  }
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-500"
                />
                <span>Alert on critical or high-severity anomalies</span>
              </label>
              <div className="pt-2">
                <label htmlFor="notif-cadence" className="block text-slate-400 mb-1">Digest Cadence</label>
                <select
                  id="notif-cadence"
                  value={profile.notificationPrefs.digestCadence}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      notificationPrefs: {
                        ...profile.notificationPrefs,
                        digestCadence: e.target.value as 'realtime' | 'hourly' | 'daily',
                      },
                    })
                  }
                  className="w-40 rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-1.5 text-white"
                >
                  <option value="realtime">Realtime</option>
                  <option value="hourly">Hourly</option>
                  <option value="daily">Daily</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-500 disabled:opacity-60 transition-colors"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Settings</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
