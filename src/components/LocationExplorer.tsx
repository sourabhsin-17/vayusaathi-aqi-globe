import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Columns2, Compass, Globe2, LocateFixed, MapPin } from 'lucide-react';
import { ALL_MONITORED_CITIES } from '../lib/aqiCities';
import {
  buildFallbackCoordinateLocation,
  resolveExactLocationFromCoords,
} from '../lib/geolocationService';
import { ErrorBoundary } from './ErrorBoundary';
import { InteractiveMapPanel } from './InteractiveMapPanel';
import type { AirQualitySnapshot, IndianLocation, Language } from '../types/vayu';

const LazyInteractiveGlobe = lazy(() =>
  import('./InteractiveGlobe').then((mod) => ({ default: mod.InteractiveGlobe }))
);

interface LocationExplorerProps {
  selectedLocation: IndianLocation;
  snapshot: AirQualitySnapshot | null;
  onSelectLocation: (loc: IndianLocation) => void;
  lang: Language;
  defaultMode?: 'split' | 'map' | 'globe';
}

type ExplorerMode = 'split' | 'map' | 'globe';

const AIRSHED_SHOWCASE: Array<{
  cityId: string;
  tagEn: string;
  tagHi: string;
}> = [
  { cityId: 'in-delhi', tagEn: 'Gangetic Basin · Delhi', tagHi: 'गंगा बेसिन · दिल्ली' },
  { cityId: 'in-chennai', tagEn: 'Coastal Breeze · Chennai', tagHi: 'तटीय हवा · चेन्नई' },
  { cityId: 'gl-zurich', tagEn: 'Alpine Clean · Zurich', tagHi: 'आल्प्स · ज्यूरिख' },
  { cityId: 'gl-london', tagEn: 'Atlantic Hub · London', tagHi: 'लंदन' },
  { cityId: 'gl-tokyo', tagEn: 'Pacific Bay · Tokyo', tagHi: 'टोक्यो' },
  { cityId: 'gl-san-francisco', tagEn: 'Bay Breeze · San Francisco', tagHi: 'सैन फ्रांसिस्को' },
];

