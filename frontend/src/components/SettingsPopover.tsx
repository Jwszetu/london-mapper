import { useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import type { UsagePayload } from '../services/apiClient';

interface SettingsPopoverProps {
  useGoogleRoutes: boolean;
  onToggleGoogleRoutes: (enabled: boolean) => void;
  usage: UsagePayload | null;
}

export function SettingsPopover({
  useGoogleRoutes,
  onToggleGoogleRoutes,
  usage,
}: SettingsPopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const hasKey = usage?.hasGoogleKey ?? false;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Routing settings"
        title="Routing settings"
        className={`inline-flex min-h-7 min-w-7 items-center justify-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
          open || useGoogleRoutes
            ? 'border-teal-300 bg-teal-50 text-teal-800'
            : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800'
        }`}
      >
        <Settings className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute right-0 top-9 z-50 w-72 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xl">
          <div className="mb-2.5 text-xs font-bold text-slate-900">Routing Settings</div>

          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  Enable Google Routes API
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                  Off by default (uses free TfL + Valhalla + OSM). Turn on to use Google Routes for
                  station-to-address route details.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={useGoogleRoutes && hasKey}
                disabled={!hasKey}
                onClick={() => onToggleGoogleRoutes(!useGoogleRoutes)}
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:opacity-40 ${
                  useGoogleRoutes && hasKey ? 'bg-teal-700' : 'bg-slate-200'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition ${
                    useGoogleRoutes && hasKey ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {usage && (
              <div className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600">
                <div className="flex items-center justify-between">
                  <span>Google Key:</span>
                  <span className={hasKey ? 'font-semibold text-emerald-700' : 'text-slate-400'}>
                    {hasKey ? 'Configured in .env' : 'Not configured'}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between">
                  <span>Monthly Quota ({usage.month}):</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-800">
                    {usage.used.toLocaleString()} / {usage.limit.toLocaleString()}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
