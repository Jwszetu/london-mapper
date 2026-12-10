import { useCallback, useEffect, useId, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  BedDouble,
  Check,
  Copy,
  Database,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  Radar,
  RefreshCw,
  Shield,
  Square,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {
  clearAllListings,
  createInviteCode,
  deleteInviteCode,
  fetchAdminOverview,
  generateUserResetLink,
  importInsideAirbnbByUrl,
  refreshTflNetwork,
  revokeInviteCode,
  seedSampleListings,
  syncNuiteeHotels,
  toggleAdminDrip,
  updateAdminSettings,
  updateUserRole,
  uploadInsideAirbnbFile,
} from '../services/apiClient';
import type {
  AdminOverviewPayload,
  AuthUser,
  InviteCode,
  SyncJobStatus,
  UserRole,
} from '../services/apiClient';

interface AdminPageProps {
  currentUser: AuthUser;
  syncStatus: SyncJobStatus | null;
  reachableStationCount: number;
  onStartRadiusSync: () => void;
  onStartLondonSync: () => void;
  onStopSync: () => void;
  onListingsChanged: () => void;
  onInviteOnlyChanged: (inviteOnly: boolean) => void;
  onClose: () => void;
}

function getInviteStatus(inv: InviteCode): { label: string; className: string } {
  if (inv.revoked) {
    return { label: 'Revoked', className: 'bg-slate-100 text-slate-500 border-slate-200' };
  }
  if (inv.expiresAt && new Date(inv.expiresAt).getTime() < Date.now()) {
    return { label: 'Expired', className: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
  if (inv.maxUses > 0 && inv.usesCount >= inv.maxUses) {
    return { label: 'Used up', className: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
  return { label: 'Active', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
}

function formatDate(iso?: string): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminPage({
  currentUser,
  syncStatus,
  reachableStationCount,
  onStartRadiusSync,
  onStartLondonSync,
  onStopSync,
  onListingsChanged,
  onInviteOnlyChanged,
  onClose,
}: AdminPageProps) {
  const isAdmin = Boolean(currentUser.isAdmin);
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Invite creation form
  const [label, setLabel] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('user');
  const [maxUses, setMaxUses] = useState<number>(1);
  const [ttlHours, setTtlHours] = useState<number>(168); // 7 days
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Danger zone / network refresh states
  const [refreshingTfl, setRefreshingTfl] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Inside Airbnb London importer state
  const [airbnbUrl, setAirbnbUrl] = useState('');
  const [airbnbSnapshotDate, setAirbnbSnapshotDate] = useState('');
  const [airbnbReplace, setAirbnbReplace] = useState(true);
  const [airbnbFile, setAirbnbFile] = useState<File | null>(null);
  const airbnbUrlId = useId();
  const airbnbDateId = useId();
  const airbnbFileId = useId();
  const airbnbReplaceId = useId();

  const loadOverview = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await fetchAdminOverview(signal);
      setOverview(data);
      setError(null);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'Failed to load admin overview');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadOverview(controller.signal);
    return () => controller.abort();
  }, [loadOverview]);

  // Refresh overview stats when sync status transitions
  useEffect(() => {
    if (syncStatus && !syncStatus.running && syncStatus.finishedAt) {
      void loadOverview();
    }
  }, [syncStatus?.running, syncStatus?.finishedAt, loadOverview]);

  const activeSync = syncStatus ?? overview?.syncStatus ?? null;
  const airbnbStatus = overview?.providerStatuses?.find((p) => p.provider === 'inside_airbnb');
  const nuiteeStatus = overview?.providerStatuses?.find((p) => p.provider === 'nuitee');

  async function handleSyncNuitee() {
    setBusyAction('nuitee-sync');
    setError(null);
    setNotice(null);
    try {
      const res = await syncNuiteeHotels({ replace: true, limit: 5000 });
      setNotice(
        `Synced ${res.synced.toLocaleString()} London hotels via Nuitée (${res.mode} mode${res.skipped > 0 ? `, skipped ${res.skipped}` : ''}).`
      );
      await loadOverview();
      onListingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nuitée hotel sync failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportAirbnbUrl(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = airbnbUrl.trim();
    if (!trimmed) return;
    setBusyAction('airbnb-url');
    setError(null);
    setNotice(null);
    try {
      const res = await importInsideAirbnbByUrl({
        url: trimmed,
        snapshotDate: airbnbSnapshotDate.trim() || undefined,
        replace: airbnbReplace,
      });
      setNotice(
        `Imported ${res.imported.toLocaleString()} active London Airbnb stays (read ${res.rowsRead.toLocaleString()}, skipped ${res.skipped.toLocaleString()}) · Snapshot ${res.snapshotDate}.`
      );
      setAirbnbUrl('');
      await loadOverview();
      onListingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inside Airbnb URL import failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUploadAirbnbFile(e: React.FormEvent) {
    e.preventDefault();
    if (!airbnbFile) return;
    setBusyAction('airbnb-file');
    setError(null);
    setNotice(null);
    try {
      const res = await uploadInsideAirbnbFile({
        file: airbnbFile,
        snapshotDate: airbnbSnapshotDate.trim() || undefined,
        replace: airbnbReplace,
      });
      setNotice(
        `Uploaded & imported ${res.imported.toLocaleString()} active London Airbnb stays (read ${res.rowsRead.toLocaleString()}, skipped ${res.skipped.toLocaleString()}) · Snapshot ${res.snapshotDate}.`
      );
      setAirbnbFile(null);
      await loadOverview();
      onListingsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inside Airbnb file upload failed');
    } finally {
      setBusyAction(null);
    }
  }
  const isRunning = Boolean(activeSync?.running);
  const pct =
    activeSync && activeSync.areasTotal > 0
      ? Math.round((activeSync.areasDone / activeSync.areasTotal) * 100)
      : 0;

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      // Clipboard restricted
    }
  }

  async function handleToggleInviteOnly(next: boolean) {
    try {
      const res = await updateAdminSettings({ inviteOnly: next });
      setOverview((prev) => (prev ? { ...prev, inviteOnly: res.inviteOnly } : prev));
      onInviteOnlyChanged(res.inviteOnly);
      setNotice(
        res.inviteOnly
          ? 'Registration is now invite-only.'
          : 'Registration is now open without an invite code.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update setting');
    }
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    setCreatingInvite(true);
    setError(null);
    try {
      const res = await createInviteCode({
        label: label.trim(),
        role: isAdmin ? inviteRole : 'user',
        maxUses,
        ttlHours,
      });
      setOverview((prev) => (prev ? { ...prev, invites: res.invites } : prev));
      setLabel('');
      setNotice(`Created invite code ${res.invite.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invite code');
    } finally {
      setCreatingInvite(false);
    }
  }

  async function handleRoleChange(userId: string, role: UserRole) {
    setError(null);
    try {
      const users = await updateUserRole(userId, role);
      setOverview((prev) => (prev ? { ...prev, users } : prev));
      setNotice(`Updated user role to ${role}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role');
    }
  }

  async function handleCopyResetLink(user: AuthUser) {
    setError(null);
    try {
      const res = await generateUserResetLink(user.id);
      const resetUrl = `${window.location.origin}/?reset=${encodeURIComponent(res.token)}`;
      await copyText(`reset:${user.id}`, resetUrl);
      setNotice(`Copied 30-minute one-time password reset link for ${user.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate reset link');
    }
  }

  async function handleRevokeInvite(code: string) {
    try {
      const invites = await revokeInviteCode(code);
      setOverview((prev) => (prev ? { ...prev, invites } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke invite');
    }
  }

  async function handleDeleteInvite(code: string) {
    try {
      const invites = await deleteInviteCode(code);
      setOverview((prev) => (prev ? { ...prev, invites } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete invite');
    }
  }

  async function handleToggleDrip(next: boolean) {
    setError(null);
    try {
      const dripStatus = await toggleAdminDrip(next);
      setOverview((prev) => (prev ? { ...prev, dripStatus } : prev));
      setNotice(
        dripStatus.enabled
          ? `Auto-drip background sweep resumed (1 random postcode every ${dripStatus.intervalMinMin}–${dripStatus.intervalMaxMin} min, quiet 01:00–06:30 UK).`
          : 'Auto-drip background sweep paused.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle auto-drip');
    }
  }

  async function handleRefreshTfl() {
    setRefreshingTfl(true);
    setError(null);
    try {
      const res = await refreshTflNetwork();
      setNotice(`TfL network refreshed: ${res.stationCount} stations across ${res.lineCount} lines.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh TfL network');
    } finally {
      setRefreshingTfl(false);
    }
  }

  async function handleSeedSamples() {
    setBusyAction('seed');
    setError(null);
    try {
      await seedSampleListings(false);
      onListingsChanged();
      await loadOverview();
      setNotice('Sample London listings seeded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to seed sample listings');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleClearListings() {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 5000);
      return;
    }
    setBusyAction('clear');
    setConfirmClear(false);
    setError(null);
    try {
      await clearAllListings();
      onListingsChanged();
      await loadOverview();
      setNotice('All rental listings cleared from SQLite.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear listings');
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {/* Standalone Page Header (no map canvas mounted underneath) */}
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Map
            </button>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-teal-700 text-white shadow-xs">
                <Shield className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-slate-900">
                  {isAdmin ? 'Admin Control Panel' : 'Operator Control Panel'}
                </h1>
                <p className="text-[11px] text-slate-500">
                  {isAdmin
                    ? 'RBAC roles, password resets, invite codes, sync & database actions'
                    : 'Invite codes and SpareRoom / TfL data sync'}
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-5 py-6">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800"
          >
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            {notice}
          </div>
        )}

        {loading && !overview ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading admin overview…
          </div>
        ) : overview && (
          <>
            {/* Summary Metrics */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: 'Active listings', value: overview.listingStats.active },
                { label: 'New (24h)', value: overview.listingStats.newLast24h },
                { label: 'Price drops', value: overview.listingStats.priceDrops },
                { label: 'Gone', value: overview.listingStats.gone },
                { label: 'Street shapes', value: overview.cachedStreetIsochrones },
                { label: 'Users', value: overview.users.length },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-2xl border border-slate-200/90 bg-white px-4 py-3 shadow-2xs"
                >
                  <p className="text-[11px] font-medium text-slate-500">{stat.label}</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
                    {stat.value.toLocaleString()}
                  </p>
                </div>
              ))}
            </section>

            {/* Section 1: Beta Invite Codes */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Beta Invite Codes</h2>
                    <p className="text-xs text-slate-500">
                      Generate shareable invite links with expiry TTLs and usage limits.
                    </p>
                  </div>
                </div>

                {isAdmin && (
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 select-none">
                    <input
                      type="checkbox"
                      checked={overview.inviteOnly}
                      onChange={(e) => void handleToggleInviteOnly(e.target.checked)}
                      className="h-3.5 w-3.5 accent-teal-700"
                    />
                    Require invite code to sign up
                  </label>
                )}
              </div>

              {/* Create Invite Form */}
              <form
                onSubmit={handleCreateInvite}
                className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 sm:grid-cols-12"
              >
                <div className={isAdmin ? 'sm:col-span-3' : 'sm:col-span-5'}>
                  <label htmlFor="invite-label" className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Label (optional)
                  </label>
                  <input
                    id="invite-label"
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="e.g. Alex, Flatshare mates"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>

                {isAdmin && (
                  <div className="sm:col-span-2">
                    <label htmlFor="invite-role" className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Role
                    </label>
                    <select
                      id="invite-role"
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as UserRole)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    >
                      <option value="user">User</option>
                      <option value="operator">Operator</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label htmlFor="invite-uses" className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Max uses
                  </label>
                  <select
                    id="invite-uses"
                    value={maxUses}
                    onChange={(e) => setMaxUses(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    <option value={1}>1 use</option>
                    <option value={3}>3 uses</option>
                    <option value={5}>5 uses</option>
                    <option value={10}>10 uses</option>
                    <option value={0}>Unlimited</option>
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label htmlFor="invite-ttl" className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Expires in (TTL)
                  </label>
                  <select
                    id="invite-ttl"
                    value={ttlHours}
                    onChange={(e) => setTtlHours(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    <option value={24}>24 hours</option>
                    <option value={72}>3 days</option>
                    <option value={168}>7 days</option>
                    <option value={720}>30 days</option>
                    <option value={0}>Never</option>
                  </select>
                </div>

                <div className="flex items-end sm:col-span-2">
                  <button
                    type="submit"
                    disabled={creatingInvite}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-800 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Generate
                  </button>
                </div>
              </form>

              {/* Existing Invite Codes */}
              <div className="mt-4 space-y-2">
                {overview.invites.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400">
                    No invite codes generated yet.
                  </p>
                ) : (
                  overview.invites.map((inv) => {
                    const st = getInviteStatus(inv);
                    const inviteUrl = `${window.location.origin}/?invite=${encodeURIComponent(inv.code)}`;
                    return (
                      <div
                        key={inv.code}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <code className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-900">
                              {inv.code}
                            </code>
                            <span className={`rounded-full border px-2 py-0.25 text-[10px] font-semibold ${st.className}`}>
                              {st.label}
                            </span>
                            {inv.role && inv.role !== 'user' && (
                              <span className="rounded-full bg-indigo-50 px-2 py-0.25 text-[10px] font-semibold uppercase text-indigo-700">
                                {inv.role}
                              </span>
                            )}
                            {inv.label && (
                              <span className="font-medium text-slate-700">{inv.label}</span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Uses: <strong className="font-mono">{inv.usesCount}/{inv.maxUses === 0 ? '∞' : inv.maxUses}</strong>
                            {' · '}Expires: <strong>{formatDate(inv.expiresAt)}</strong>
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void copyText(`code:${inv.code}`, inv.code)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {copiedKey === `code:${inv.code}` ? (
                              <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                            ) : (
                              <Copy className="h-3 w-3" aria-hidden="true" />
                            )}
                            Code
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyText(`link:${inv.code}`, inviteUrl)}
                            className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                          >
                            {copiedKey === `link:${inv.code}` ? (
                              <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                            ) : (
                              <Link2 className="h-3 w-3" aria-hidden="true" />
                            )}
                            Share link
                          </button>
                          {!inv.revoked && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeInvite(inv.code)}
                              title="Revoke invite code"
                              aria-label={`Revoke invite code ${inv.code}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                            >
                              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteInvite(inv.code)}
                            title="Delete invite code"
                            aria-label={`Delete invite code ${inv.code}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* Section 2: Data Sync & Network Refresh */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">SpareRoom Sync &amp; TfL Data</h2>
                    <p className="text-xs text-slate-500">
                      Low-noise random drip runs automatically (1 postcode every {overview.dripStatus.intervalMinMin}–{overview.dripStatus.intervalMaxMin}m · quiet 01:00–06:30 UK · 3-strike 2h backoff).
                    </p>
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 select-none">
                  <input
                    type="checkbox"
                    checked={overview.dripStatus.enabled}
                    onChange={(e) => void handleToggleDrip(e.target.checked)}
                    className="h-3.5 w-3.5 accent-teal-700"
                  />
                  Auto-drip enabled
                </label>
              </div>

              {/* Auto-Drip Live Status */}
              <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        overview.dripStatus.backoffUntil
                          ? 'bg-amber-500'
                          : overview.dripStatus.quietHoursActive
                            ? 'bg-indigo-400'
                            : overview.dripStatus.activeNow
                              ? 'animate-pulse bg-emerald-500'
                              : overview.dripStatus.enabled
                                ? 'bg-teal-600'
                                : 'bg-slate-400'
                      }`}
                      aria-hidden="true"
                    />
                    {overview.dripStatus.backoffUntil
                      ? `3-strike cooldown active (resumes ${formatDate(overview.dripStatus.backoffUntil)})`
                      : overview.dripStatus.quietHoursActive
                        ? 'Overnight quiet hours (01:00–06:30 UK)'
                        : overview.dripStatus.activeNow
                          ? `Drip scanning ${overview.dripStatus.nextArea || 'postcode'} now…`
                          : overview.dripStatus.enabled
                            ? 'Auto-drip active (~18h daily London cycle)'
                            : 'Auto-drip paused'}
                  </span>
                  <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-600">
                    {overview.dripStatus.cycleDone}/{overview.dripStatus.cycleTotal} postcodes
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  {overview.dripStatus.lastArea
                    ? `Last scanned: ${overview.dripStatus.lastArea} (${formatDate(overview.dripStatus.lastRunAt)})`
                    : 'Waiting for first postcode in current cycle'}
                  {overview.dripStatus.enabled && overview.dripStatus.nextArea
                    ? ` · Next: ${overview.dripStatus.nextArea} (${formatDate(overview.dripStatus.nextRunAt)})`
                    : ''}
                </p>
              </div>

              {isRunning && activeSync && (
                <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50/80 p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-teal-900">
                    <span className="inline-flex items-center gap-1.5">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      {activeSync.mode === 'london' ? 'Full London Sync' : 'Wide Radius Sync'}
                      {activeSync.currentArea ? ` · ${activeSync.currentArea}` : ''}
                    </span>
                    <span className="font-mono tabular-nums">
                      {activeSync.areasDone}/{activeSync.areasTotal} ({pct}%)
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-teal-200/80">
                    <div
                      className="h-full rounded-full bg-teal-700 transition-all duration-300"
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs text-teal-800">
                    <span className="font-mono tabular-nums">
                      +{activeSync.newSaved} new · {activeSync.touchedExisting} refreshed
                    </span>
                    <button
                      type="button"
                      onClick={onStopSync}
                      className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
                    >
                      <Square className="h-3 w-3 fill-rose-600" aria-hidden="true" />
                      Stop sync
                    </button>
                  </div>
                </div>
              )}

              {!isRunning && activeSync?.finishedAt && (
                <p className="mt-3 text-xs text-slate-600">
                  Last sync ({activeSync.mode}): <strong>+{activeSync.newSaved}</strong> new,{' '}
                  <strong>{activeSync.touchedExisting}</strong> refreshed
                  {activeSync.markedGone > 0 ? `, ${activeSync.markedGone} marked gone` : ''}.
                </p>
              )}

              <div className="mt-4 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={onStartRadiusSync}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-800 disabled:opacity-50"
                >
                  <Radar className="h-4 w-4" aria-hidden="true" />
                  Sync Active Radius ({reachableStationCount} stations)
                </button>

                <button
                  type="button"
                  disabled={isRunning}
                  onClick={onStartLondonSync}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Database className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  Sync Full London (~95 postcodes)
                </button>

                <button
                  type="button"
                  disabled={refreshingTfl}
                  onClick={() => void handleRefreshTfl()}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-4 w-4 text-slate-600 ${refreshingTfl ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  Refresh TfL Network
                </button>
              </div>
            </section>

            {/* Section 2b: Short-Stay Providers — Inside Airbnb London (CC BY 4.0) */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200/80 pb-4">
                <div className="flex items-center gap-2">
                  <BedDouble className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Short-Stay Catalog — Inside Airbnb London (CC BY 4.0)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Stream an official London <code className="font-mono">data/listings.csv.gz</code> (<strong>Detailed Listings</strong> — includes photos, ratings &amp; descriptions; the summary <code className="font-mono">listings.csv</code> omits them).
                      Zero scraping — inactive (<code className="font-mono">availability_365=0</code>) rows are filtered out automatically.
                    </p>
                  </div>
                </div>
                <a
                  href="https://insideairbnb.com/get-the-data/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                >
                  Get latest London URL
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                <span>
                  Active Airbnb stays:{' '}
                  <strong className="font-mono text-slate-900">
                    {(airbnbStatus?.itemCount ?? 0).toLocaleString()}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Snapshot:{' '}
                  <strong className="font-mono text-slate-900">
                    {airbnbStatus?.snapshotDate || 'None'}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Last synced: <strong className="text-slate-800">{formatDate(airbnbStatus?.lastSyncedAt)}</strong>
                </span>
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-2">
                {/* Import by official HTTPS URL */}
                <form
                  onSubmit={(e) => void handleImportAirbnbUrl(e)}
                  className="space-y-2.5 rounded-xl border border-slate-200/80 p-3.5"
                >
                  <label htmlFor={airbnbUrlId} className="block text-xs font-bold text-slate-800">
                    Import from Inside Airbnb URL
                  </label>
                  <input
                    id={airbnbUrlId}
                    type="url"
                    required
                    value={airbnbUrl}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(e) => setAirbnbUrl(e.target.value)}
                    placeholder="https://data.insideairbnb.com/united-kingdom/england/london/.../listings.csv.gz"
                    className="min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-2 focus:outline-indigo-600/20"
                  />
                  <button
                    type="submit"
                    disabled={busyAction !== null}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {busyAction === 'airbnb-url' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Database className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {busyAction === 'airbnb-url' ? 'Downloading & Importing…' : 'Import from URL'}
                  </button>
                </form>

                {/* Direct file upload (.csv or .csv.gz) */}
                <form
                  onSubmit={(e) => void handleUploadAirbnbFile(e)}
                  className="space-y-2.5 rounded-xl border border-slate-200/80 p-3.5"
                >
                  <label htmlFor={airbnbFileId} className="block text-xs font-bold text-slate-800">
                    Or Upload Local listings.csv / listings.csv.gz
                  </label>
                  <input
                    id={airbnbFileId}
                    type="file"
                    accept=".csv,.gz,text/csv,application/gzip"
                    onChange={(e) => setAirbnbFile(e.target.files?.[0] ?? null)}
                    className="block min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 file:mr-2.5 file:rounded-md file:border-0 file:bg-indigo-50 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
                  />
                  <button
                    type="submit"
                    disabled={busyAction !== null || !airbnbFile}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    {busyAction === 'airbnb-file' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {busyAction === 'airbnb-file' ? 'Uploading & Importing…' : 'Upload & Import'}
                  </button>
                </form>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <label htmlFor={airbnbDateId} className="font-medium text-slate-600">
                    Snapshot date (optional):
                  </label>
                  <input
                    id={airbnbDateId}
                    type="date"
                    value={airbnbSnapshotDate}
                    onChange={(e) => setAirbnbSnapshotDate(e.target.value)}
                    className="min-h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    id={airbnbReplaceId}
                    type="checkbox"
                    checked={airbnbReplace}
                    onChange={(e) => setAirbnbReplace(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
                  />
                  <label htmlFor={airbnbReplaceId} className="cursor-pointer">
                    Replace previous Inside Airbnb rows
                  </label>
                </div>
              </div>
            </section>

            {/* Section 2c: Short-Stay Providers — Nuitée Connect (LiteAPI) London Hotels */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200/80 pb-4">
                <div className="flex items-center gap-2">
                  <BedDouble className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-900">
                        Short-Stay Catalog — Nuitée Connect London Hotels
                      </h2>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          overview.nuiteeEnabled
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {overview.nuiteeMode || 'disabled'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      Syncs the static London hotel directory (<code className="font-mono">GET /v3.0/data/hotels</code>) into SQLite and unlocks on-demand batched live rates in Short Stays mode.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyAction !== null || !overview.nuiteeEnabled}
                  onClick={() => void handleSyncNuitee()}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-teal-800 disabled:opacity-50"
                >
                  {busyAction === 'nuitee-sync' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {busyAction === 'nuitee-sync' ? 'Syncing Hotels…' : 'Sync London Hotels'}
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                <span>
                  Synced London hotels:{' '}
                  <strong className="font-mono text-slate-900">
                    {(nuiteeStatus?.itemCount ?? 0).toLocaleString()}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Last synced:{' '}
                  <strong className="text-slate-800">{formatDate(nuiteeStatus?.lastSyncedAt)}</strong>
                </span>
                {!overview.nuiteeEnabled && (
                  <>
                    <span>·</span>
                    <span className="text-slate-500">
                      Set <code className="font-mono">NUITEE_API_KEY</code> (or <code className="font-mono">NUITEE_MODE=mock</code>) in <code className="font-mono">.env</code> to enable.
                    </span>
                  </>
                )}
              </div>
            </section>

            {/* Section 3: Registered Users & RBAC */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-4">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Registered Users ({overview.users.length})
                    </h2>
                    <p className="text-xs text-slate-500">
                      {overview.smtpConfigured
                        ? 'SMTP email resets are active. You can also generate manual 30-min reset links below.'
                        : 'SMTP not configured — use "Reset link" to send a one-time 30-min password reset URL.'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-3 divide-y divide-slate-100">
                {overview.users.map((u) => {
                  const effectiveRole: UserRole = u.role ?? (u.isAdmin ? 'admin' : u.isOperator ? 'operator' : 'user');
                  const lockedRole = u.id === currentUser.id || Boolean(u.isBootstrapAdmin);
                  return (
                    <div key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold uppercase text-white">
                          {u.displayName.slice(0, 1)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-semibold text-slate-900">{u.displayName}</span>
                            {effectiveRole === 'admin' && (
                              <span className="rounded-full bg-teal-100 px-1.5 py-0.25 text-[9px] font-bold uppercase text-teal-800">
                                Admin
                              </span>
                            )}
                            {effectiveRole === 'operator' && (
                              <span className="rounded-full bg-indigo-100 px-1.5 py-0.25 text-[9px] font-bold uppercase text-indigo-800">
                                Operator
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[11px] text-slate-500">
                            {u.email} · Joined {formatDate(u.createdAt)}
                          </p>
                        </div>
                      </div>

                      {isAdmin && (
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Role for ${u.email}`}
                            value={effectiveRole}
                            disabled={lockedRole}
                            onChange={(e) => void handleRoleChange(u.id, e.target.value as UserRole)}
                            title={lockedRole ? 'Bootstrap admin / self role cannot be demoted here' : 'Assign role'}
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 focus:border-teal-600 focus:outline-none disabled:opacity-50"
                          >
                            <option value="user">User</option>
                            <option value="operator">Operator</option>
                            <option value="admin">Admin</option>
                          </select>

                          <button
                            type="button"
                            onClick={() => void handleCopyResetLink(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {copiedKey === `reset:${u.id}` ? (
                              <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                            ) : (
                              <KeyRound className="h-3 w-3 text-teal-700" aria-hidden="true" />
                            )}
                            Reset link
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Section 4: Danger Zone (Admin only) */}
            {isAdmin && (
              <section className="rounded-2xl border border-rose-200 bg-rose-50/40 p-5">
                <div className="flex items-center gap-2 border-b border-rose-200/80 pb-3">
                  <AlertTriangle className="h-4 w-4 text-rose-600" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-bold text-rose-900">Danger Zone</h2>
                    <p className="text-xs text-rose-700/80">
                      Destructive database operations. Only admins can see or access these endpoints.
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleSeedSamples()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Seed 30 Sample Listings
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleClearListings()}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                      confirmClear
                        ? 'bg-rose-700 text-white shadow-sm hover:bg-rose-800'
                        : 'border border-rose-300 bg-white text-rose-700 hover:bg-rose-50'
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {confirmClear ? 'Click again to permanently clear all listings' : 'Clear All Listings'}
                  </button>
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
