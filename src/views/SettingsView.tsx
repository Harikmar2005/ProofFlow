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
          <h1 className="text-2xl font-bold tracking-tight text-[#172033]">Settings</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Manage your developer profile, API keys, security preferences, notifications, and project configuration
          </p>
        </div>

        <div className="pf-card p-8 max-w-lg">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-teal-50 border border-teal-100 flex items-center justify-center">
              <Shield className="h-5 w-5 text-[#0D9488]" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#172033]">Sign in to manage keys and settings</h2>
              <p className="text-xs text-[#64748B]">
                API keys and account preferences are protected per authenticated user
              </p>
            </div>
          </div>

          {error && <p className="mt-4 text-xs text-[#DC2626]">{error}</p>}

          <button
            type="button"
            onClick={handleSignIn}
            disabled={signingIn}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#0D9488] rounded-xl hover:bg-[#0F766E] disabled:opacity-60 transition-colors shadow-xs"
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
          <h1 className="text-2xl font-bold tracking-tight text-[#172033]">Settings</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Signed in as {firebaseUser.email} · Stored securely in PostgreSQL
          </p>
        </div>
        <button
          type="button"
          onClick={() => logOut()}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#E5EAF1] rounded-xl hover:bg-slate-50 transition-colors whitespace-nowrap shadow-2xs"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign out</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-xs text-[#DC2626]">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-xl bg-green-50 border border-green-200 p-4 text-xs font-medium text-[#15803D]">
          {message}
        </div>
      )}

      {/* API Key Management */}
      <div className="pf-card p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <KeyRound className="h-4 w-4 text-[#0D9488]" />
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">API Key Management</h2>
            <p className="text-xs text-[#64748B]">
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
            className="flex-1 rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-xs text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:outline-none"
          />
          <select
            aria-label="API key scope"
            value={keyScope}
            onChange={(e) => setKeyScope(e.target.value as 'ingest' | 'read' | 'admin')}
            className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-xs text-[#172033] focus:border-[#0D9488] focus:bg-white focus:outline-none"
          >
            <option value="ingest">ingest (write events)</option>
            <option value="read">read (query traces)</option>
            <option value="admin">admin (full access)</option>
          </select>
          <button
            type="submit"
            disabled={creatingKey}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0D9488] rounded-xl hover:bg-[#0F766E] disabled:opacity-60 whitespace-nowrap shadow-xs"
          >
            {creatingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            <span>Generate Key</span>
          </button>
        </form>

        {revealedKey && (
          <div className="rounded-xl bg-green-50 border border-green-200 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#15803D] font-semibold">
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
                className="inline-flex items-center gap-1 font-medium text-[#15803D] hover:underline whitespace-nowrap"
              >
                {copiedNewKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedNewKey ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="mt-2 font-mono font-medium text-[#172033] break-all">{revealedKey}</div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]">
                <th className="py-2.5 px-3 font-medium">Name</th>
                <th className="py-2.5 px-3 font-medium">Key Prefix</th>
                <th className="py-2.5 px-3 font-medium">Scope</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Created</th>
                <th className="py-2.5 px-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {keys.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#94A3B8]">
                    No API keys generated yet.
                  </td>
                </tr>
              ) : (
                keys.map((k) => (
                  <tr key={k.keyId}>
                    <td className="py-2.5 px-3 text-[#172033] font-semibold">{k.name}</td>
                    <td className="py-2.5 px-3 font-mono text-[#64748B]">{k.keyPrefix}</td>
                    <td className="py-2.5 px-3 font-mono font-medium text-[#0D9488]">{k.roleScope}</td>
                    <td className="py-2.5 px-3">
                      <span className={k.isActive ? 'text-[#15803D] font-medium' : 'text-[#94A3B8]'}>
                        {k.isActive ? 'Active' : 'Revoked'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[#64748B] whitespace-nowrap">
                      {formatDateTime(k.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {k.isActive && (
                        <button
                          type="button"
                          onClick={() => handleRevokeKey(k.keyId)}
                          className="inline-flex items-center gap-1 font-medium text-[#DC2626] hover:text-[#991B1B]"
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
          <Loader2 className="h-5 w-5 animate-spin text-[#0D9488]" />
        </div>
      ) : (
        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Profile */}
            <div className="pf-card p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#172033]">User Profile</h2>
              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="prof-name" className="block text-[#64748B] font-medium mb-1">Display Name</label>
                  <input
                    id="prof-name"
                    type="text"
                    value={profile.displayName}
                    onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
                    className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-[#172033] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="prof-org" className="block text-[#64748B] font-medium mb-1">Organization</label>
                  <input
                    id="prof-org"
                    type="text"
                    value={profile.orgName}
                    onChange={(e) => setProfile({ ...profile, orgName: e.target.value })}
                    className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-[#172033] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="text-[#64748B]">
                  Role: <span className="text-[#172033] font-medium capitalize">{profile.role}</span> · Email: {profile.email}
                </div>
              </div>
            </div>

            {/* Project Config */}
            <div className="pf-card p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#172033]">Project Configuration</h2>
              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="proj-name" className="block text-[#64748B] font-medium mb-1">Project Slug</label>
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
                    className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 font-mono text-[#172033] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="proj-env" className="block text-[#64748B] font-medium mb-1">Environment</label>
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
                      className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-[#172033] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                    >
                      <option value="development">development</option>
                      <option value="staging">staging</option>
                      <option value="production">production</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="proj-hash" className="block text-[#64748B] font-medium mb-1">Hash Algorithm</label>
                    <input
                      id="proj-hash"
                      type="text"
                      value={profile.projectConfig.defaultHashAlgorithm}
                      readOnly
                      className="w-full rounded-xl bg-[#F1F5F9] border border-[#E5EAF1] px-3 py-2 font-mono text-[#64748B]"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Security Preferences */}
            <div className="pf-card p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-[#172033]">Security Preferences</h2>
              {(
                [
                  ['autoVerifyOnComplete', 'Automatically verify hash chain when execution completes'],
                  ['strictAgentAllowlist', 'Flag unregistered agents in Anomaly Center'],
                  ['requireSignedIngestion', 'Require API key or Bearer token for /api/v1/events'],
                ] as const
              ).map(([field, label]) => (
                <label key={field} className="flex items-center gap-2.5 text-[#475569] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profile.securityPrefs[field]}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        securityPrefs: { ...profile.securityPrefs, [field]: e.target.checked },
                      })
                    }
                    className="h-4 w-4 rounded border-[#CBD5E1] text-[#0D9488] accent-[#0D9488]"
                  />
                  <span>{label}</span>
                </label>
              ))}
              <div className="pt-2">
                <label htmlFor="sec-ret" className="block text-[#64748B] font-medium mb-1">Event Retention (days)</label>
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
                  className="w-32 rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-1.5 font-mono text-[#172033] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            {/* Notification Settings */}
            <div className="pf-card p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-[#172033]">Notification Settings</h2>
              <label className="flex items-center gap-2.5 text-[#475569] cursor-pointer">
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
                  className="h-4 w-4 rounded border-[#CBD5E1] text-[#0D9488] accent-[#0D9488]"
                />
                <span>Alert on detected tampering or broken hash chains</span>
              </label>
              <label className="flex items-center gap-2.5 text-[#475569] cursor-pointer">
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
                  className="h-4 w-4 rounded border-[#CBD5E1] text-[#0D9488] accent-[#0D9488]"
                />
                <span>Alert on critical or high-severity anomalies</span>
              </label>
              <div className="pt-2">
                <label htmlFor="notif-cadence" className="block text-[#64748B] font-medium mb-1">Digest Cadence</label>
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
                  className="w-40 rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-1.5 text-[#172033] focus:border-[#0D9488] focus:bg-white focus:outline-none"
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
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#0D9488] rounded-xl hover:bg-[#0F766E] disabled:opacity-60 transition-colors shadow-xs"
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
