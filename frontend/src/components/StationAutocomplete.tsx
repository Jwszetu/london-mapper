import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Building2, MapPin, Search, X } from 'lucide-react';
import { fetchGeocode } from '../services/apiClient';
import type { GeocodeResult } from '../services/apiClient';
import type { Station, TransitLine } from '../types/transit';

interface StationAutocompleteProps {
  stations: Station[];
  lineById: Map<string, TransitLine>;
  selectedLabel: string;
  selectedStationId: string;
  isBackendLive: boolean;
  compact?: boolean;
  onSelectStation: (station: Station) => void;
  onSelectAddress: (addr: GeocodeResult) => void;
}

type OptionItem =
  | { kind: 'station'; station: Station }
  | { kind: 'address'; address: GeocodeResult };

export function StationAutocomplete({
  stations,
  lineById,
  selectedLabel,
  selectedStationId,
  isBackendLive,
  compact = false,
  onSelectStation,
  onSelectAddress,
}: StationAutocompleteProps) {
  const inputId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState(selectedLabel);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [addressResults, setAddressResults] = useState<GeocodeResult[]>([]);

  useEffect(() => {
    setQuery(selectedLabel);
  }, [selectedLabel]);

  useEffect(() => {
    function handleOutside(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, []);

  // Debounced free address/postcode search (Postcodes.io + Photon OSM) via Go backend
  useEffect(() => {
    const trimmed = query.trim();
    if (!isOpen || !isBackendLive || trimmed.length < 3 || trimmed === selectedLabel) {
      setAddressResults([]);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetchGeocode(trimmed, controller.signal)
        .then((res) => setAddressResults(res))
        .catch(() => {});
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, isOpen, isBackendLive, selectedLabel]);

  const options = useMemo<OptionItem[]>(() => {
    const raw = query === selectedLabel && !isOpen ? '' : query;
    const q = raw.trim().toLowerCase();

    const matchedStations = (!q
      ? stations.slice(0, 10)
      : stations
          .filter(
            (s) =>
              s.name.toLowerCase().includes(q) ||
              (s.area && s.area.toLowerCase().includes(q)) ||
              (s.outwardCode && s.outwardCode.toLowerCase().includes(q))
          )
          .slice(0, 7)
    ).map<OptionItem>((station) => ({ kind: 'station', station }));

    const matchedAddresses = addressResults
      .slice(0, 5)
      .map<OptionItem>((address) => ({ kind: 'address', address }));

    return [...matchedStations, ...matchedAddresses];
  }, [query, selectedLabel, isOpen, stations, addressResults]);

  function selectOption(opt: OptionItem) {
    if (opt.kind === 'station') {
      onSelectStation(opt.station);
      setQuery(opt.station.name);
    } else {
      onSelectAddress(opt.address);
      setQuery(opt.address.label);
    }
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
      setActiveIndex((prev) => (prev + 1) % Math.max(1, options.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + Math.max(1, options.length)) % Math.max(1, options.length));
    } else if (e.key === 'Enter' && options[activeIndex]) {
      e.preventDefault();
      selectOption(options[activeIndex]);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
      setQuery(selectedLabel);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      {!compact && (
        <label
          htmlFor={inputId}
          className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-ink-subtle"
        >
          Destination (Station, Address, or Postcode)
        </label>
      )}

      <div className="relative flex items-center">
        <Search
          className="pointer-events-none absolute left-3 h-4 w-4 text-ink-subtle"
          aria-hidden="true"
        />
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-label={compact ? 'Destination station, address, or postcode' : undefined}
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-activedescendant={
            isOpen && options[activeIndex] ? `${listboxId}-${activeIndex}` : undefined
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
          placeholder={compact ? 'Destination station, postcode, or address...' : "e.g. King's Cross, EC2N 4AG, 100 Bishopsgate..."}
          className={`w-full rounded-control border border-line bg-surface pl-9 pr-8 font-medium text-ink shadow-surface transition placeholder:text-ink-subtle focus:border-accent focus:outline-2 focus:outline-accent/20 ${
            compact ? 'h-9 py-1.5 text-xs' : 'min-h-10 py-2 text-sm'
          }`}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear destination search"
            onClick={() => {
              setQuery('');
              setIsOpen(true);
              setActiveIndex(0);
            }}
            className="absolute right-2 inline-flex min-h-6 min-w-6 items-center justify-center rounded-control text-ink-subtle hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {isOpen && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="London stations and addresses"
          className="absolute z-50 mt-1.5 max-h-64 w-full overflow-y-auto rounded-panel border border-line bg-surface p-1 shadow-popover"
        >
          {options.length === 0 ? (
            <li className="px-3 py-2.5 text-xs text-ink-muted">
              No matching stations or London addresses found.
            </li>
          ) : (
            options.map((opt, index) => {
              const isHighlighted = index === activeIndex;
              if (opt.kind === 'station') {
                const station = opt.station;
                const isSelected = station.id === selectedStationId;
                return (
                  <li
                    key={`st-${station.id}`}
                    id={`${listboxId}-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectOption(opt);
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-control px-2.5 py-2 text-left text-sm transition ${
                      isHighlighted ? 'bg-accent-soft text-ink' : 'text-ink hover:bg-canvas'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate font-medium">
                        <MapPin
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isSelected ? 'text-accent' : 'text-ink-subtle'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{station.name}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 pl-5 text-[11px] text-ink-muted">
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
                        const line = lineById.get(lineId);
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
              }

              const addr = opt.address;
              return (
                <li
                  key={`addr-${addr.label}-${addr.lat}`}
                  id={`${listboxId}-${index}`}
                  role="option"
                  aria-selected={false}
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectOption(opt);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-control px-2.5 py-2 text-left text-sm transition ${
                    isHighlighted ? 'bg-accent-soft text-ink' : 'text-ink hover:bg-canvas'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 truncate font-medium">
                      <Building2 className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                      <span className="truncate">{addr.label}</span>
                    </div>
                    <div className="mt-0.5 pl-5 text-[11px] text-ink-muted">
                      {addr.source === 'postcodes.io' ? 'UK Postcode' : 'London Address (OSM)'}
                    </div>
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
