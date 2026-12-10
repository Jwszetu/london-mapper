import { useEffect, useId, useRef } from 'react';

interface ChangesSliderProps {
  /** 0 = Direct, 1 = Max 1 change, 2 = Max 2 changes, 3 = Any (3+) */
  value: number;
  onChange: (value: number) => void;
}

const CHANGE_OPTIONS = [
  { value: 0, shortLabel: 'Direct', description: 'Direct only (0 changes)' },
  { value: 1, shortLabel: '1', description: 'Up to 1 change' },
  { value: 2, shortLabel: '2', description: 'Up to 2 changes' },
  { value: 3, shortLabel: 'Any', description: 'Any number of changes' },
];

export function ChangesSlider({ value, onChange }: ChangesSliderProps) {
  const inputId = useId();
  const sliderRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = sliderRef.current;
    if (!el) return;
    el.style.setProperty('--attr-min', '0');
    el.style.setProperty('--attr-max', '3');
    el.style.setProperty('--control-value', String(value));
  }, [value]);

  const currentOption = CHANGE_OPTIONS[value] ?? CHANGE_OPTIONS[3];

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="text-[11px] font-semibold uppercase tracking-wider text-ink-subtle"
        >
          Max Changes
        </label>
        <span className="font-mono text-xs font-bold tabular-nums text-accent">
          {value === 0 ? 'Direct only' : value >= 3 ? 'Any (3+)' : `Up to ${value}`}
        </span>
      </div>

      <input
        ref={sliderRef}
        id={inputId}
        type="range"
        min={0}
        max={3}
        step={1}
        value={value}
        aria-valuetext={currentOption.description}
        onChange={(e) => onChange(Number(e.target.value))}
        className="time-slider"
      />

      <div className="flex items-center justify-between gap-1.5">
        {CHANGE_OPTIONS.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={`min-h-7 flex-1 rounded-control px-2 py-1 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                active
                  ? 'bg-accent text-accent-ink shadow-surface'
                  : 'bg-surface-subtle text-ink-muted hover:text-ink'
              }`}
            >
              {opt.shortLabel}
            </button>
          );
        })}
      </div>
    </div>
  );
}
