import { useId } from 'react';
import { Clock } from 'lucide-react';

export type CommuteDirection = 'Arriving' | 'Departing';
export type DayType = 'weekday' | 'weekend';

interface CommuteTimeControlProps {
  direction: CommuteDirection;
  time: string; // "HH:MM"
  dayType: DayType;
  onChangeDirection: (dir: CommuteDirection) => void;
  onChangeTime: (time: string) => void;
  onChangeDayType: (day: DayType) => void;
}

export function CommuteTimeControl({
  direction,
  time,
  dayType,
  onChangeDirection,
  onChangeTime,
  onChangeDayType,
}: CommuteTimeControlProps) {
  const timeInputId = useId();

  function handleDirectionClick(next: CommuteDirection) {
    onChangeDirection(next);
    if (next === 'Departing' && time === '09:00') {
      onChangeTime('17:30');
    } else if (next === 'Arriving' && time === '17:30') {
      onChangeTime('09:00');
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={timeInputId}
          className="text-[11px] font-semibold uppercase tracking-wider text-ink-subtle"
        >
          Commute Schedule
        </label>
        <div className="inline-flex rounded-control border border-line bg-surface-subtle p-0.5 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => onChangeDayType('weekday')}
            className={`min-h-6 rounded-[6px] px-2 transition focus-visible:outline-2 focus-visible:outline-accent ${
              dayType === 'weekday'
                ? 'bg-surface text-ink shadow-surface'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Weekday
          </button>
          <button
            type="button"
            onClick={() => onChangeDayType('weekend')}
            className={`min-h-6 rounded-[6px] px-2 transition focus-visible:outline-2 focus-visible:outline-accent ${
              dayType === 'weekend'
                ? 'bg-surface text-ink shadow-surface'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Weekend
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <div className="grid flex-1 grid-cols-2 rounded-control border border-line bg-surface-subtle p-0.5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => handleDirectionClick('Arriving')}
            className={`min-h-8 rounded-[6px] px-2 transition focus-visible:outline-2 focus-visible:outline-accent ${
              direction === 'Arriving'
                ? 'bg-accent text-accent-ink shadow-surface'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Arrive by
          </button>
          <button
            type="button"
            onClick={() => handleDirectionClick('Departing')}
            className={`min-h-8 rounded-[6px] px-2 transition focus-visible:outline-2 focus-visible:outline-accent ${
              direction === 'Departing'
                ? 'bg-accent text-accent-ink shadow-surface'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Leave at
          </button>
        </div>

        <div className="relative flex items-center">
          <Clock
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ink-subtle"
            aria-hidden="true"
          />
          <input
            id={timeInputId}
            type="time"
            value={time}
            onChange={(e) => onChangeTime(e.target.value || '09:00')}
            className="min-h-9 w-28 rounded-control border border-line bg-surface py-1 pl-7 pr-2 font-mono text-xs font-semibold tabular-nums text-ink shadow-surface focus:border-accent focus:outline-2 focus:outline-accent/20"
          />
        </div>
      </div>
    </div>
  );
}