export function LocationExplorer({
  selectedLocation,
  snapshot,
  onSelectLocation,
  lang,
  defaultMode = 'split',
}: LocationExplorerProps) {
  const [mode, setMode] = useState<ExplorerMode>(defaultMode);
  const [isLocating, setIsLocating] = useState(false);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [globeActivated, setGlobeActivated] = useState(() => defaultMode === 'globe');
  const sectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (globeActivated) return;
    if (mode === 'globe' || typeof IntersectionObserver === 'undefined') {
      setGlobeActivated(true);
      return;
    }
    const el = sectionRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setGlobeActivated(true);
          observer.disconnect();
        }
      },
      { rootMargin: '420px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [globeActivated, mode]);

  const handleDetectGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoStatus(
        lang === 'hi'
          ? 'आपके ब्राउज़र में GPS स्थान उपलब्ध नहीं है। मानचित्र या ग्लोब पर क्लिक करके स्थान चुनें।'
          : 'Browser geolocation is not supported here. Click anywhere on the map or 3D globe to select a spot.'
      );
      return;
    }

    setIsLocating(true);
    setGeoStatus(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        const acc = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : undefined;
        const immediate = buildFallbackCoordinateLocation(lat, lon, lang, acc);
        onSelectLocation(immediate);

        const resolved = await resolveExactLocationFromCoords(lat, lon, lang, acc);
        onSelectLocation(resolved);
        setIsLocating(false);
        setGeoStatus(
          lang === 'hi'
            ? `लाइव GPS स्थान (${resolved.exactAreaLabel ?? resolved.name}) मानचित्र और ग्लोब पर पिन किया गया।`
            : `Live GPS area locked: ${resolved.exactAreaLabel ?? resolved.name}.`
        );
      },
      () => {
        setIsLocating(false);
        setGeoStatus(
          lang === 'hi'
            ? 'GPS अनुमति अस्वीकृत या अनुपलब्ध है। आप मानचित्र या ग्लोब पर कहीं भी क्लिक कर सकते हैं।'
            : 'Location permission denied or unavailable. Click anywhere on the map or spin the 3D globe to choose a location.'
        );
      },
      { enableHighAccuracy: true, timeout: 9000 }
    );
  };

  return (
    <section
      ref={sectionRef}
      id="map-globe"
      aria-labelledby="map-globe-heading"
      className="obsidian-surface rounded-3xl p-5 sm:p-7"
    >
      <div className="flex flex-col gap-4 border-b border-white/10 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            03. {lang === 'hi' ? 'मानचित्र और ग्लोब एक्सप्लोरर' : 'Interactive Spatial Explorer'}
          </p>
          <div className="flex items-center gap-2">
            <Globe2 className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
            <h2
              id="map-globe-heading"
              className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display"
            >
              {lang === 'hi'
                ? 'मानचित्र व 3D पृथ्वी ग्लोब'
                : 'Global Map & 3D Earth Globe'}
            </h2>
          </div>
          <p className="text-xs font-medium text-[#E6EDF7] font-mono-tabular">
            {selectedLocation.name} · {selectedLocation.state} ({selectedLocation.latitude.toFixed(3)}°,{' '}
            {selectedLocation.longitude.toFixed(3)}°)
            {snapshot ? (
              <span className="ml-2 text-[#5DCAA5] font-semibold">
                · US AQI {snapshot.current.usAqi} · PM2.5 {snapshot.current.pm25} µg/m³
              </span>
            ) : null}
          </p>
        </div>

        {/* View Mode Switcher + GPS Trigger */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label={lang === 'hi' ? 'मानचित्र और ग्लोब दृश्य मोड' : 'Map and globe view mode'}
            className="inline-flex items-center rounded-xl border border-white/12 bg-[#0C1322] p-1"
          >
            <button
              type="button"
              onClick={() => setMode('split')}
              aria-pressed={mode === 'split'}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'split'
                  ? 'bg-[#38BDF8] text-[#0C1322]'
                  : 'text-[#9FB0C7] hover:text-[#E6EDF7]'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{lang === 'hi' ? 'दोनों देखें' : 'Split View'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('map')}
              aria-pressed={mode === 'map'}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'map'
                  ? 'bg-[#38BDF8] text-[#0C1322]'
                  : 'text-[#9FB0C7] hover:text-[#E6EDF7]'
              }`}
            >
              <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{lang === 'hi' ? 'मानचित्र' : 'Scrollable Map'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('globe')}
              aria-pressed={mode === 'globe'}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'globe'
                  ? 'bg-[#38BDF8] text-[#0C1322]'
                  : 'text-[#9FB0C7] hover:text-[#E6EDF7]'
              }`}
            >
              <Globe2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{lang === 'hi' ? '3D ग्लोब' : '3D Globe'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleDetectGps}
            disabled={isLocating}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/12 bg-[#0C1322] px-3 py-1.5 text-xs font-semibold text-[#E6EDF7] hover:border-[#38BDF8] hover:bg-[#182947] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <LocateFixed className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
            <span>
              {isLocating
                ? lang === 'hi'
                  ? 'खोज रहा है...'
                  : 'Locating...'
                : lang === 'hi'
                ? 'मेरा स्थान उपयोग करें'
                : 'Use My Location'}
            </span>
          </button>
        </div>
      </div>

      {/* Synced Airshed Flight Comparison Bar */}
      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-white/12 bg-[#0C1322]/80 px-3.5 py-2.5">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#38BDF8] mr-1">
          <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{lang === 'hi' ? 'वायु-क्षेत्र उड़ान तुलना:' : 'Fly & compare airsheds:'}</span>
        </span>
        {AIRSHED_SHOWCASE.map((item) => {
          const city = ALL_MONITORED_CITIES.find((c) => c.id === item.cityId);
          if (!city) return null;
          const active = selectedLocation.id === city.id;
          return (
            <button
              key={city.id}
              type="button"
              onClick={() => onSelectLocation(city)}
              aria-pressed={active}
              className={`min-h-[30px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-[#38BDF8] bg-[#38BDF8] text-[#0C1322] font-semibold'
                  : 'border-white/10 bg-[#101A2C] text-[#E6EDF7] hover:border-[#38BDF8]/60 hover:bg-[#182947]'
              }`}
            >
              {lang === 'hi' ? item.tagHi : item.tagEn}
            </button>
          );
        })}
      </div>

      {geoStatus ? (
        <p
          role="status"
          aria-live="polite"
          className="mt-4 rounded-xl border border-white/12 bg-[#0C1322] px-3.5 py-2 text-xs text-[#E6EDF7]"
        >
          {geoStatus}
        </p>
      ) : null}

      <div
        className={`mt-5 grid grid-cols-1 gap-5 ${
          mode === 'split' ? 'lg:grid-cols-2 lg:items-start' : ''
        }`}
      >
        {mode === 'split' || mode === 'map' ? (
          <div className="min-w-0">
            <InteractiveMapPanel
              selectedLocation={selectedLocation}
              snapshot={snapshot}
              onSelectLocation={onSelectLocation}
              onDetectGps={handleDetectGps}
              isLocating={isLocating}
              lang={lang}
            />
          </div>
        ) : null}

        {mode === 'split' || mode === 'globe' ? (
          <div className="min-w-0">
            {globeActivated ? (
              <ErrorBoundary>
                <Suspense
                  fallback={
                    <div className="flex h-[360px] sm:h-[460px] items-center justify-center rounded-xl border border-white/15 bg-[#070B12] text-xs font-medium text-[#9FB0C7]">
                      {lang === 'hi' ? '3D ग्लोब लोड हो रहा है...' : 'Loading playable 3D Earth globe...'}
                    </div>
                  }
                >
                  <LazyInteractiveGlobe
                    selectedLocation={selectedLocation}
                    snapshot={snapshot}
                    onSelectLocation={onSelectLocation}
                    onDetectGps={handleDetectGps}
                    isLocating={isLocating}
                    lang={lang}
                  />
                </Suspense>
              </ErrorBoundary>
            ) : (
              <div className="flex h-[360px] sm:h-[460px] flex-col items-center justify-center gap-3 rounded-2xl border border-white/15 bg-[#02040d] p-6 text-center">
                <Globe2 className="h-7 w-7 text-[#38BDF8]" aria-hidden="true" />
                <p className="text-xs font-medium text-[#9FB0C7]">
                  {lang === 'hi' ? '3D पृथ्वी ग्लोब तैयार हो रहा है...' : '3D Earth globe ready — scroll here or click below to launch'}
                </p>
                <button
                  type="button"
                  onClick={() => setGlobeActivated(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-[#0C1322] hover:bg-[#7DD3FC]"
                >
                  {lang === 'hi' ? '3D ग्लोब खोलें' : 'Launch 3D Globe'}
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

