import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, TrainFront } from 'lucide-react';
import { LINE_BY_ID, STATION_BY_ID } from './data/londonTransit';
import { computeReverseReachability } from './services/dummyRouter';
import { StationAutocomplete } from './components/StationAutocomplete';
import { TimeSlider } from './components/TimeSlider';
import { ChangesSlider } from './components/ChangesSlider';
import { LondonMap } from './components/LondonMap';
import type { Station } from './types/transit';

const DEFAULT_STATION_ID = 'kings-cross';

export default function App() {
  const [destinationId, setDestinationId] = useState<string>(DEFAULT_STATION_ID);
  const [maxMinutes, setMaxMinutes] = useState<number>(30);
  const [maxChanges, setMaxChanges] = useState<number>(3);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hoveredStationId, setHoveredStationId] = useState<string | null>(null);
  const [showSearchList, setShowSearchList] = useState<boolean>(true);
  const [copiedCodes, setCopiedCodes] = useState<boolean>(false);

  const selectedStation = STATION_BY_ID.get(destinationId)!;

  // Animate time growing outward from 10m -> 60m
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setMaxMinutes((prev) => {
        if (prev >= 60) return 10;
        return prev + 5;
      });
    }, 650);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  const isochrone = useMemo(
    () =>
      computeReverseReachability({
        destinationStationId: destinationId,
        maxMinutes,
        maxChanges: maxChanges >= 3 ? undefined : maxChanges,
      }),
    [destinationId, maxMinutes, maxChanges]
  );

  function handleSelectStation(station: Station) {
    setDestinationId(station.id);
    setHoveredStationId(null);
  }

  async function handleCopyPostcodes() {
    const codes = isochrone.searchAreas.outwardCodes.map((c) => c.code).join(', ');
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes);
      setCopiedCodes(true);
      window.setTimeout(() => setCopiedCodes(false), 1800);
    } catch {
      // Clipboard may be restricted in non-HTTPS contexts
    }
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-100">
      <main className="h-full w-full" aria-label="London reverse commute map">
        <LondonMap
          isochrone={isochrone}
          hoveredStationId={hoveredStationId}
          onHoverStation={setHoveredStationId}
          onSelectDestination={handleSelectStation}
        />
      </main>

      {/* Top-Left Control HUD */}
      <aside
        aria-label="Commute search controls"
        className="pointer-events-auto absolute left-4 top-4 z-20 flex max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-sm flex-col rounded-2xl border border-slate-200/90 bg-white/92 shadow-xl backdrop-blur-md"
      >
        <div className="border-b border-slate-200/80 px-4 pb-3.5 pt-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-teal-700 text-white shadow-xs">
                <TrainFront className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-slate-900">
                  London Mapper
                </h1>
                <p className="text-[11px] text-slate-500">
                  Reverse Tube reachability · Dummy data
                </p>
              </div>
            </div>
            <span className="rounded-full bg-teal-50 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-teal-800">
              {isochrone.reachableStations.length} stations
            </span>
          </div>
        </div>

        <div className="space-y-4 px-4 py-3.5">
          <StationAutocomplete
            selectedStation={selectedStation}
            onSelectStation={handleSelectStation}
          />

          <TimeSlider
            value={maxMinutes}
            isPlaying={isPlaying}
            onChange={(m) => {
              setIsPlaying(false);
              setMaxMinutes(m);
            }}
            onTogglePlay={() => setIsPlaying((p) => !p)}
          />

          <ChangesSlider value={maxChanges} onChange={setMaxChanges} />
        </div>

        {/* Collapsible "Where to Search" Summary */}
        <div className="flex min-h-0 flex-1 flex-col border-t border-slate-200/80">
          <button
            type="button"
            aria-expanded={showSearchList}
            onClick={() => setShowSearchList((v) => !v)}
            className="flex min-h-10 w-full items-center justify-between px-4 py-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-600 hover:bg-slate-50/80 focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            <span>Where to Search ({isochrone.searchAreas.outwardCodes.length} postcodes)</span>
            {showSearchList ? (
              <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
            )}
          </button>

          {showSearchList && (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3.5">
              {/* Postcodes */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-500">
                    Outward Postcodes
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyPostcodes}
                    className="inline-flex min-h-6 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-teal-700 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"
                  >
                    {copiedCodes ? (
                      <>
                        <Check className="h-3 w-3" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy all
                      </>
                    )}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {isochrone.searchAreas.outwardCodes.slice(0, 14).map((item) => (
                    <span
                      key={item.code}
                      title={`Fastest: ${item.minMinutes} min`}
                      className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700"
                    >
                      {item.code}
                    </span>
                  ))}
                  {isochrone.searchAreas.outwardCodes.length > 14 && (
                    <span className="px-1 py-0.5 text-[11px] text-slate-400">
                      +{isochrone.searchAreas.outwardCodes.length - 14} more
                    </span>
                  )}
                </div>
              </div>

              {/* Reachable Stations List */}
              <div>
                <span className="mb-1.5 block text-[11px] font-medium text-slate-500">
                  Stations within {maxMinutes} min (hover to trace, click to pivot)
                </span>
                <ul className="space-y-1">
                  {isochrone.reachableStations
                    .filter((r) => r.station.id !== selectedStation.id)
                    .slice(0, 20)
                    .map((r) => (
                      <li key={r.station.id}>
                        <button
                          type="button"
                          onMouseEnter={() => setHoveredStationId(r.station.id)}
                          onMouseLeave={() => setHoveredStationId(null)}
                          onClick={() => handleSelectStation(r.station)}
                          className="flex min-h-8 w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-xs transition hover:bg-teal-50/70 focus-visible:outline-2 focus-visible:outline-teal-700"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="flex shrink-0 items-center gap-0.5">
                              {r.station.lines.slice(0, 3).map((lineId) => {
                                const line = LINE_BY_ID.get(lineId);
                                if (!line) return null;
                                return (
                                  <span
                                    key={lineId}
                                    className="h-2 w-2 rounded-full"
                                    style={{ backgroundColor: line.color }}
                                  />
                                );
                              })}
                            </span>
                            <span className="truncate font-medium text-slate-800">
                              {r.station.name}
                            </span>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-teal-800">
                            {r.totalMinutes}m
                          </span>
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Polite live region for screen reader updates */}
      <div className="visually-hidden" aria-live="polite">
        {selectedStation.name}, {maxMinutes} minutes: {isochrone.reachableStations.length} stations
        reachable across {isochrone.searchAreas.outwardCodes.length} postcode districts.
      </div>
    </div>
  );
}
