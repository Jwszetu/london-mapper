import { useId } from 'react';
import { BedDouble, Home } from 'lucide-react';
import type { ListingCategory } from '../services/apiClient';

interface ModePillboxProps {
  mode: ListingCategory;
  rentalCount?: number;
  stayCount?: number;
  compact?: boolean;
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
  compact = false,
  onChangeMode,
}: ModePillboxProps) {
  const groupName = useId();

  return (
    <fieldset
      className={
        compact
          ? 'flex shrink-0 items-center rounded-control border border-line bg-surface-subtle p-0.5'
          : 'pointer-events-auto flex shrink-0 items-center rounded-panel border border-line bg-surface p-1 shadow-floating'
      }
    >
      <legend className="sr-only">Accommodation mode</legend>
      <div className={compact ? 'flex items-center gap-0.5' : 'grid w-full grid-cols-2 gap-1'}>
        {OPTIONS.map(({ value, label, Icon }) => {
          const inputId = `${groupName}-${value}`;
          const active = mode === value;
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
                className={`flex cursor-pointer select-none items-center justify-center gap-1.5 font-semibold whitespace-nowrap transition peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent ${
                  compact
                    ? 'min-h-7.5 rounded-[6px] px-2.5 py-1 text-[11px]'
                    : 'min-h-8 rounded-control px-3 py-1.5 text-xs'
                } ${
                  active
                    ? 'bg-accent text-accent-ink shadow-surface'
                    : 'text-ink-muted hover:bg-surface/70 hover:text-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
