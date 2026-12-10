import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bookmark,
  ChevronDown,
  Clock,
  LogIn,
  Play,
  Plus,
  Timer,
  X,
} from 'lucide-react';
import { LogoMark } from './LogoMark';
import { ModePillbox } from './ModePillbox';
import { StationAutocomplete } from './StationAutocomplete';
import { TimeSlider } from './TimeSlider';
import { ChangesSlider } from './ChangesSlider';
import { CommuteTimeControl } from './CommuteTimeControl';
import { SettingsPopover } from './SettingsPopover';
import { UserProfileMenu } from './UserProfileMenu';
import type {
  AuthUser,
  GeocodeResult,
  ListingCategory,
  ListingGroup,
  SavedFilterPreset,
  SavedListing,
  UsagePayload,
} from '../services/apiClient';
import type { Station, TransitLine } from '../types/transit';

type OpenPopover = 'time' | 'changes' | 'schedule' | 'presets' | null;

interface TopCommuteBarProps {
  mode: ListingCategory;
  rentalCount: number;
  stayCount: number;
  onChangeMode: (next: ListingCategory) => void;

  stations: Station[];
  lineById: Map<string, TransitLine>;
  selectedLabel: string;
  selectedStationId: string;
  isBackendLive: boolean;
  onSelectStation: (station: Station) => void;
  onSelectAddress: (addr: GeocodeResult) => void;

  maxMinutes: number;
  isPlaying: boolean;
  onChangeMaxMinutes: (m: number) => void;
  onTogglePlay: () => void;

  maxChanges: number;
  onChangeMaxChanges: (c: number) => void;

  commuteDirection: 'Arriving' | 'Departing';
  commuteTime: string;
  dayType: 'weekday' | 'weekend';
  onChangeDirection: (dir: 'Arriving' | 'Departing') => void;
  onChangeTime: (t: string) => void;
  onChangeDayType: (d: 'weekday' | 'weekend') => void;

  useGoogleRoutes: boolean;
  onToggleGoogleRoutes: (enabled: boolean) => void;
  usage: UsagePayload | null;

  currentUser: AuthUser | null;
  mapperPresets: SavedFilterPreset[];
  spareroomPresets: SavedFilterPreset[];
  coupledPresets: SavedFilterPreset[];
  activeMapperPresetId: string | null;
  activeSpareRoomPresetId: string | null;
  activeCoupledPresetId: string | null;
  groups: ListingGroup[];
  savedListings: SavedListing[];
  selectedGroupId?: string;
  onSaveMapperPreset: (name: string) => Promise<void> | void;
  onApplyMapperPreset: (preset: SavedFilterPreset) => void;
  onApplySpareRoomPreset: (preset: SavedFilterPreset) => void;
  onApplyCoupledPreset: (preset: SavedFilterPreset) => void;
  onCreateCoupledPreset: (
    name: string,
    mapperPreset: SavedFilterPreset,
    spareroomPreset: SavedFilterPreset
  ) => void;
  onDeletePreset: (id: string) => void;
  onSelectGroup: (groupId: string | undefined) => void;
  onCreateGroup: (name: string, color: string) => void;
  onDeleteGroup: (id: string) => void;
  onOpenAuth: (reason?: string) => void;
  onOpenAdmin?: () => void;
  onLogout: () => void;
}

function formatChangesPill(maxChanges: number): string {
  if (maxChanges === 0) return 'Direct';
  if (maxChanges >= 3) return 'Any chg';
  return `≤ ${maxChanges} chg`;
}

