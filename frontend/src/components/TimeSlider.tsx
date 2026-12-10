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
        <label htmlFor={inputId} className="text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">
          Max Travel Time
        </label>
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm font-bold tabular-nums text-accent">
            {value} min
          </span>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause time growth animation' : 'Play time growth animation'}
            className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-control border border-line bg-surface px-2 py-1 text-xs font-medium text-ink shadow-surface transition hover:border-line-strong hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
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
        <div className="-mt-1 flex items-center justify-between px-0.5 font-mono text-[10px] tabular-nums text-ink-subtle">
          {TICK_MARKS.map((tick) => (
            <button
              key={tick}
              type="button"
              onClick={() => onChange(tick)}
              className={`rounded px-0.5 transition hover:text-accent focus-visible:outline-2 focus-visible:outline-accent ${
                value === tick ? 'font-bold text-accent' : ''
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
              className={`min-h-7 flex-1 rounded-control px-2 py-1 font-mono text-xs font-semibold tabular-nums transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                active
                  ? 'bg-accent text-accent-ink shadow-surface'
                  : 'bg-surface-subtle text-ink-muted hover:text-ink'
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
