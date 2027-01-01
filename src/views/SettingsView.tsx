import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  Plus,
  Shield,
  Trash2,
} from 'lucide-react';
import type { ApiKeyDTO, UserProfileDTO } from '../shared/types.ts';
import { authFetch, logOut, signInWithGoogle } from '../lib/firebase.ts';
import { copyToClipboard, formatDateTime } from '../lib/format.ts';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.tsx';
import { ErrorState } from '../components/ui/StatePanels.tsx';
import { ThemeSwitcher } from '../components/ui/ThemeSwitcher.tsx';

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
  const [pendingRevokeKey, setPendingRevokeKey] = useState<ApiKeyDTO | null>(null);
  const [revokingKey, setRevokingKey] = useState(false);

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
    void loadAccountData();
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
      setMessage('Settings saved.');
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

  async function confirmRevokeKey() {
    if (!pendingRevokeKey) return;
    setRevokingKey(true);
    setError(null);
    try {
      const res = await authFetch(`/api/v1/api-keys/${encodeURIComponent(pendingRevokeKey.keyId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to revoke key.');
      }
      setKeys((prev) =>
        prev.map((k) => (k.keyId === pendingRevokeKey.keyId ? { ...k, isActive: false } : k)),
      );
      setMessage(`Revoked API key "${pendingRevokeKey.name}".`);
      setPendingRevokeKey(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke API key.');
    } finally {
      setRevokingKey(false);
    }
  }

  if (!firebaseUser) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-pf-text">Settings</h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Manage appearance, profile, API keys, security preferences, and notifications
          </p>
        </div>

        <div className="pf-card p-6 max-w-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-pf-text">Appearance</h2>
            <p className="mt-0.5 text-xs text-pf-secondary">
              Choose Light, Dark, or match your system preference
            </p>
          </div>
          <ThemeSwitcher variant="segmented" />
        </div>

        <div className="pf-card p-8 max-w-lg">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-pf-nav-active border border-pf-accent/30 flex items-center justify-center">
              <Shield className="h-5 w-5 text-pf-accent-text" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-pf-text">
                Sign in to manage keys and settings
              </h2>
              <p className="text-xs text-pf-secondary">
                API keys and preferences are scoped per authenticated user
              </p>
            </div>
          </div>

          {error && <p className="mt-4 text-xs text-pf-failed-text">{error}</p>}

          <button
            type="button"
            onClick={() => void handleSignIn()}
            disabled={signingIn}
            className="mt-6 pf-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-xs disabled:opacity-60"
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
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Settings</h1>
          <p className="mt-1 text-sm text-pf-secondary">Signed in as {firebaseUser.email}</p>
        </div>
        <button
          type="button"
          onClick={() => void logOut()}
          className="pf-btn-secondary inline-flex items-center gap-2 px-3.5 py-2 text-xs whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </div>

      {error && <ErrorState message={error} />}
      {message && (
        <div
          role="status"
          className="rounded-lg bg-pf-verified-bg border border-pf-verified/30 p-3.5 text-xs text-pf-verified-text flex items-center gap-2"
        >
          <CheckCircle2 className="h-4 w-4 text-pf-verified-text shrink-0" aria-hidden="true" />
          <span>{message}</span>
        </div>
      )}

      <div className="pf-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-pf-text">Appearance</h2>
          <p className="mt-0.5 text-xs text-pf-secondary">
            Choose Light, Dark, or follow your operating system preference. Saved locally.
          </p>
        </div>
        <ThemeSwitcher variant="segmented" />
      </div>

      {/* API Keys */}
      <div className="pf-card p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <KeyRound className="h-4 w-4 text-pf-accent-text" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-pf-text">API Key Management</h2>
            <p className="text-xs text-pf-secondary">
              Generate scoped keys for SDK event ingestion. Keys are stored only as SHA-256 hashes.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateKey} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            required
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            placeholder="Key label (e.g. prod-agent-runner)"
            aria-label="API key label"
            className="pf-input flex-1 px-3 py-2 text-xs"
          />
          <select
            aria-label="API key scope"
            value={keyScope}
            onChange={(e) => setKeyScope(e.target.value as 'ingest' | 'read' | 'admin')}
            className="pf-input px-3 py-2 text-xs"
          >
            <option value="ingest">ingest (write events)</option>
            <option value="read">read (query traces)</option>
            <option value="admin">admin (full access)</option>
          </select>
          <button
            type="submit"
            disabled={creatingKey}
            className="pf-btn-primary inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs disabled:opacity-60 whitespace-nowrap"
          >
            {creatingKey ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Generate Key</span>
          </button>
        </form>

        {revealedKey && (
          <div className="rounded-lg bg-pf-verified-bg border border-pf-verified/35 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-pf-verified-text font-medium">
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
                className="inline-flex items-center gap-1 font-medium text-pf-verified-text hover:underline whitespace-nowrap"
              >
                {copiedNewKey ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedNewKey ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="mt-2 font-mono font-medium text-pf-text break-all">{revealedKey}</div>
          </div>
        )}

        <div className="overflow-x-auto rounded-lg border border-pf-border">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                <th className="py-2.5 px-3 font-medium">Name</th>
                <th className="py-2.5 px-3 font-medium">Prefix</th>
                <th className="py-2.5 px-3 font-medium">Scope</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Created</th>
                <th className="py-2.5 px-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pf-border">
              {keys.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-pf-muted">
                    No API keys generated yet.
                  </td>
                </tr>
              ) : (
                keys.map((k) => (
                  <tr key={k.keyId} className="hover:bg-pf-surface">
                    <td className="py-2.5 px-3 text-pf-text font-medium">{k.name}</td>
                    <td className="py-2.5 px-3 font-mono text-pf-secondary">{k.keyPrefix}</td>
                    <td className="py-2.5 px-3 font-mono text-pf-accent-text">{k.roleScope}</td>
                    <td className="py-2.5 px-3">
                      <span className={k.isActive ? 'text-pf-verified-text font-medium' : 'text-pf-muted'}>
                        {k.isActive ? 'Active' : 'Revoked'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-pf-muted whitespace-nowrap">
                      {formatDateTime(k.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {k.isActive && (
                        <button
                          type="button"
                          onClick={() => setPendingRevokeKey(k)}
                          className="inline-flex items-center gap-1 font-medium text-pf-failed-text hover:text-pf-failed-text"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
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

      {/* Profile & Config Forms */}
      {loading || !profile ? (
        <div className="py-12 flex justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-pf-accent" />
        </div>
      ) : (
        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="pf-card p-5 space-y-4">
              <h2 className="text-sm font-semibold text-pf-text">User Profile</h2>
              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="prof-name" className="block text-pf-secondary font-medium mb-1">
                    Display Name
                  </label>
                  <input
                    id="prof-name"
                    type="text"
                    value={profile.displayName}
                    onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
                    className="pf-input w-full px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor="prof-org" className="block text-pf-secondary font-medium mb-1">
                    Organization
                  </label>
                  <input
                    id="prof-org"
                    type="text"
                    value={profile.orgName}
                    onChange={(e) => setProfile({ ...profile, orgName: e.target.value })}
                    className="pf-input w-full px-3 py-2"
                  />
                </div>
                <div className="text-pf-muted">
                  Role:{' '}
                  <span className="text-pf-text font-medium capitalize">{profile.role}</span> ·{' '}
                  {profile.email}
                </div>
              </div>
            </div>

            <div className="pf-card p-5 space-y-4">
              <h2 className="text-sm font-semibold text-pf-text">Project Configuration</h2>
              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="proj-name" className="block text-pf-secondary font-medium mb-1">
                    Project Slug
                  </label>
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
                    className="pf-input w-full px-3 py-2 font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="proj-env" className="block text-pf-secondary font-medium mb-1">
                      Environment
                    </label>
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
                      className="pf-input w-full px-3 py-2"
                    >
                      <option value="development">development</option>
                      <option value="staging">staging</option>
                      <option value="production">production</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="proj-hash" className="block text-pf-secondary font-medium mb-1">
                      Hash Algorithm
                    </label>
                    <input
                      id="proj-hash"
                      type="text"
                      value={profile.projectConfig.defaultHashAlgorithm}
                      readOnly
                      className="w-full rounded-lg bg-pf-surface border border-pf-border px-3 py-2 font-mono text-pf-muted"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="pf-card p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-pf-text">Security Preferences</h2>
              {(
                [
                  [
                    'autoVerifyOnComplete',
                    'Automatically verify hash chain when execution completes',
                  ],
                  ['strictAgentAllowlist', 'Flag unregistered agents in Anomaly Center'],
                  [
                    'requireSignedIngestion',
                    'Require API key or Bearer token for /api/v1/events',
                  ],
                ] as const
              ).map(([field, label]) => (
                <label
                  key={field}
                  className="flex items-center gap-2.5 text-pf-secondary hover:text-pf-text cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={profile.securityPrefs[field]}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        securityPrefs: { ...profile.securityPrefs, [field]: e.target.checked },
                      })
                    }
                    className="h-4 w-4 rounded accent-pf-accent"
                  />
                  <span>{label}</span>
                </label>
              ))}
              <div className="pt-2">
                <label htmlFor="sec-ret" className="block text-pf-secondary font-medium mb-1">
                  Event Retention (days)
                </label>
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
                  className="pf-input w-32 px-3 py-1.5 font-mono"
                />
              </div>
            </div>

            <div className="pf-card p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-pf-text">Notification Settings</h2>
              <label className="flex items-center gap-2.5 text-pf-secondary hover:text-pf-text cursor-pointer">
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
                  className="h-4 w-4 rounded accent-pf-accent"
                />
                <span>Alert on detected tampering or broken hash chains</span>
              </label>
              <label className="flex items-center gap-2.5 text-pf-secondary hover:text-pf-text cursor-pointer">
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
                  className="h-4 w-4 rounded accent-pf-accent"
                />
                <span>Alert on critical or high-severity anomalies</span>
              </label>
              <div className="pt-2">
                <label htmlFor="notif-cadence" className="block text-pf-secondary font-medium mb-1">
                  Digest Cadence
                </label>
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
                  className="pf-input w-40 px-3 py-1.5"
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
              className="pf-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-xs disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Settings</span>
            </button>
          </div>
        </form>
      )}

      <ConfirmDialog
        open={Boolean(pendingRevokeKey)}
        title="Revoke API key?"
        description={
          pendingRevokeKey
            ? `Any SDK clients or pipelines using "${pendingRevokeKey.name}" (${pendingRevokeKey.keyPrefix}...) will immediately lose access. This action cannot be undone.`
            : ''
        }
        confirmLabel={revokingKey ? 'Revoking…' : 'Revoke Key'}
        destructive
        loading={revokingKey}
        onConfirm={() => void confirmRevokeKey()}
        onCancel={() => setPendingRevokeKey(null)}
      />
    </div>
  );
}
