import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Columns2, Globe2, LocateFixed, MapPin, Radar } from 'lucide-react';
import {
  buildFallbackCoordinateLocation,
  resolveExactLocationFromCoords,
} from '../lib/geolocationService';
import { ErrorBoundary } from './ErrorBoundary';
import { HyperlocalHeatmapPanel } from './HyperlocalHeatmapPanel';
import { InteractiveMapPanel } from './InteractiveMapPanel';
import type {
  AirQualitySnapshot,
  CommunityReport,
  FireHotspot,
  IndianLocation,
  Language,
} from '../types/vayu';

const LazyInteractiveGlobe = lazy(() =>
  import('./InteractiveGlobe').then((mod) => ({ default: mod.InteractiveGlobe }))
);

interface LocationExplorerProps {
  selectedLocation: IndianLocation;
  snapshot: AirQualitySnapshot | null;
  hotspots?: FireHotspot[];
  reports?: CommunityReport[];
  onSelectLocation: (loc: IndianLocation) => void;
  lang: Language;
  defaultMode?: 'split' | 'map' | 'globe';
}

type ExplorerMode = 'split' | 'map' | 'globe';
type MapEngine = 'heatmap' | 'google';

export function LocationExplorer({
  selectedLocation,
  snapshot,
  hotspots = [],
  reports = [],
  onSelectLocation,
  lang,
  defaultMode = 'split',
}: LocationExplorerProps) {
  const hasGoogleKey = Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY);
  const [mode, setMode] = useState<ExplorerMode>(defaultMode);
  const [mapEngine, setMapEngine] = useState<MapEngine>('heatmap');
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
            03. {lang === 'hi' ? 'हाइपरलोकल हीटमैप और 3D ग्लोब' : 'Hyperlocal Heatmap & 3D Earth Globe'}
          </p>
          <div className="flex items-center gap-2">
            <Globe2 className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
            <h2
              id="map-globe-heading"
              className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display"
            >
              {lang === 'hi' ? 'प्रदूषण हीटमैप व 3D पृथ्वी ग्लोब' : 'Hyperlocal Pollution Map & 3D Earth Globe'}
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
                mode === 'split' ? 'bg-[#38BDF8] text-[#0C1322]' : 'text-[#9FB0C7] hover:text-[#E6EDF7]'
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
                mode === 'map' ? 'bg-[#38BDF8] text-[#0C1322]' : 'text-[#9FB0C7] hover:text-[#E6EDF7]'
              }`}
            >
              <Radar className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{lang === 'hi' ? 'हीटमैप' : 'Heatmap'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('globe')}
              aria-pressed={mode === 'globe'}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'globe' ? 'bg-[#38BDF8] text-[#0C1322]' : 'text-[#9FB0C7] hover:text-[#E6EDF7]'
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
                ? 'मेरा स्थान'
                : 'Use My Location'}
            </span>
          </button>
        </div>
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

      <div className={`mt-5 grid grid-cols-1 gap-5 ${mode === 'split' ? 'lg:grid-cols-2 lg:items-start' : ''}`}>
        {mode === 'split' || mode === 'map' ? (
          <div className="min-w-0 space-y-2.5">
            {hasGoogleKey ? (
              <div className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#0C1322] p-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setMapEngine('heatmap')}
                  className={`rounded-md px-2.5 py-1 font-semibold ${
                    mapEngine === 'heatmap' ? 'bg-[#38BDF8] text-[#070B12]' : 'text-[#9FB0C7]'
                  }`}
                >
                  <Radar className="inline h-3 w-3 mr-1" />
                  Hyperlocal Heatmap
                </button>
                <button
                  type="button"
                  onClick={() => setMapEngine('google')}
                  className={`rounded-md px-2.5 py-1 font-semibold ${
                    mapEngine === 'google' ? 'bg-[#38BDF8] text-[#070B12]' : 'text-[#9FB0C7]'
                  }`}
                >
                  <MapPin className="inline h-3 w-3 mr-1" />
                  Google Map
                </button>
              </div>
            ) : null}

            {mapEngine === 'google' && hasGoogleKey ? (
              <InteractiveMapPanel
                selectedLocation={selectedLocation}
                snapshot={snapshot}
                onSelectLocation={onSelectLocation}
                onDetectGps={handleDetectGps}
                isLocating={isLocating}
                lang={lang}
              />
            ) : (
              <HyperlocalHeatmapPanel
                selectedLocation={selectedLocation}
                snapshot={snapshot}
                hotspots={hotspots}
                reports={reports}
                onSelectLocation={onSelectLocation}
                lang={lang}
              />
            )}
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
                    hotspots={hotspots}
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
