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
          className="text-xs font-semibold uppercase tracking-wider text-slate-500"
        >
          Commute Schedule
        </label>
        <div className="inline-flex rounded-md bg-slate-100 p-0.5 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => onChangeDayType('weekday')}
            className={`min-h-6 rounded px-2 transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
              dayType === 'weekday'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Weekday
          </button>
          <button
            type="button"
            onClick={() => onChangeDayType('weekend')}
            className={`min-h-6 rounded px-2 transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
              dayType === 'weekend'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Weekend
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <div className="grid flex-1 grid-cols-2 rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => handleDirectionClick('Arriving')}
            className={`min-h-8 rounded-md px-2 transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
              direction === 'Arriving'
                ? 'bg-teal-700 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Arrive by
          </button>
          <button
            type="button"
            onClick={() => handleDirectionClick('Departing')}
            className={`min-h-8 rounded-md px-2 transition focus-visible:outline-2 focus-visible:outline-teal-700 ${
              direction === 'Departing'
                ? 'bg-teal-700 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Leave at
          </button>
        </div>

        <div className="relative flex items-center">
          <Clock
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400"
            aria-hidden="true"
          />
          <input
            id={timeInputId}
            type="time"
            value={time}
            onChange={(e) => onChangeTime(e.target.value || '09:00')}
            className="min-h-9 w-28 rounded-lg border border-slate-200 bg-white py-1 pl-7 pr-2 font-mono text-xs font-semibold tabular-nums text-slate-800 shadow-xs focus:border-teal-600 focus:outline-2 focus:outline-teal-600/20"
          />
        </div>
      </div>
    </div>
  );
}
