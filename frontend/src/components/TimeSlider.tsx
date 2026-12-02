import { useEffect, useId, useRef } from 'react';
import { Pause, Play } from 'lucide-react';

interface TimeSliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  isPlaying: boolean;
  onChange: (minutes: number) => void;
  onTogglePlay: () => void;
}

const PRESETS = [15, 30, 45, 60];
const TICK_MARKS = [5, 15, 30, 45, 60, 75];

export function TimeSlider({
  value,
  min = 5,
  max = 75,
  step = 1,
  isPlaying,
  onChange,
  onTogglePlay,
}: TimeSliderProps) {
  const inputId = useId();
  const sliderRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = sliderRef.current;
    if (!el) return;
    el.style.setProperty('--attr-min', String(min));
    el.style.setProperty('--attr-max', String(max));
    el.style.setProperty('--control-value', String(value));
  }, [value, min, max]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Max Travel Time
        </label>
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm font-bold tabular-nums text-teal-800">
            {value} min
          </span>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause time growth animation' : 'Play time growth animation'}
            className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 shadow-xs transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          >
            {isPlaying ? (
              <>
                <Pause className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Pause
              </>
            ) : (
              <>
                <Play className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Grow
              </>
            )}
          </button>
        </div>
      </div>

      <div>
        <input
          ref={sliderRef}
          id={inputId}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-valuetext={`${value} minutes`}
          onChange={(e) => onChange(Number(e.target.value))}
          className="time-slider"
        />

        {/* Tick graduations */}
        <div className="-mt-1 flex items-center justify-between px-0.5 font-mono text-[10px] tabular-nums text-slate-400">
          {TICK_MARKS.map((tick) => (
            <button
              key={tick}
              type="button"
              onClick={() => onChange(tick)}
              className={`rounded px-0.5 transition hover:text-teal-700 focus-visible:outline-2 focus-visible:outline-teal-700 ${
                value === tick ? 'font-bold text-teal-700' : ''
              }`}
            >
              {tick}m
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-1.5">
        {PRESETS.map((preset) => {
          const active = value === preset;
          return (
            <button
              key={preset}
              type="button"
              onClick={() => onChange(preset)}
              className={`min-h-7 flex-1 rounded-md px-2 py-1 font-mono text-xs font-medium tabular-nums transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                active
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
              }`}
            >
              {preset}m
            </button>
          );
        })}
      </div>
    </div>
  );
}
