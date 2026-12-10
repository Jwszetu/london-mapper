import { useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Heart,
  Home,
  Link2,
  LogOut,
  Plus,
  Shield,
  TrainFront,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  ListingGroup,
  SavedFilterPreset,
  SavedListing,
} from '../services/apiClient';

interface UserProfileMenuProps {
  user: AuthUser;
  mapperPresets: SavedFilterPreset[];
  spareroomPresets: SavedFilterPreset[];
  coupledPresets: SavedFilterPreset[];
  activeMapperPresetId: string | null;
  activeSpareRoomPresetId: string | null;
  activeCoupledPresetId: string | null;
  groups: ListingGroup[];
  savedListings: SavedListing[];
  selectedGroupId?: string;
  onApplyMapperPreset: (preset: SavedFilterPreset) => void;
  onApplySpareRoomPreset: (preset: SavedFilterPreset) => void;
  onApplyCoupledPreset: (preset: SavedFilterPreset) => void;
  onCreateCoupledPreset: (name: string, mapperPreset: SavedFilterPreset, spareroomPreset: SavedFilterPreset) => void;
  onDeletePreset: (id: string) => void;
  onSelectGroup: (groupId: string | undefined) => void;
  onCreateGroup: (name: string, color: string) => void;
  onDeleteGroup: (id: string) => void;
  onOpenAdmin?: () => void;
  onLogout: () => void;
  inline?: boolean;
}

const GROUP_COLORS = ['#e11d48', '#d97706', '#2563eb', '#7c3aed', '#059669', '#0891b2'];

