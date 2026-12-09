import { useId } from 'react';
import { BedDouble, Home } from 'lucide-react';
import type { ListingCategory } from '../services/apiClient';

interface ModePillboxProps {
  mode: ListingCategory;
  rentalCount?: number;
  stayCount?: number;
  onChangeMode: (next: ListingCategory) => void;
}

const OPTIONS: {
  value: ListingCategory;
  label: string;
  Icon: typeof Home;
}[] = [
  { value: 'rental', label: 'Rentals', Icon: Home },
  { value: 'short_stay', label: 'Short Stays', Icon: BedDouble },
];

export function ModePillbox({
  mode,
  rentalCount,
  stayCount,
  onChangeMode,
}: ModePillboxProps) {
  const groupName = useId();

  return (
    <fieldset className="pointer-events-auto flex shrink-0 items-center rounded-2xl border border-slate-200/90 bg-white/95 p-1 shadow-lg backdrop-blur-md">
      <legend className="sr-only">Accommodation mode</legend>
      <div className="grid w-full grid-cols-2 gap-1">
        {OPTIONS.map(({ value, label, Icon }) => {
          const inputId = `${groupName}-${value}`;
          const active = mode === value;
          const count = value === 'rental' ? rentalCount : stayCount;
          return (
            <div key={value} className="relative">
              <input
                id={inputId}
                type="radio"
                name={groupName}
                value={value}
                checked={active}
                onChange={() => onChangeMode(value)}
                className="peer sr-only"
              />
              <label
                htmlFor={inputId}
                className={`flex min-h-8 cursor-pointer select-none items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-teal-700 ${
                  active
                    ? value === 'short_stay'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100/90 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
                {typeof count === 'number' && count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.25 font-mono text-[10px] font-semibold tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
