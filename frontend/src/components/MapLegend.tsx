import { Eye, EyeOff } from 'lucide-react';
import { BAND_PALETTE } from '../utils/isochroneBands';
import type { IsochroneBandProperties } from '../types/transit';

interface MapLegendProps {
  bands: IsochroneBandProperties[];
  hiddenBandIndices: Set<number>;
  rightOffsetPx?: number;
  onToggleBand: (bandIndex: number) => void;
  onShowAllBands: () => void;
}

export function MapLegend({
  bands,
  hiddenBandIndices,
  rightOffsetPx = 0,
  onToggleBand,
  onShowAllBands,
}: MapLegendProps) {
  if (bands.length === 0) return null;

  const sorted = [...bands].sort((a, b) => a.bandIndex - b.bandIndex);
  const hasHidden = sorted.some((b) => hiddenBandIndices.has(b.bandIndex));

  return (
    <aside
      aria-label="Map travel time key"
      style={{ right: `${56 + rightOffsetPx}px` }}
      className="pointer-events-auto absolute bottom-11 z-20 min-w-40 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-lg transition-[right] duration-200"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
          Travel Time Key
        </span>
        {hasHidden && (
          <button
            type="button"
            onClick={onShowAllBands}
            className="text-[10px] font-semibold text-teal-700 hover:underline focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            Show all
          </button>
        )}
      </div>

      <ul className="space-y-0.5">
        {sorted.map((band) => {
          const spec = BAND_PALETTE[band.bandIndex % BAND_PALETTE.length];
          const isHidden = hiddenBandIndices.has(band.bandIndex);
          return (
            <li key={band.bandIndex}>
              <button
                type="button"
                aria-pressed={!isHidden}
                onClick={() => onToggleBand(band.bandIndex)}
                className={`flex min-h-6 w-full items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-left text-[11px] transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
                  isHidden
                    ? 'text-slate-400 hover:bg-slate-100/80'
                    : 'text-slate-700 hover:bg-slate-100/80'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span
                    className={`h-3 w-4 shrink-0 rounded-xs border transition ${
                      isHidden ? 'opacity-25' : ''
                    }`}
                    style={{
                      backgroundColor: spec.cssFill,
                      borderColor: spec.cssBorder,
                    }}
                    aria-hidden="true"
                  />
                  <span className={`font-mono tabular-nums ${isHidden ? 'line-through' : ''}`}>
                    {band.label}
                  </span>
                </span>
                {isHidden ? (
                  <EyeOff className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                ) : (
                  <Eye className="h-3 w-3 shrink-0 text-slate-400 opacity-60" aria-hidden="true" />
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-2 space-y-1 border-t border-slate-200/80 pt-2 text-[10px] text-slate-600">
        <div className="flex items-center gap-2 px-1">
          <span
            className="h-2.5 w-2.5 rounded-full border-2 border-white bg-teal-700 ring-1 ring-teal-700"
            aria-hidden="true"
          />
          <span>Destination</span>
        </div>
        <div className="flex items-center gap-2 px-1">
          <span
            className="h-2.5 w-2.5 rounded-full border border-teal-700 bg-amber-500"
            aria-hidden="true"
          />
          <span>Selected station</span>
        </div>
      </div>
    </aside>
  );
}