export function UserProfileMenu({
  user,
  mapperPresets,
  spareroomPresets,
  coupledPresets,
  activeMapperPresetId,
  activeSpareRoomPresetId,
  activeCoupledPresetId,
  groups,
  savedListings,
  selectedGroupId,
  onApplyMapperPreset,
  onApplySpareRoomPreset,
  onApplyCoupledPreset,
  onCreateCoupledPreset,
  onDeletePreset,
  onSelectGroup,
  onCreateGroup,
  onDeleteGroup,
  onOpenAdmin,
  onLogout,
  inline = false,
}: UserProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const [coupling, setCoupling] = useState(false);
  const [coupleName, setCoupleName] = useState('');
  const [pickMapperId, setPickMapperId] = useState('');
  const [pickSpareRoomId, setPickSpareRoomId] = useState('');

  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState(GROUP_COLORS[3]);

  const savedCountByGroup = new Map<string, number>();
  for (const s of savedListings) {
    savedCountByGroup.set(s.groupId, (savedCountByGroup.get(s.groupId) ?? 0) + 1);
  }

  const mapperById = new Map(mapperPresets.map((p) => [p.id, p]));
  const spareroomById = new Map(spareroomPresets.map((p) => [p.id, p]));
  const canCouple = mapperPresets.length > 0 && spareroomPresets.length > 0;

  return (
    <div
      className={
        inline
          ? 'relative flex shrink-0 flex-col items-end'
          : 'pointer-events-auto absolute right-4 top-4 z-20 flex flex-col items-end'
      }
    >
      {/* Clickable User Pill */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`flex items-center gap-2 rounded-control border border-line bg-surface py-1 pl-1.5 pr-3 transition hover:border-line-strong hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent ${
          inline ? 'shadow-surface' : 'shadow-floating'
        }`}
      >
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-accent text-xs font-bold uppercase text-accent-ink">
          {user.displayName.slice(0, 1)}
        </span>
        <span className="max-w-28 truncate text-xs font-semibold text-ink">
          {user.displayName}
        </span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
        )}
      </button>

      {/* Expandable Profile Panel */}
      {open && (
        <section
          aria-label="User profile, saved filters, and listing groups"
          className={`flex max-h-[calc(100vh-5rem)] w-[min(calc(100vw-2rem),21.5rem)] flex-col overflow-hidden rounded-panel border border-line bg-surface shadow-popover ${
            inline ? 'absolute right-0 top-full z-50 mt-2' : 'mt-2'
          }`}
        >
          {/* User Header */}
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-xs font-bold text-ink">{user.displayName}</p>
                {user.isAdmin ? (
                  <span className="rounded-pin bg-accent-soft px-1.5 py-0.25 text-[9px] font-bold uppercase tracking-wide text-accent">
                    Admin
                  </span>
                ) : user.isOperator ? (
                  <span className="rounded-pin bg-accent-soft px-1.5 py-0.25 text-[9px] font-bold uppercase tracking-wide text-accent">
                    Operator
                  </span>
                ) : null}
              </div>
              <p className="truncate text-[11px] text-ink-muted">{user.email}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {(user.isAdmin || user.isOperator) && onOpenAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenAdmin();
                  }}
                  className="inline-flex items-center gap-1 rounded-control bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink transition hover:bg-accent-hover"
                >
                  <Shield className="h-3 w-3" aria-hidden="true" />
                  {user.isAdmin ? 'Admin' : 'Panel'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onLogout();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
              >
                <LogOut className="h-3 w-3" aria-hidden="true" />
                Sign out
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 py-3 text-xs">
            {/* 1. Coupled Views (London Mapper + SpareRoom one-click combos) */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  <Link2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  Coupled Views
                </span>
                {canCouple && (
                  <button
                    type="button"
                    onClick={() => {
                      setCoupling((v) => !v);
                      if (!pickMapperId && mapperPresets[0]) setPickMapperId(mapperPresets[0].id);
                      if (!pickSpareRoomId && spareroomPresets[0]) setPickSpareRoomId(spareroomPresets[0].id);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-accent-border bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent hover:bg-accent/15"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    Couple
                  </button>
                )}
              </div>

              {coupledPresets.length > 0 ? (
                <div className="space-y-1.5">
                  {coupledPresets.map((c) => {
                    const active = activeCoupledPresetId === c.id;
                    const linkedMapper = c.mapperFilterId ? mapperById.get(c.mapperFilterId) : undefined;
                    const linkedSR = c.spareroomFilterId ? spareroomById.get(c.spareroomFilterId) : undefined;
                    return (
                      <div key={c.id} className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onApplyCoupledPreset(c)}
                          className={`flex min-w-0 flex-1 flex-col rounded-xl border px-2.5 py-2 text-left transition ${
                            active
                              ? 'border-accent bg-accent text-accent-ink shadow-surface'
                              : 'border-line bg-canvas text-ink hover:border-accent-border hover:bg-accent-soft/60'
                          }`}
                        >
                          <span className="truncate text-[11px] font-bold">{c.name}</span>
                          {(linkedMapper || linkedSR) && (
                            <span
                              className={`mt-0.5 flex flex-wrap items-center gap-1 text-[10px] ${
                                active ? 'text-accent-ink/80' : 'text-ink-muted'
                              }`}
                            >
                              {linkedMapper && <span>{linkedMapper.name}</span>}
                              {linkedMapper && linkedSR && <span>+</span>}
                              {linkedSR && <span>{linkedSR.name}</span>}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePreset(c.id)}
                          aria-label={`Delete coupled view ${c.name}`}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-slate-200 px-2.5 py-2 text-[11px] text-slate-400">
                  {canCouple
                    ? 'Couple a London Mapper preset with a SpareRoom preset to switch both in one click.'
                    : 'Save at least one London Mapper filter and one SpareRoom filter to couple them.'}
                </p>
              )}

              {coupling && canCouple && (
                <form
                  className="mt-2 space-y-2 rounded-panel border border-accent-border bg-accent-soft/50 p-2.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const mp = mapperById.get(pickMapperId || mapperPresets[0].id);
                    const sp = spareroomById.get(pickSpareRoomId || spareroomPresets[0].id);
                    if (!mp || !sp) return;
                    const finalName = coupleName.trim() || `${mp.name} + ${sp.name}`;
                    onCreateCoupledPreset(finalName, mp, sp);
                    setCoupleName('');
                    setCoupling(false);
                  }}
                >
                  <div className="space-y-1.5">
                    <label className="block text-[10px] font-semibold text-slate-600">
                      London Mapper filter
                      <select
                        value={pickMapperId || mapperPresets[0]?.id || ''}
                        onChange={(e) => setPickMapperId(e.target.value)}
                        className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900"
                      >
                        {mapperPresets.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-[10px] font-semibold text-slate-600">
                      SpareRoom filter
                      <select
                        value={pickSpareRoomId || spareroomPresets[0]?.id || ''}
                        onChange={(e) => setPickSpareRoomId(e.target.value)}
                        className="mt-0.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900"
                      >
                        {spareroomPresets.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <input
                      type="text"
                      value={coupleName}
                      onChange={(e) => setCoupleName(e.target.value)}
                      placeholder="View name (optional)"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400"
                    />
                  </div>
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCoupling(false)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="rounded-control bg-accent px-2.5 py-1 text-[10px] font-semibold text-accent-ink hover:bg-accent-hover"
                    >
                      Save view
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* 2. Saved Filters (London Mapper + SpareRoom) */}
            <div className="space-y-2 border-t border-slate-200/70 pt-3">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                <Bookmark className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                Saved Filters
              </span>

              {/* London Mapper presets */}
              <div>
                <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                  <TrainFront className="h-3 w-3 text-accent" aria-hidden="true" />
                  London Mapper ({mapperPresets.length})
                </p>
                {mapperPresets.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {mapperPresets.map((p) => {
                      const active = activeMapperPresetId === p.id;
                      return (
                        <div key={p.id} className="inline-flex items-center">
                          <button
                            type="button"
                            onClick={() => onApplyMapperPreset(p)}
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
                              active
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {p.name}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeletePreset(p.id)}
                            aria-label={`Delete London Mapper preset ${p.name}`}
                            className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                          >
                            <X className="h-2.5 w-2.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[10px] text-slate-400">No London Mapper presets saved yet.</p>
                )}
              </div>

              {/* SpareRoom presets */}
              <div>
                <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                  <Home className="h-3 w-3 text-accent" aria-hidden="true" />
                  SpareRoom ({spareroomPresets.length})
                </p>
                {spareroomPresets.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {spareroomPresets.map((p) => {
                      const active = activeSpareRoomPresetId === p.id;
                      return (
                        <div key={p.id} className="inline-flex items-center">
                          <button
                            type="button"
                            onClick={() => onApplySpareRoomPreset(p)}
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
                              active
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {p.name}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeletePreset(p.id)}
                            aria-label={`Delete SpareRoom preset ${p.name}`}
                            className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                          >
                            <X className="h-2.5 w-2.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[10px] text-slate-400">No SpareRoom presets saved yet.</p>
                )}
              </div>
            </div>

            {/* 3. Listing Groups */}
            <div className="border-t border-slate-200/70 pt-3">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  <Heart className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
                  Listing Groups ({groups.length})
                </span>
                <button
                  type="button"
                  onClick={() => setAddingGroup((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Group
                </button>
              </div>

              <div className="space-y-1">
                {groups.map((g) => {
                  const count = savedCountByGroup.get(g.id) ?? 0;
                  const active = selectedGroupId === g.id;
                  return (
                    <div key={g.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onSelectGroup(active ? undefined : g.id)}
                        className={`flex min-w-0 flex-1 items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-semibold transition ${
                          active
                            ? 'text-white shadow-2xs'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                        style={
                          active
                            ? { backgroundColor: g.color, borderColor: g.color }
                            : undefined
                        }
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: active ? '#ffffff' : g.color }}
                            aria-hidden="true"
                          />
                          <span className="truncate">{g.name}</span>
                        </span>
                        <span className="font-mono text-[10px] opacity-80">{count}</span>
                      </button>
                      {groups.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteGroup(g.id)}
                          aria-label={`Delete group ${g.name}`}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {addingGroup && (
                <form
                  className="mt-2 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2"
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
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900"
                    />
                    <button
                      type="submit"
                      className="rounded-control bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:bg-accent-hover"
                    >
                      Add
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-slate-500">Pin color:</span>
                    {GROUP_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Color ${c}`}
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
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
