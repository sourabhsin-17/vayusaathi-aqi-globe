import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, GitCompare, Radio, Search, X } from 'lucide-react';
import { ALL_MONITORED_CITIES } from '../lib/aqiCities';
import {
  fetchBatchCitiesLiveAqi,
  formatFreshnessLabel,
  searchGlobalCities,
  type LiveCityAqiEntry,
} from '../lib/airQualityService';
import { getLocationVisualAsset } from '../lib/cityMedia';
import { CPCB_CATEGORY_STYLES } from '../lib/cpcb';
import type { IndianLocation, Language } from '../types/vayu';

interface CityAqiDirectoryProps {
  selectedLocation: IndianLocation;
  onSelectLocation: (loc: IndianLocation) => void;
  lang: Language;
}

type SortMode = 'relevance' | 'name' | 'aqi_desc' | 'aqi_asc';

function isNearMatch(a: IndianLocation, b: IndianLocation): boolean {
  if (a.id === b.id) return true;
  const sameName = a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
  const nearCoords =
    Math.abs(a.latitude - b.latitude) < 0.25 &&
    Math.abs(a.longitude - b.longitude) < 0.25;
  return sameName && nearCoords;
}

export function CityAqiDirectory({
  selectedLocation,
  onSelectLocation,
  lang,
}: CityAqiDirectoryProps) {
  const [searchText, setSearchText] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('relevance');
  const [readingsById, setReadingsById] = useState<Record<string, LiveCityAqiEntry>>({});
  const [comparedCities, setComparedCities] = useState<IndianLocation[]>([]);
  const [loadingAqi, setLoadingAqi] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [globalLookupResults, setGlobalLookupResults] = useState<IndianLocation[]>([]);
  const [globalLookupLoading, setGlobalLookupLoading] = useState(false);
  const [globalLookupSearched, setGlobalLookupSearched] = useState(false);
  const batchAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const attemptedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => {
      window.clearInterval(timer);
      batchAbortRef.current?.abort();
      searchAbortRef.current?.abort();
    };
  }, []);

  const trimmedQuery = searchText.trim();
  const isQueryActive = trimmedQuery.length > 0;

  // Automatic debounced Open-Meteo global geocoding lookup when typing 2+ characters
  useEffect(() => {
    if (trimmedQuery.length < 2) {
      searchAbortRef.current?.abort();
      setGlobalLookupResults([]);
      setGlobalLookupLoading(false);
      setGlobalLookupSearched(false);
      return;
    }

    const controller = new AbortController();
    searchAbortRef.current = controller;
    const timer = window.setTimeout(async () => {
      setGlobalLookupLoading(true);
      setError(null);
      try {
        const hits = await searchGlobalCities(trimmedQuery, {
          scope: 'all',
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setGlobalLookupResults(hits);
          setGlobalLookupSearched(true);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'City search failed.');
      } finally {
        if (!controller.signal.aborted) {
          setGlobalLookupLoading(false);
        }
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery]);

  const localMatchedCities = useMemo(() => {
    if (!isQueryActive) return [];
    const q = trimmedQuery.toLowerCase();
    const matches = ALL_MONITORED_CITIES.filter(
      (city) =>
        city.name.toLowerCase().includes(q) ||
        city.state.toLowerCase().includes(q) ||
        city.region.toLowerCase().includes(q) ||
        (city.capitalLabel ? city.capitalLabel.toLowerCase().includes(q) : false)
    );

    return [...matches].sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      return aStarts - bStarts || a.name.localeCompare(b.name);
    });
  }, [isQueryActive, trimmedQuery]);

  const matchedCities = useMemo(() => {
    if (!isQueryActive) return [];

    const combined: Array<IndianLocation & { capitalLabel?: string }> = [...localMatchedCities];
    for (const hit of globalLookupResults) {
      if (!combined.some((existing) => isNearMatch(existing, hit))) {
        combined.push(hit);
      }
    }

    const capped = combined.slice(0, 24);
    if (sortMode === 'relevance') {
      return capped;
    }

    const sorted = [...capped];
    if (sortMode === 'name') {
      sorted.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortMode === 'aqi_desc') {
      sorted.sort((a, b) => {
        const ra = readingsById[a.id]?.usAqi ?? -1;
        const rb = readingsById[b.id]?.usAqi ?? -1;
        return rb - ra || a.name.localeCompare(b.name);
      });
    } else if (sortMode === 'aqi_asc') {
      sorted.sort((a, b) => {
        const ra = readingsById[a.id]?.usAqi ?? 9999;
        const rb = readingsById[b.id]?.usAqi ?? 9999;
        return ra - rb || a.name.localeCompare(b.name);
      });
    }
    return sorted;
  }, [isQueryActive, localMatchedCities, globalLookupResults, sortMode, readingsById]);

  const loadStationsBatch = useCallback(
    async (citiesToLoad: IndianLocation[], forceRefresh = false) => {
      if (citiesToLoad.length === 0) return;
      batchAbortRef.current?.abort();
      const controller = new AbortController();
      batchAbortRef.current = controller;

      citiesToLoad.forEach((c) => attemptedIdsRef.current.add(c.id));
      setLoadingAqi(true);
      setError(null);

      try {
        const batch = await fetchBatchCitiesLiveAqi(citiesToLoad, {
          forceRefresh,
          signal: controller.signal,
        });
        if (!controller.signal.aborted && Object.keys(batch).length > 0) {
          setReadingsById((prev) => ({ ...prev, ...batch }));
        }
      } catch (err) {
        citiesToLoad.forEach((c) => attemptedIdsRef.current.delete(c.id));
        if (controller.signal.aborted) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load live AQI for matching cities.'
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoadingAqi(false);
        }
      }
    },
    []
  );

  // Fetch live AQI only for cities matching the user's active search query
  useEffect(() => {
    if (!isQueryActive || matchedCities.length === 0) return;
    const missingCities = matchedCities.filter(
      (c) => !readingsById[c.id] && !attemptedIdsRef.current.has(c.id)
    );
    if (missingCities.length > 0) {
      void loadStationsBatch(missingCities, false);
    }
  }, [isQueryActive, matchedCities, readingsById, loadStationsBatch]);

  const handleRetryAqi = () => {
    matchedCities.forEach((c) => attemptedIdsRef.current.delete(c.id));
    void loadStationsBatch(matchedCities, true);
  };

  const toggleCompareCity = (city: IndianLocation) => {
    setComparedCities((prev) => {
      const exists = prev.some((c) => c.id === city.id);
      if (exists) {
        return prev.filter((c) => c.id !== city.id);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), city];
      }
      return [...prev, city];
    });
  };

  return (
    <section
      id="all-cities"
      aria-labelledby="all-cities-heading"
      className="obsidian-surface rounded-3xl p-5 sm:p-7 space-y-5"
    >
      {/* Section Header */}
      <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            02. {lang === 'hi' ? 'शहर खोज' : 'City Search'}
            {isQueryActive && matchedCities.length > 0 ? (
              <span className="text-[#9FB0C7]">
                {' '}
                · {matchedCities.length} {lang === 'hi' ? 'परिणाम' : 'found'}
              </span>
            ) : null}
          </p>
          <div className="flex items-center gap-2">
            <Radio className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
            <h2
              id="all-cities-heading"
              className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display"
            >
              {lang === 'hi' ? 'किसी भी शहर का लाइव AQI खोजें' : 'Search Any City Live AQI'}
            </h2>
          </div>
        </div>

        {isQueryActive && matchedCities.length > 1 ? (
          <div className="inline-flex items-center gap-1.5 self-start sm:self-auto">
            <ArrowUpDown className="h-3.5 w-3.5 text-[#9FB0C7]" aria-hidden="true" />
            <select
              aria-label="Sort matching cities"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="min-h-[38px] rounded-xl border border-white/12 bg-[#0C1322] px-2.5 text-xs font-medium text-[#E6EDF7]"
            >
              <option value="relevance">
                {lang === 'hi' ? 'सबसे सटीक पहले' : 'Sort: Best Match'}
              </option>
              <option value="name">
                {lang === 'hi' ? 'नाम (A–Z)' : 'Sort: Name (A–Z)'}
              </option>
              <option value="aqi_desc">
                {lang === 'hi' ? 'सबसे अधिक AQI पहले' : 'Sort: Highest AQI'}
              </option>
              <option value="aqi_asc">
                {lang === 'hi' ? 'सबसे साफ हवा पहले' : 'Sort: Cleanest AQI'}
              </option>
            </select>
          </div>
        ) : null}
      </div>

      {/* Focused Search Bar */}
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9FB0C7]"
          aria-hidden="true"
        />
        <input
          id="city-directory-search"
          type="text"
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            if (!e.target.value.trim()) {
              setGlobalLookupResults([]);
              setGlobalLookupSearched(false);
              setError(null);
            }
          }}
          placeholder={
            lang === 'hi'
              ? 'शहर का नाम लिखें (जैसे Delhi, Mumbai, Tokyo, Paris)...'
              : 'Type a city name (e.g. Delhi, Mumbai, Tokyo, Paris)...'
          }
          aria-label={lang === 'hi' ? 'शहर का नाम खोजें' : 'Search city name'}
          className="min-h-[46px] w-full rounded-xl border border-white/15 bg-[#0C1322] pl-10 pr-10 text-sm text-[#E6EDF7] placeholder:text-[#9FB0C7]/70 focus:border-[#38BDF8] focus:bg-[#142138] focus:outline-none"
        />
        {searchText ? (
          <button
            type="button"
            onClick={() => {
              setSearchText('');
              setGlobalLookupResults([]);
              setGlobalLookupSearched(false);
              setError(null);
            }}
            aria-label={lang === 'hi' ? 'खोज साफ़ करें' : 'Clear city search'}
            className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#9FB0C7] hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Explicit Error State with Retry */}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-400/35 bg-rose-500/15 px-4 py-3 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={handleRetryAqi}
            className="font-semibold text-[#38BDF8] underline hover:no-underline"
          >
            {lang === 'hi' ? 'पुनः प्रयास करें' : 'Retry live fetch'}
          </button>
        </div>
      ) : null}

      {/* Search-Driven Results: Hidden until user types a city name */}
      {!isQueryActive ? (
        <p className="rounded-2xl border border-white/10 bg-[#0C1322]/70 px-4 py-5 text-center text-xs text-[#9FB0C7]">
          {lang === 'hi'
            ? 'ऊपर किसी भी शहर या कस्बे का नाम लिखें — मिलान वाले शहर और लाइव AQI तुरंत दिखेंगे।'
            : 'Type any city or town name above to reveal matching cities and live AQI readings.'}
        </p>
      ) : (globalLookupLoading || loadingAqi) && matchedCities.length === 0 ? (
        <p role="status" className="rounded-2xl border border-white/10 bg-[#0C1322]/70 px-4 py-5 text-center text-xs text-[#38BDF8]">
          {lang === 'hi' ? `"${trimmedQuery}" खोजा जा रहा है...` : `Searching for "${trimmedQuery}"...`}
        </p>
      ) : matchedCities.length === 0 ? (
        <p role="status" className="rounded-2xl border border-white/10 bg-[#0C1322]/70 px-4 py-5 text-center text-xs text-[#9FB0C7]">
          {trimmedQuery.length < 2
            ? lang === 'hi'
              ? 'खोजने के लिए कम से कम 2 अक्षर लिखें।'
              : 'Type at least 2 letters to search cities worldwide.'
            : globalLookupSearched
            ? lang === 'hi'
              ? `"${trimmedQuery}" के लिए कोई शहर नहीं मिला। कृपया वर्तनी जांचें।`
              : `No cities found for "${trimmedQuery}". Try another spelling.`
            : lang === 'hi'
            ? `"${trimmedQuery}" खोजा जा रहा है...`
            : `Searching for "${trimmedQuery}"...`}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {matchedCities.map((city) => {
            const reading = readingsById[city.id];
            const isSelected = selectedLocation.id === city.id;
            const isPinnedCompare = comparedCities.some((c) => c.id === city.id);
            const cpcbStyle = reading
              ? CPCB_CATEGORY_STYLES[reading.cpcb.categoryKey]
              : null;
            const cityVisual = getLocationVisualAsset({
              id: city.id,
              name: city.name,
              state: city.state,
              latitude: city.latitude,
              longitude: city.longitude,
            });

            return (
              <div
                key={city.id}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition-all hover:-translate-y-0.5 ${
                  isSelected
                    ? 'border-[#38BDF8] bg-[#182947] text-[#E6EDF7] shadow-[0_0_24px_-8px_rgba(103,232,249,0.35)]'
                    : reading && cpcbStyle
                    ? 'border-white/12 bg-[#142138]/85 hover:border-[#38BDF8]/60'
                    : 'border-white/10 bg-[#0C1322]/80 hover:border-[#38BDF8]/50 hover:bg-[#142138]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectLocation({
                      id: city.id,
                      name: city.name,
                      state: city.state,
                      latitude: city.latitude,
                      longitude: city.longitude,
                    });
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="flex flex-col text-left w-full"
                >
                  <div className="flex items-start justify-between gap-2.5 w-full">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={cityVisual.imageUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 rounded-xl object-cover shrink-0 border border-white/15"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#E6EDF7]">
                          {city.name}
                        </p>
                        <p className="truncate text-xs text-[#9FB0C7]">
                          {city.state}
                        </p>
                        {city.capitalLabel ? (
                          <p className="mt-0.5 truncate font-mono-tabular text-[10px] font-semibold text-[#5DCAA5]">
                            ★ {city.capitalLabel}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    {reading && cpcbStyle ? (
                      <div
                        className={`rounded-xl px-2.5 py-1 text-right shrink-0 border ${
                          isSelected
                            ? 'border-[#38BDF8]/40 bg-[#0C1322] text-[#38BDF8]'
                            : 'border-white/10 bg-[#0C1322] text-[#38BDF8]'
                        }`}
                      >
                        <p className="font-mono-tabular text-base font-extrabold leading-none">
                          {reading.usAqi}
                        </p>
                        <p className="mt-0.5 text-[9px] font-bold uppercase tracking-wider text-[#9FB0C7]">
                          AQI
                        </p>
                      </div>
                    ) : (
                      <span className="text-[11px] font-semibold shrink-0 text-[#38BDF8]">
                        {lang === 'hi' ? 'चुनें →' : 'Inspect →'}
                      </span>
                    )}
                  </div>

                  <div className="mt-3 border-t border-white/10 pt-2.5 text-[11px] w-full">
                    {reading && cpcbStyle ? (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-bold ${
                              isSelected ? 'text-[#5DCAA5]' : cpcbStyle.badgeText
                            }`}
                          >
                            {lang === 'hi' ? reading.cpcb.labelHi : reading.cpcb.labelEn}
                          </span>
                          <span className="font-mono-tabular text-[#E6EDF7]/90">
                            PM2.5: <strong>{reading.pm25}</strong> µg/m³
                          </span>
                        </div>
                        <p className="truncate text-[10px] font-mono-tabular text-[#9FB0C7]">
                          {formatFreshnessLabel(reading.fetchedAtIso, lang, nowMs)}
                        </p>
                      </div>
                    ) : (
                      <p className="truncate text-[#9FB0C7] font-mono-tabular">
                        {loadingAqi
                          ? lang === 'hi'
                            ? 'लाइव AQI लोड हो रहा है...'
                            : 'Loading live AQI...'
                          : `${city.latitude.toFixed(2)}°, ${city.longitude.toFixed(2)}°`}
                      </p>
                    )}
                  </div>
                </button>

                <div className="mt-2.5 flex justify-end border-t border-white/10 pt-2">
                  <button
                    type="button"
                    onClick={() => toggleCompareCity(city)}
                    aria-pressed={isPinnedCompare}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition-colors ${
                      isPinnedCompare
                        ? 'bg-[#38BDF8] text-[#070B12]'
                        : 'border border-white/10 bg-[#0C1322] text-[#9FB0C7] hover:border-[#38BDF8]/50 hover:text-[#E6EDF7]'
                    }`}
                  >
                    <GitCompare className="h-3 w-3" aria-hidden="true" />
                    <span>
                      {isPinnedCompare
                        ? lang === 'hi'
                          ? 'तुलना में जुड़ा'
                          : 'Comparing'
                        : lang === 'hi'
                        ? 'तुलना करें'
                        : 'Compare'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Opt-in Side-by-Side Comparison Strip */}
      {comparedCities.length > 0 ? (
        <div className="rounded-2xl border border-[#38BDF8]/30 bg-[#0C1322]/90 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#38BDF8]">
              <GitCompare className="h-4 w-4" aria-hidden="true" />
              {lang === 'hi'
                ? `चयनित शहर तुलना (${comparedCities.length}/3)`
                : `Side-by-Side City Comparison (${comparedCities.length}/3)`}
            </span>
            <button
              type="button"
              onClick={() => setComparedCities([])}
              className="text-[11px] font-semibold text-[#9FB0C7] hover:text-[#E6EDF7]"
            >
              {lang === 'hi' ? 'साफ़ करें' : 'Clear comparison'}
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {comparedCities.map((c) => {
              const r = readingsById[c.id];
              return (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-[#101A2C] px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 pr-2">
                    <p className="truncate font-semibold text-[#E6EDF7]">{c.name}</p>
                    <p className="truncate text-[10px] text-[#9FB0C7]">{c.state}</p>
                    <p className="mt-1 font-mono-tabular text-[11px] text-[#9FB0C7]">
                      PM2.5: <strong className="text-[#E6EDF7]">{r?.pm25 ?? '—'}</strong> · PM10:{' '}
                      <strong className="text-[#E6EDF7]">{r?.pm10 ?? '—'}</strong>
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono-tabular text-xl font-bold text-[#38BDF8]">
                      {r?.usAqi ?? '—'}
                    </p>
                    <p className="text-[9px] uppercase text-[#9FB0C7]">US AQI</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