export function TopCommuteBar({
  mode,
  rentalCount,
  stayCount,
  onChangeMode,
  stations,
  lineById,
  selectedLabel,
  selectedStationId,
  isBackendLive,
  onSelectStation,
  onSelectAddress,
  maxMinutes,
  isPlaying,
  onChangeMaxMinutes,
  onTogglePlay,
  maxChanges,
  onChangeMaxChanges,
  commuteDirection,
  commuteTime,
  dayType,
  onChangeDirection,
  onChangeTime,
  onChangeDayType,
  useGoogleRoutes,
  onToggleGoogleRoutes,
  usage,
  currentUser,
  mapperPresets,
  spareroomPresets,
  coupledPresets,
  activeMapperPresetId,
  activeSpareRoomPresetId,
  activeCoupledPresetId,
  groups,
  savedListings,
  selectedGroupId,
  onSaveMapperPreset,
  onApplyMapperPreset,
  onApplySpareRoomPreset,
  onApplyCoupledPreset,
  onCreateCoupledPreset,
  onDeletePreset,
  onSelectGroup,
  onCreateGroup,
  onDeleteGroup,
  onOpenAuth,
  onOpenAdmin,
  onLogout,
}: TopCommuteBarProps) {
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const popoversRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openPopover) return;
    function handleOutside(e: PointerEvent) {
      if (popoversRef.current && !popoversRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpenPopover(null);
      }
    }
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openPopover]);

  const togglePopover = (key: Exclude<OpenPopover, null>) => {
    setOpenPopover((prev) => (prev === key ? null : key));
  };

  const activePreset = mapperPresets.find((p) => p.id === activeMapperPresetId);

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center gap-2.5 border-b border-line bg-surface px-3 shadow-surface">
      {/* Brand */}
      <div className="flex shrink-0 items-center gap-2 pr-1">
        <LogoMark className="h-7 w-7 shrink-0 shadow-surface" />
        <div className="hidden leading-tight xl:block">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-bold tracking-tight text-ink">
              London Mapper
            </span>
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isBackendLive ? 'bg-signal-new' : 'bg-signal-warn'
              }`}
              title={isBackendLive ? 'Connected to live backend' : 'Local demo mode'}
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      {/* Mode Switcher */}
      <ModePillbox
        mode={mode}
        rentalCount={rentalCount}
        stayCount={stayCount}
        compact
        onChangeMode={onChangeMode}
      />

      <div className="h-6 w-px shrink-0 bg-line" aria-hidden="true" />

      {/* Destination Autocomplete */}
      <div className="min-w-[200px] max-w-[300px] flex-1">
        <StationAutocomplete
          stations={stations}
          lineById={lineById}
          selectedLabel={selectedLabel}
          selectedStationId={selectedStationId}
          isBackendLive={isBackendLive}
          compact
          onSelectStation={onSelectStation}
          onSelectAddress={onSelectAddress}
        />
      </div>

      {/* Commute Controls Popover Triggers (button-revealed disclosure panels) */}
      <div ref={popoversRef} className="flex shrink-0 items-center gap-1.5">
        {/* Max Travel Time */}
        <div className="relative">
          <button
            type="button"
            aria-expanded={openPopover === 'time'}
            onClick={() => togglePopover('time')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-control border px-2.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent ${
              openPopover === 'time' || isPlaying
                ? 'border-accent-border bg-accent-soft text-accent'
                : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-canvas'
            }`}
          >
            {isPlaying ? (
              <Play className="h-3.5 w-3.5 fill-accent text-accent" aria-hidden="true" />
            ) : (
              <Timer className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            )}
            <span className="font-mono tabular-nums">{maxMinutes}m</span>
            <ChevronDown className="h-3 w-3 text-ink-subtle" aria-hidden="true" />
          </button>

          {openPopover === 'time' && (
            <div className="absolute left-0 top-full z-50 mt-2 w-72 rounded-panel border border-line bg-surface p-3.5 shadow-popover">
              <TimeSlider
                value={maxMinutes}
                isPlaying={isPlaying}
                onChange={onChangeMaxMinutes}
                onTogglePlay={onTogglePlay}
              />
            </div>
          )}
        </div>

        {/* Max Changes */}
        <div className="relative">
          <button
            type="button"
            aria-expanded={openPopover === 'changes'}
            onClick={() => togglePopover('changes')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-control border px-2.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent ${
              openPopover === 'changes'
                ? 'border-accent-border bg-accent-soft text-accent'
                : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-canvas'
            }`}
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
            <span>{formatChangesPill(maxChanges)}</span>
            <ChevronDown className="h-3 w-3 text-ink-subtle" aria-hidden="true" />
          </button>

          {openPopover === 'changes' && (
            <div className="absolute left-0 top-full z-50 mt-2 w-72 rounded-panel border border-line bg-surface p-3.5 shadow-popover">
              <ChangesSlider value={maxChanges} onChange={onChangeMaxChanges} />
            </div>
          )}
        </div>

        {/* Schedule (Arriving / Departing + Time + Day) */}
        <div className="relative">
          <button
            type="button"
            aria-expanded={openPopover === 'schedule'}
            onClick={() => togglePopover('schedule')}
            className={`inline-flex h-9 items-center gap-1.5 rounded-control border px-2.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent ${
              openPopover === 'schedule'
                ? 'border-accent-border bg-accent-soft text-accent'
                : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-canvas'
            }`}
          >
            <Clock className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
            <span className="hidden sm:inline">
              {commuteDirection === 'Arriving' ? 'Arr' : 'Dep'}
            </span>
            <span className="font-mono tabular-nums">{commuteTime}</span>
            <span className="hidden text-[10px] font-medium text-ink-subtle lg:inline">
              {dayType === 'weekday' ? 'Wkday' : 'Wkend'}
            </span>
            <ChevronDown className="h-3 w-3 text-ink-subtle" aria-hidden="true" />
          </button>

          {openPopover === 'schedule' && (
            <div className="absolute right-0 top-full z-50 mt-2 w-80 space-y-3 rounded-panel border border-line bg-surface p-3.5 shadow-popover">
              <CommuteTimeControl
                direction={commuteDirection}
                time={commuteTime}
                dayType={dayType}
                onChangeDirection={onChangeDirection}
                onChangeTime={onChangeTime}
                onChangeDayType={onChangeDayType}
              />
              {usage && (
                <div className="flex items-center justify-between rounded-control bg-canvas px-2.5 py-1.5 text-[10px] text-ink-muted">
                  <span>
                    Street Shapes (Valhalla):{' '}
                    <strong className={usage.valhallaHealthy ? 'text-signal-new' : 'text-ink-subtle'}>
                      {usage.valhallaHealthy ? 'OSM Streets Active' : 'Grid Fallback'}
                    </strong>
                  </span>
                  {typeof usage.cachedStreetIsochrones === 'number' &&
                    usage.cachedStreetIsochrones > 0 && (
                      <span className="font-mono tabular-nums text-ink-subtle">
                        {usage.cachedStreetIsochrones} cached
                      </span>
                    )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Saved Commute Presets */}
        {isBackendLive && (
          <div className="relative">
            <button
              type="button"
              aria-expanded={openPopover === 'presets'}
              onClick={() => togglePopover('presets')}
              className={`inline-flex h-9 items-center gap-1.5 rounded-control border px-2.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-accent ${
                openPopover === 'presets' || activePreset
                  ? 'border-accent-border bg-accent-soft text-accent'
                  : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-canvas'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span className="max-w-24 truncate">
                {activePreset ? activePreset.name : 'Presets'}
              </span>
              {mapperPresets.length > 0 && !activePreset && (
                <span className="rounded-pin bg-surface-subtle px-1.5 font-mono text-[10px] text-ink-muted">
                  {mapperPresets.length}
                </span>
              )}
              <ChevronDown className="h-3 w-3 text-ink-subtle" aria-hidden="true" />
            </button>

            {openPopover === 'presets' && (
              <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-panel border border-line bg-surface p-3 shadow-popover">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink">Saved Commute Presets</span>
                  {currentUser ? (
                    <button
                      type="button"
                      onClick={() => setAddingPreset((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-control border border-line bg-surface px-2 py-0.5 text-[10px] font-semibold text-ink-muted transition hover:border-line-strong hover:bg-canvas hover:text-ink"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      Save current
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenPopover(null);
                        onOpenAuth('Sign in to save named London Mapper commute filters.');
                      }}
                      className="text-[11px] font-semibold text-accent hover:underline"
                    >
                      Sign in
                    </button>
                  )}
                </div>

                {currentUser && mapperPresets.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {mapperPresets.map((preset) => {
                      const isActive = activeMapperPresetId === preset.id;
                      return (
                        <div key={preset.id} className="inline-flex items-center">
                          <button
                            type="button"
                            onClick={() => {
                              onApplyMapperPreset(preset);
                              setOpenPopover(null);
                            }}
                            className={`inline-flex items-center rounded-pin border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                              isActive
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-canvas'
                            }`}
                          >
                            {preset.name}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeletePreset(preset.id)}
                            aria-label={`Delete saved commute filter ${preset.name}`}
                            className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-ink-subtle hover:bg-surface-subtle hover:text-ink"
                          >
                            <X className="h-2.5 w-2.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {currentUser && mapperPresets.length === 0 && !addingPreset && (
                  <p className="mt-2 text-[11px] text-ink-subtle">
                    Save your destination &amp; travel-time presets here to reuse or pair with rental filters.
                  </p>
                )}

                {addingPreset && currentUser && (
                  <form
                    className="mt-2.5 flex items-center gap-1.5 border-t border-line pt-2.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = newPresetName.trim();
                      if (!trimmed) return;
                      void onSaveMapperPreset(trimmed);
                      setNewPresetName('');
                      setAddingPreset(false);
                    }}
                  >
                    <input
                      type="text"
                      value={newPresetName}
                      onChange={(e) => setNewPresetName(e.target.value)}
                      placeholder="e.g. King's Cross 30m"
                      className="min-w-0 flex-1 rounded-control border border-line bg-surface px-2 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-control bg-accent px-2.5 py-1 text-xs font-semibold text-accent-ink hover:bg-accent-hover"
                    >
                      Save
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right Cluster: Settings + User Profile / Sign in */}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <SettingsPopover
          useGoogleRoutes={useGoogleRoutes}
          onToggleGoogleRoutes={onToggleGoogleRoutes}
          usage={usage}
        />

        {isBackendLive &&
          (currentUser ? (
            <UserProfileMenu
              user={currentUser}
              mapperPresets={mapperPresets}
              spareroomPresets={spareroomPresets}
              coupledPresets={coupledPresets}
              activeMapperPresetId={activeMapperPresetId}
              activeSpareRoomPresetId={activeSpareRoomPresetId}
              activeCoupledPresetId={activeCoupledPresetId}
              groups={groups}
              savedListings={savedListings}
              selectedGroupId={selectedGroupId}
              onApplyMapperPreset={onApplyMapperPreset}
              onApplySpareRoomPreset={onApplySpareRoomPreset}
              onApplyCoupledPreset={onApplyCoupledPreset}
              onCreateCoupledPreset={onCreateCoupledPreset}
              onDeletePreset={onDeletePreset}
              onSelectGroup={onSelectGroup}
              onCreateGroup={onCreateGroup}
              onDeleteGroup={onDeleteGroup}
              onOpenAdmin={onOpenAdmin}
              onLogout={onLogout}
              inline
            />
          ) : (
            <button
              type="button"
              onClick={() => onOpenAuth()}
              className="inline-flex h-9 items-center gap-1.5 rounded-control border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-surface transition hover:border-line-strong hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent"
            >
              <LogIn className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              Sign in
            </button>
          ))}
      </div>
    </header>
  );
}
