import { useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Database,
  Eye,
  EyeOff,
  Heart,
  Home,
  LogIn,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  ListingGroup,
  SavedFilterPreset,
  SavedListing,
  SpareRoomFilters,
  SyncJobStatus,
} from '../services/apiClient';

interface SpareRoomFiltersPanelProps {
  currentUser: AuthUser | null;
  filters: SpareRoomFilters;
  showListings: boolean;
  inRadiusCount: number;
  totalCount: number;
  isBackendLive: boolean;
  syncStatus: SyncJobStatus | null;
  groups: ListingGroup[];
  savedListings: SavedListing[];
  savedSpareRoomFilters: SavedFilterPreset[];
  activeSpareRoomPresetId: string | null;
  onChangeFilters: (next: SpareRoomFilters) => void;
  onResetFilters: () => void;
  onToggleShow: (next: boolean) => void;
  onStartRadiusSync: () => void;
  onStartLondonSync: () => void;
  onStopSync: () => void;
  onCreateGroup: (name: string, color: string) => void;
  onDeleteGroup: (id: string) => void;
  onSaveSpareRoomPreset: (name: string) => void;
  onApplySpareRoomPreset: (preset: SavedFilterPreset) => void;
  onDeleteSpareRoomPreset: (id: string) => void;
  onRequestAuth: (reason?: string) => void;
}

const GROUP_COLOR_SWATCHES = [
  '#e11d48', // rose
  '#d97706', // amber
  '#2563eb', // blue
  '#7c3aed', // violet
  '#059669', // emerald
  '#0891b2', // cyan
];

export function countActiveFilters(f: SpareRoomFilters): number {
  let n = 0;
  if (f.minRentPcm) n++;
  if (f.maxRentPcm) n++;
  if (f.billsIncluded) n++;
  if (f.noDeposit) n++;
  if (f.showRooms) n++;
  if (f.showOneBeds) n++;
  if (f.showBuddyUps) n++;
  if (f.roomType) n++;
  if (f.minBeds) n++;
  if (f.maxBeds) n++;
  if (f.maxFlatmates) n++;
  if (f.ensuite) n++;
  if (f.furnished) n++;
  if (f.minTermMonths) n++;
  if (f.maxTermMonths) n++;
  if (f.shortLets) n++;
  if (f.daysAvailable) n++;
  if (f.livingRoom) n++;
  if (f.parking) n++;
  if (f.disabledAccess) n++;
  if (f.photosOnly) n++;
  if (f.freeToContact) n++;
  if (f.postedBy) n++;
  if (f.roomsFor) n++;
  if (f.excludeCouples) n++;
  if (f.shareType) n++;
  if (f.genderFilter) n++;
  if (f.smoking) n++;
  if (f.petsAllowed) n++;
  if (f.vegetarians) n++;
  if (f.gayShare) n++;
  if (f.minAge) n++;
  if (f.maxAge) n++;
  if (f.keyword?.trim()) n++;
  if (f.onlyNew) n++;
  if (f.onlyPriceDrops) n++;
  if (f.includeGone) n++;
  if (f.onlySaved) n++;
  if (f.selectedGroupId) n++;
  return n;
}

