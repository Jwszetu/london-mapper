import type { ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { ListingCategory } from '../services/apiClient';

export const RIGHT_SIDEBAR_WIDTH_PX = 336;

interface FiltersSidebarProps {
  open: boolean;
  onToggleOpen: (open: boolean) => void;
  mode: ListingCategory;
  activeFilterCount: number;
  children: ReactNode;
}

export function FiltersSidebar({
  open,
  onToggleOpen,
  mode,
  activeFilterCount,
  children,
}: FiltersSidebarProps) {
  if (!open) {
    return (
      <div className="pointer-events-auto absolute right-3 top-3 z-20">
        <button
          type="button"
          onClick={() => onToggleOpen(true)}
          aria-expanded={false}
          aria-label="Open filters sidebar"
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 shadow-lg transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <SlidersHorizontal
            className={`h-3.5 w-3.5 ${
              mode === 'short_stay' ? 'text-indigo-600' : 'text-rose-600'
            }`}
            aria-hidden="true"
          />
          <span>Filters</span>
          {activeFilterCount > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.25 font-mono text-[10px] font-bold text-white ${
                mode === 'short_stay' ? 'bg-indigo-600' : 'bg-teal-700'
              }`}
            >
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="Listing filters"
      style={{ width: `${RIGHT_SIDEBAR_WIDTH_PX}px` }}
      className="pointer-events-auto absolute bottom-0 right-0 top-0 z-20 flex max-w-[calc(100vw-2rem)] flex-col border-l border-slate-200 bg-white shadow-lg"
    >
      {children}
    </aside>
  );
}
