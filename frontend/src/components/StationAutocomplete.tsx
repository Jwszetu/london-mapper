import { useEffect, useId, useRef, useState } from 'react';
import { MapPin, Search, X } from 'lucide-react';
import { LINE_BY_ID } from '../data/londonTransit';
import { searchStations } from '../services/dummyRouter';
import type { Station } from '../types/transit';

interface StationAutocompleteProps {
  selectedStation: Station;
  onSelectStation: (station: Station) => void;
}

export function StationAutocomplete({
  selectedStation,
  onSelectStation,
}: StationAutocompleteProps) {
  const inputId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState(selectedStation.name);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  // Sync display text when user selects a station by clicking the map
  useEffect(() => {
    setQuery(selectedStation.name);
  }, [selectedStation]);

  // Close dropdown on outside pointer down
  useEffect(() => {
    function handleOutside(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, []);

  const results = searchStations(query === selectedStation.name && !isOpen ? '' : query);

  function selectItem(station: Station) {
    onSelectStation(station);
    setQuery(station.name);
    setIsOpen(false);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setIsOpen(true);
      setActiveIndex(0);
      return;
    }
    if (!isOpen) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(1, results.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + Math.max(1, results.length)) % Math.max(1, results.length));
    } else if (e.key === 'Enter' && results[activeIndex]) {
      e.preventDefault();
      selectItem(results[activeIndex]);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
      setQuery(selectedStation.name);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={inputId}
        className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500"
      >
        Destination Station
      </label>

      <div className="relative flex items-center">
        <Search
          className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400"
          aria-hidden="true"
        />
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-activedescendant={
            isOpen && results[activeIndex] ? `${listboxId}-${results[activeIndex].id}` : undefined
          }
          value={query}
          onFocus={() => {
            setIsOpen(true);
            setActiveIndex(0);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Type station, area, or postcode..."
          className="min-h-10 w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-8 text-sm font-medium text-slate-900 shadow-xs transition placeholder:text-slate-400 focus:border-teal-600 focus:outline-2 focus:outline-teal-600/20"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear station search"
            onClick={() => {
              setQuery('');
              setIsOpen(true);
              setActiveIndex(0);
            }}
            className="absolute right-2 inline-flex min-h-6 min-w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {isOpen && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="London Tube stations"
          className="absolute z-50 mt-1.5 max-h-64 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-xl"
        >
          {results.length === 0 ? (
            <li className="px-3 py-2.5 text-xs text-slate-500">
              No matching stations in current dummy dataset.
            </li>
          ) : (
            results.map((station, index) => {
              const isHighlighted = index === activeIndex;
              const isSelected = station.id === selectedStation.id;
              return (
                <li
                  key={station.id}
                  id={`${listboxId}-${station.id}`}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectItem(station);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm transition ${
                    isHighlighted ? 'bg-teal-50 text-teal-950' : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 truncate font-medium">
                      <MapPin
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected ? 'text-teal-700' : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{station.name}</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 pl-5 text-[11px] text-slate-500">
                      <span>Zone {station.zone}</span>
                      {station.outwardCode && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{station.outwardCode}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {station.lines.slice(0, 4).map((lineId) => {
                      const line = LINE_BY_ID.get(lineId);
                      if (!line) return null;
                      return (
                        <span
                          key={lineId}
                          title={line.name}
                          className="h-2.5 w-2.5 rounded-full ring-1 ring-black/10"
                          style={{ backgroundColor: line.color }}
                        />
                      );
                    })}
                  </div>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