function CheckPill({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label
      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition select-none ${
        checked
          ? 'border-teal-600 bg-teal-50 text-teal-900'
          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3 w-3 accent-teal-700"
      />
      <span>{label}</span>
    </label>
  );
}

export function SpareRoomFiltersPanel({
  currentUser,
  filters,
  showListings,
  inRadiusCount,
  totalCount,
  isBackendLive,
  syncStatus,
  groups,
  savedListings,
  savedSpareRoomFilters,
  activeSpareRoomPresetId,
  onChangeFilters,
  onResetFilters,
  onToggleShow,
  onStartRadiusSync,
  onStartLondonSync,
  onStopSync,
  onCreateGroup,
  onDeleteGroup,
  onSaveSpareRoomPreset,
  onApplySpareRoomPreset,
  onDeleteSpareRoomPreset,
  onRequestAuth,
}: SpareRoomFiltersPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState(GROUP_COLOR_SWATCHES[3]);
  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const activeCount = countActiveFilters(filters);
  const isRunning = Boolean(syncStatus?.running);
  const pct =
    syncStatus && syncStatus.areasTotal > 0
      ? Math.round((syncStatus.areasDone / syncStatus.areasTotal) * 100)
      : 0;

  const savedCountByGroup = new Map<string, number>();
  for (const s of savedListings) {
    savedCountByGroup.set(s.groupId, (savedCountByGroup.get(s.groupId) ?? 0) + 1);
  }

  const patch = (partial: Partial<SpareRoomFilters>) =>
    onChangeFilters({ ...filters, ...partial });

  if (!expanded) {
    return (
      <section
        aria-label="SpareRoom rental filters"
        className="pointer-events-auto flex w-full shrink-0 items-center justify-between gap-2 rounded-2xl border border-slate-200/90 bg-white/94 px-3.5 py-2.5 shadow-lg backdrop-blur-md"
      >
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-expanded={false}
          className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-600 text-white shadow-xs">
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold tracking-tight text-slate-900">
                SpareRoom Filters
              </span>
              {activeCount > 0 && (
                <span className="rounded-full bg-teal-700 px-1.5 py-0.25 font-mono text-[10px] font-semibold text-white">
                  {activeCount}
                </span>
              )}
            </div>
            <p className="font-mono text-[10px] tabular-nums text-slate-500">
              {inRadiusCount} in radius · {totalCount} cached
            </p>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleShow(!showListings)}
            aria-pressed={showListings}
            title={showListings ? 'Hide rental pins on map' : 'Show rental pins on map'}
            aria-label={showListings ? 'Hide rental pins on map' : 'Show rental pins on map'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
              showListings
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : 'border-slate-200 bg-white text-slate-400 hover:text-slate-700'
            }`}
          >
            {showListings ? (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            title="Expand SpareRoom filters"
            aria-label="Expand SpareRoom filters"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="SpareRoom rental filters"
      className="pointer-events-auto flex min-h-0 flex-1 w-full flex-col rounded-2xl border border-slate-200/90 bg-white/94 shadow-xl backdrop-blur-md"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3">
        <button
          type="button"
          onClick={() => setExpanded(false)}
          aria-expanded={true}
          className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-600 text-white shadow-xs">
            <Home className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-xs font-bold tracking-tight text-slate-900">
                SpareRoom Filters
              </h2>
              {activeCount > 0 && (
                <span className="rounded-full bg-teal-700 px-1.5 py-0.25 font-mono text-[10px] font-semibold text-white">
                  {activeCount}
                </span>
              )}
            </div>
            <p className="font-mono text-[10px] tabular-nums text-slate-500">
              {inRadiusCount} in radius · {totalCount} cached
            </p>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleShow(!showListings)}
            aria-pressed={showListings}
            title={showListings ? 'Hide rental pins on map' : 'Show rental pins on map'}
            aria-label={showListings ? 'Hide rental pins on map' : 'Show rental pins on map'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
              showListings
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : 'border-slate-200 bg-white text-slate-400 hover:text-slate-700'
            }`}
          >
            {showListings ? (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setExpanded(false)}
            title="Collapse SpareRoom filters"
            aria-label="Collapse SpareRoom filters"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable Filter Sections */}
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3 text-xs">
        {/* Saved SpareRoom Filter Presets */}
        {isBackendLive && (
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                <Bookmark className="h-3 w-3 text-rose-600" aria-hidden="true" />
                Saved SpareRoom Filters
              </span>
              {currentUser ? (
                <button
                  type="button"
                  onClick={() => setAddingPreset((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Save current
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    onRequestAuth('Sign in to save named SpareRoom filter presets.')
                  }
                  className="text-[10px] font-semibold text-teal-700 hover:underline"
                >
                  Sign in to save
                </button>
              )}
            </div>

            {currentUser && savedSpareRoomFilters.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {savedSpareRoomFilters.map((preset) => {
                  const active = activeSpareRoomPresetId === preset.id;
                  return (
                    <div key={preset.id} className="inline-flex items-center">
                      <button
                        type="button"
                        onClick={() => onApplySpareRoomPreset(preset)}
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
                          active
                            ? 'border-rose-600 bg-rose-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {preset.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSpareRoomPreset(preset.id)}
                        aria-label={`Delete saved SpareRoom filter ${preset.name}`}
                        className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                      >
                        <X className="h-2.5 w-2.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {currentUser && savedSpareRoomFilters.length === 0 && !addingPreset && (
              <p className="mt-1 text-[10px] text-slate-400">
                Save your rent, room &amp; housemate filters here, then couple them in your profile.
              </p>
            )}

            {addingPreset && currentUser && (
              <form
                className="mt-2 flex items-center gap-1.5 border-t border-slate-200/70 pt-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = newPresetName.trim();
                  if (!trimmed) return;
                  onSaveSpareRoomPreset(trimmed);
                  setNewPresetName('');
                  setAddingPreset(false);
                }}
              >
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Preset name (e.g. En-suite <£1100)"
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-rose-600 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                >
                  Save
                </button>
              </form>
            )}
          </div>
        )}

        {/* Saved Shortlists & Favourites Groups */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5">
          {!currentUser ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-800">Shortlists &amp; Groups</p>
                <p className="text-[10px] text-slate-500">
                  Sign in to create custom groups &amp; save rooms
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onRequestAuth('Sign in to create your own shortlist groups and save listings.')
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-teal-800"
              >
                <LogIn className="h-3 w-3" aria-hidden="true" />
                Sign in
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  aria-pressed={!!filters.onlySaved}
                  onClick={() =>
                    patch({
                      onlySaved: !filters.onlySaved,
                      selectedGroupId: filters.onlySaved ? undefined : filters.selectedGroupId,
                    })
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
                    filters.onlySaved || filters.selectedGroupId
                      ? 'border-rose-600 bg-rose-600 text-white shadow-2xs'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Heart
                    className={`h-3 w-3 ${filters.onlySaved || filters.selectedGroupId ? 'fill-white' : 'text-rose-500'}`}
                    aria-hidden="true"
                  />
                  Saved only
                  <span
                    className={`rounded-full px-1.5 py-0.25 font-mono text-[10px] tabular-nums ${
                      filters.onlySaved || filters.selectedGroupId
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {savedListings.length}
                  </span>
                </button>

                {isBackendLive && (
                  <button
                    type="button"
                    onClick={() => setAddingGroup((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-teal-700"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    Group
                  </button>
                )}
              </div>

              {groups.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {groups.map((g) => {
                    const count = savedCountByGroup.get(g.id) ?? 0;
                    const active = filters.selectedGroupId === g.id;
                    const canDelete = groups.length > 1;
                    return (
                      <div key={g.id} className="inline-flex items-center">
                        <button
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            patch({
                              selectedGroupId: active ? undefined : g.id,
                              onlySaved: active ? false : true,
                            })
                          }
                          style={
                            active
                              ? { backgroundColor: g.color, borderColor: g.color, color: '#ffffff' }
                              : { borderColor: `${g.color}55` }
                          }
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
                            active ? 'shadow-2xs' : 'bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: active ? '#ffffff' : g.color }}
                            aria-hidden="true"
                          />
                          {g.name}
                          <span className="font-mono text-[9px] opacity-80">{count}</span>
                        </button>
                        {canDelete && isBackendLive && (
                          <button
                            type="button"
                            onClick={() => {
                              if (active) patch({ selectedGroupId: undefined });
                              onDeleteGroup(g.id);
                            }}
                            aria-label={`Delete group ${g.name}`}
                            className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                          >
                            <X className="h-2.5 w-2.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {addingGroup && (
                <form
                  className="mt-2 space-y-1.5 border-t border-slate-200/70 pt-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = newGroupName.trim();
                    if (!trimmed) return;
                    onCreateGroup(trimmed, newGroupColor);
                    setNewGroupName('');
                    setAddingGroup(false);
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      placeholder="Group name (e.g. Top Picks)"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                    >
                      Add
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-slate-500">Pin color:</span>
                    {GROUP_COLOR_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Select color ${c}`}
                        onClick={() => setNewGroupColor(c)}
                        style={{ backgroundColor: c }}
                        className={`h-4 w-4 rounded-full transition ${
                          newGroupColor === c ? 'scale-110 ring-2 ring-slate-900 ring-offset-1' : ''
                        }`}
                      />
                    ))}
                  </div>
                </form>
              )}
            </>
          )}
        </div>

        {/* 0. Lifecycle Tags (Local DB) */}
        <div className="flex flex-wrap gap-1.5">
          <CheckPill
            label={`New (24h)${syncStatus?.stats.newLast24h ? ` · ${syncStatus.stats.newLast24h}` : ''}`}
            checked={!!filters.onlyNew}
            onChange={(v) => patch({ onlyNew: v })}
          />
          <CheckPill
            label={`Price drops${syncStatus?.stats.priceDrops ? ` · ${syncStatus.stats.priceDrops}` : ''}`}
            checked={!!filters.onlyPriceDrops}
            onChange={(v) => patch({ onlyPriceDrops: v })}
          />
          <CheckPill
            label={`Show gone${syncStatus?.stats.gone ? ` · ${syncStatus.stats.gone}` : ''}`}
            checked={!!filters.includeGone}
            onChange={(v) => patch({ includeGone: v })}
          />
        </div>

        {/* 1. Budget & Bills */}
        <details open className="group rounded-xl border border-slate-200/80 bg-slate-50/60 p-2.5">
          <summary className="flex cursor-pointer list-none items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-600">
            <span>Budget &amp; Bills</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400 transition group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-2.5 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Min (£/mo)</span>
                <input
                  type="number"
                  min={0}
                  step={50}
                  placeholder="Any"
                  value={filters.minRentPcm || ''}
                  onChange={(e) =>
                    patch({ minRentPcm: e.target.value ? Number(e.target.value) : undefined })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Max (£/mo)</span>
                <input
                  type="number"
                  min={0}
                  step={50}
                  placeholder="Any"
                  value={filters.maxRentPcm || ''}
                  onChange={(e) =>
                    patch({ maxRentPcm: e.target.value ? Number(e.target.value) : undefined })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <CheckPill
                label="Bills included"
                checked={!!filters.billsIncluded}
                onChange={(v) => patch({ billsIncluded: v })}
              />
              <CheckPill
                label="No deposit"
                checked={!!filters.noDeposit}
                onChange={(v) => patch({ noDeposit: v })}
              />
            </div>
          </div>
        </details>

        {/* 2. Room & Property */}
        <details open className="group rounded-xl border border-slate-200/80 bg-slate-50/60 p-2.5">
          <summary className="flex cursor-pointer list-none items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-600">
            <span>Room &amp; Property</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400 transition group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-2.5 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <CheckPill
                label="Rooms in shares"
                checked={!!filters.showRooms}
                onChange={(v) => patch({ showRooms: v })}
              />
              <CheckPill
                label="1-beds / Studios"
                checked={!!filters.showOneBeds}
                onChange={(v) => patch({ showOneBeds: v })}
              />
              <CheckPill
                label="Buddy-ups"
                checked={!!filters.showBuddyUps}
                onChange={(v) => patch({ showBuddyUps: v })}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Room size</span>
                <select
                  value={filters.roomType ?? ''}
                  onChange={(e) =>
                    patch({ roomType: e.target.value as SpareRoomFilters['roomType'] })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">Any</option>
                  <option value="double">Double</option>
                  <option value="single">Single</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Furnished</span>
                <select
                  value={filters.furnished ?? ''}
                  onChange={(e) =>
                    patch({ furnished: e.target.value as SpareRoomFilters['furnished'] })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">Any</option>
                  <option value="Y">Furnished</option>
                  <option value="N">Unfurnished</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Min rooms</span>
                <select
                  value={filters.minBeds ?? 0}
                  onChange={(e) =>
                    patch({ minBeds: Number(e.target.value) || undefined })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value={0}>Any</option>
                  {[1, 2, 3, 4, 5].map((b) => (
                    <option key={b} value={b}>
                      {b}+
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Max rooms</span>
                <select
                  value={filters.maxBeds ?? 0}
                  onChange={(e) =>
                    patch({ maxBeds: Number(e.target.value) || undefined })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value={0}>Any</option>
                  {[1, 2, 3, 4, 5, 6].map((b) => (
                    <option key={b} value={b}>
                      ≤{b}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Max mates</span>
                <select
                  value={filters.maxFlatmates ?? 0}
                  onChange={(e) =>
                    patch({ maxFlatmates: Number(e.target.value) || undefined })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value={0}>Any</option>
                  {[1, 2, 3, 4, 5].map((m) => (
                    <option key={m} value={m}>
                      ≤{m}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <CheckPill
                label="En-suite only"
                checked={!!filters.ensuite}
                onChange={(v) => patch({ ensuite: v })}
              />
            </div>

            <label className="block">
              <span className="text-[10px] font-semibold text-slate-500">Keyword</span>
              <input
                type="search"
                placeholder="e.g. balcony, garden, desk…"
                value={filters.keyword ?? ''}
                onChange={(e) => patch({ keyword: e.target.value })}
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </label>
          </div>
        </details>

        {/* 3. Stay & Availability */}
        <details className="group rounded-xl border border-slate-200/80 bg-slate-50/60 p-2.5">
          <summary className="flex cursor-pointer list-none items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-600">
            <span>Stay &amp; Availability</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400 transition group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-2.5 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Min term (mo)</span>
                <select
                  value={filters.minTermMonths ?? 0}
                  onChange={(e) =>
                    patch({ minTermMonths: Number(e.target.value) || undefined })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value={0}>No min</option>
                  {[1, 2, 3, 4, 5, 6, 9, 12].map((m) => (
                    <option key={m} value={m}>
                      {m} month{m > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Max term (mo)</span>
                <select
                  value={filters.maxTermMonths ?? 0}
                  onChange={(e) =>
                    patch({ maxTermMonths: Number(e.target.value) || undefined })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value={0}>No max</option>
                  {[1, 2, 3, 4, 5, 6, 9, 12].map((m) => (
                    <option key={m} value={m}>
                      {m} month{m > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block">
              <span className="text-[10px] font-semibold text-slate-500">Days available</span>
              <select
                value={filters.daysAvailable ?? ''}
                onChange={(e) =>
                  patch({ daysAvailable: e.target.value as SpareRoomFilters['daysAvailable'] })
                }
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                <option value="">Any</option>
                <option value="7 days a week">7 days a week</option>
                <option value="Mon to Fri only">Mon to Fri only</option>
                <option value="Weekends only">Weekends only</option>
              </select>
            </label>

            <CheckPill
              label="Short lets considered"
              checked={!!filters.shortLets}
              onChange={(v) => patch({ shortLets: v })}
            />
          </div>
        </details>

        {/* 4. Amenities & Ad */}
        <details className="group rounded-xl border border-slate-200/80 bg-slate-50/60 p-2.5">
          <summary className="flex cursor-pointer list-none items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-600">
            <span>Amenities &amp; Ad</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400 transition group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-2.5 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <CheckPill
                label="Shared living room"
                checked={!!filters.livingRoom}
                onChange={(v) => patch({ livingRoom: v })}
              />
              <CheckPill
                label="Parking"
                checked={!!filters.parking}
                onChange={(v) => patch({ parking: v })}
              />
              <CheckPill
                label="Disabled access"
                checked={!!filters.disabledAccess}
                onChange={(v) => patch({ disabledAccess: v })}
              />
              <CheckPill
                label="Photos only"
                checked={!!filters.photosOnly}
                onChange={(v) => patch({ photosOnly: v })}
              />
              <CheckPill
                label="Free to contact"
                checked={!!filters.freeToContact}
                onChange={(v) => patch({ freeToContact: v })}
              />
            </div>

            <label className="block">
              <span className="text-[10px] font-semibold text-slate-500">Posted by</span>
              <select
                value={filters.postedBy ?? ''}
                onChange={(e) =>
                  patch({ postedBy: e.target.value as SpareRoomFilters['postedBy'] })
                }
                className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                <option value="">Anyone</option>
                <option value="flatmates">Current flatmates</option>
                <option value="private_landlords">Private landlords</option>
                <option value="live_in">Live-in landlord</option>
                <option value="live_out">Live-out landlord</option>
              </select>
            </label>
          </div>
        </details>

        {/* 5. Household & Preferences */}
        <details className="group rounded-xl border border-slate-200/80 bg-slate-50/60 p-2.5">
          <summary className="flex cursor-pointer list-none items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-600">
            <span>Household &amp; Preferences</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400 transition group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-2.5 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Rooms for</span>
                <select
                  value={filters.roomsFor ?? ''}
                  onChange={(e) =>
                    patch({ roomsFor: e.target.value as SpareRoomFilters['roomsFor'] })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">Anyone</option>
                  <option value="females">Females</option>
                  <option value="males">Males</option>
                  <option value="couples">Couples</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Occupation</span>
                <select
                  value={filters.shareType ?? ''}
                  onChange={(e) =>
                    patch({ shareType: e.target.value as SpareRoomFilters['shareType'] })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">Any</option>
                  <option value="P">Professionals</option>
                  <option value="S">Students</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Household gender</span>
                <select
                  value={filters.genderFilter ?? ''}
                  onChange={(e) =>
                    patch({ genderFilter: e.target.value as SpareRoomFilters['genderFilter'] })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">Any</option>
                  <option value="mixed">Mixed</option>
                  <option value="females">Females only</option>
                  <option value="males">Males only</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Smoking</span>
                <select
                  value={filters.smoking ?? ''}
                  onChange={(e) =>
                    patch({ smoking: e.target.value as SpareRoomFilters['smoking'] })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">Don&apos;t mind</option>
                  <option value="N">Non-smoking</option>
                  <option value="Y">Smoking OK</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Min age</span>
                <input
                  type="number"
                  min={18}
                  max={99}
                  placeholder="Any"
                  value={filters.minAge || ''}
                  onChange={(e) =>
                    patch({ minAge: e.target.value ? Number(e.target.value) : undefined })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold text-slate-500">Max age</span>
                <input
                  type="number"
                  min={18}
                  max={99}
                  placeholder="Any"
                  value={filters.maxAge || ''}
                  onChange={(e) =>
                    patch({ maxAge: e.target.value ? Number(e.target.value) : undefined })
                  }
                  className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <CheckPill
                label="Pets allowed"
                checked={!!filters.petsAllowed}
                onChange={(v) => patch({ petsAllowed: v })}
              />
              <CheckPill
                label="No couples"
                checked={!!filters.excludeCouples}
                onChange={(v) => patch({ excludeCouples: v })}
              />
              <CheckPill
                label="Vegetarian"
                checked={!!filters.vegetarians}
                onChange={(v) => patch({ vegetarians: v })}
              />
              <CheckPill
                label="LGBT+ share"
                checked={!!filters.gayShare}
                onChange={(v) => patch({ gayShare: v })}
              />
            </div>
          </div>
        </details>
      </div>

      {/* Footer Actions & Live Sync Progress */}
      <div className="border-t border-slate-200/80 bg-slate-50/70 px-4 py-3">
        {isRunning && syncStatus && (
          <div className="mb-2.5 rounded-xl border border-teal-200 bg-teal-50/80 p-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-teal-900">
              <span className="inline-flex items-center gap-1.5">
                <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                {syncStatus.mode === 'london' ? 'Full London Sync' : 'Wide Radius Sync'}
                {syncStatus.currentArea ? ` · ${syncStatus.currentArea}` : ''}
              </span>
              <span className="font-mono tabular-nums">
                {syncStatus.areasDone}/{syncStatus.areasTotal}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-teal-200/80">
              <div
                className="h-full rounded-full bg-teal-700 transition-all duration-300"
                style={{ width: `${Math.max(4, pct)}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[10px] text-teal-800">
              <span className="font-mono tabular-nums">
                +{syncStatus.newSaved} new · {syncStatus.touchedExisting} cached
              </span>
              <button
                type="button"
                onClick={onStopSync}
                className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
              >
                <Square className="h-2.5 w-2.5 fill-rose-600" aria-hidden="true" />
                Stop
              </button>
            </div>
          </div>
        )}

        {!isRunning && syncStatus?.finishedAt && (
          <p className="mb-2 text-[10px] font-medium text-slate-600">
            Last sync ({syncStatus.mode}): <strong>+{syncStatus.newSaved}</strong> new,{' '}
            <strong>{syncStatus.touchedExisting}</strong> refreshed
            {syncStatus.markedGone > 0 ? `, ${syncStatus.markedGone} marked gone` : ''}.
          </p>
        )}

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!isBackendLive || isRunning}
            onClick={onStartRadiusSync}
            title="Scan every reachable Tube/rail stop in your active search space (1-mile radius per stop)"
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-2.5 py-2 text-[11px] font-semibold text-white shadow-xs transition hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-50"
          >
            <Radar className="h-3.5 w-3.5" aria-hidden="true" />
            Sync Radius
          </button>

          <button
            type="button"
            disabled={!isBackendLive || isRunning}
            onClick={onStartLondonSync}
            title="Background crawl across all ~95 London postcodes into SQLite (skips cached IDs, tracks New/Gone/Price drops)"
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-semibold text-slate-800 shadow-2xs transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-50"
          >
            <Database className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
            Sync London
          </button>

          <button
            type="button"
            disabled={isRunning || activeCount === 0}
            onClick={onResetFilters}
            title="Reset all SpareRoom filters"
            aria-label="Reset all SpareRoom filters"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
