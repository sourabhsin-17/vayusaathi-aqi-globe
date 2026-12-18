import { useEffect, useMemo, useState } from 'react';
import { Bike, Car, Footprints, Info, Navigation, Route } from 'lucide-react';
import { fetchCleanAirRoutes, fetchSavedLocations } from '../lib/platformApi';
import type {
  CleanAirRouteAlternative,
  IndianLocation,
  Language,
  SavedLocation,
} from '../types/vayu';

interface CleanAirRouteFinderProps {
  selectedLocation: IndianLocation;
  lang: Language;
}

export function CleanAirRouteFinder({ selectedLocation, lang }: CleanAirRouteFinderProps) {
  const [originQuery, setOriginQuery] = useState(selectedLocation.name);
  const [destQuery, setDestQuery] = useState('');
  const [mode, setMode] = useState<'foot' | 'bicycle' | 'driving'>('foot');
  const [savedPlaces, setSavedPlaces] = useState<SavedLocation[]>([]);
  const [routes, setRoutes] = useState<CleanAirRouteAlternative[]>([]);
  const [resolvedLabels, setResolvedLabels] = useState<{ origin: string; dest: string } | null>(null);
  const [methodology, setMethodology] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOriginQuery(selectedLocation.name);
  }, [selectedLocation.name]);

  useEffect(() => {
    void fetchSavedLocations().then((res) => setSavedPlaces(res.locations)).catch(() => {});
  }, []);

  const handleFindRoutes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!originQuery.trim() || !destQuery.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const originIsCurrent =
        originQuery.trim().toLowerCase() === selectedLocation.name.trim().toLowerCase();
      const res = await fetchCleanAirRoutes({
        ...(originIsCurrent
          ? {
              originLat: selectedLocation.latitude,
              originLon: selectedLocation.longitude,
              originQuery: selectedLocation.name,
            }
          : { originQuery: originQuery.trim() }),
        destQuery: destQuery.trim(),
        mode,
      });
      setRoutes(res.routes);
      setResolvedLabels({ origin: res.originLabel, dest: res.destLabel });
      setMethodology(res.methodologyNote);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to compute clean-air routes.');
      setRoutes([]);
    } finally {
      setLoading(false);
    }
  };

  // Normalize all route polylines cleanly into a single SVG box
  const routeSvg = useMemo(() => {
    const allPts = routes.flatMap((r) => r.geometryCoords);
    if (allPts.length < 2) return null;
    const lons = allPts.map((p) => p[0]);
    const lats = allPts.map((p) => p[1]);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const spanLon = Math.max(0.01, maxLon - minLon);
    const spanLat = Math.max(0.01, maxLat - minLat);
    const w = 540;
    const h = 210;
    const pad = 24;
    const proj = ([lon, lat]: [number, number]): [number, number] => [
      pad + ((lon - minLon) / spanLon) * (w - pad * 2),
      h - pad - ((lat - minLat) / spanLat) * (h - pad * 2),
    ];
    return {
      w,
      h,
      paths: routes.map((r) => ({
        id: r.id,
        recommended: r.recommended,
        d: r.geometryCoords
          .map((pt, i) => {
            const [x, y] = proj(pt);
            return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
          })
          .join(' '),
        waypoints: r.waypointSamples.map((wp) => {
          const [x, y] = proj([wp.lon, wp.lat]);
          return { x, y, pm25: wp.pm25 };
        }),
      })),
    };
  }, [routes]);

  return (
    <section
      id="clean-air-routes"
      aria-labelledby="clean-routes-heading"
      className="obsidian-surface rounded-3xl p-5 sm:p-7 space-y-5"
    >
      <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            {lang === 'hi' ? 'स्वच्छ-वायु मार्ग खोजक (OSRM + PM2.5)' : 'Clean-Air Route Finder (OSRM + Corridor PM2.5)'}
          </p>
          <div className="flex items-center gap-2">
            <Route className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
            <h2 id="clean-routes-heading" className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display">
              {lang === 'hi' ? 'कम-प्रदूषण यात्रा मार्ग की तुलना' : 'Compare Routes by Estimated Pollution Exposure'}
            </h2>
          </div>
        </div>
      </div>

      <form onSubmit={(e) => void handleFindRoutes(e)} className="grid grid-cols-1 gap-3 md:grid-cols-12">
        <div className="md:col-span-4 space-y-1">
          <label className="text-[11px] font-semibold text-[#9FB0C7]" htmlFor="route-origin">
            {lang === 'hi' ? 'प्रारंभ स्थान' : 'Starting Location'}
          </label>
          <input
            id="route-origin"
            type="text"
            value={originQuery}
            onChange={(e) => setOriginQuery(e.target.value)}
            placeholder="e.g. Connaught Place, New Delhi"
            className="min-h-[42px] w-full rounded-xl border border-white/15 bg-[#0C1322] px-3 text-xs text-[#E6EDF7] focus:border-[#38BDF8] focus:outline-none"
          />
        </div>

        <div className="md:col-span-4 space-y-1">
          <label className="text-[11px] font-semibold text-[#9FB0C7]" htmlFor="route-dest">
            {lang === 'hi' ? 'गंतव्य स्थान' : 'Destination'}
          </label>
          <input
            id="route-dest"
            type="text"
            value={destQuery}
            onChange={(e) => setDestQuery(e.target.value)}
            placeholder="e.g. Gurugram, Noida, India Gate..."
            className="min-h-[42px] w-full rounded-xl border border-white/15 bg-[#0C1322] px-3 text-xs text-[#E6EDF7] focus:border-[#38BDF8] focus:outline-none"
          />
        </div>

        <div className="md:col-span-2 space-y-1">
          <span className="text-[11px] font-semibold text-[#9FB0C7] block">{lang === 'hi' ? 'माध्यम' : 'Mode'}</span>
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/12 bg-[#0C1322] p-1">
            <button
              type="button"
              onClick={() => setMode('foot')}
              aria-label="Walk"
              className={`min-h-[32px] rounded-lg flex items-center justify-center ${
                mode === 'foot' ? 'bg-[#38BDF8] text-[#070B12]' : 'text-[#9FB0C7]'
              }`}
            >
              <Footprints className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMode('bicycle')}
              aria-label="Cycle"
              className={`min-h-[32px] rounded-lg flex items-center justify-center ${
                mode === 'bicycle' ? 'bg-[#38BDF8] text-[#070B12]' : 'text-[#9FB0C7]'
              }`}
            >
              <Bike className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMode('driving')}
              aria-label="Drive"
              className={`min-h-[32px] rounded-lg flex items-center justify-center ${
                mode === 'driving' ? 'bg-[#38BDF8] text-[#070B12]' : 'text-[#9FB0C7]'
              }`}
            >
              <Car className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="md:col-span-2 flex items-end">
          <button
            type="submit"
            disabled={loading || !originQuery.trim() || !destQuery.trim()}
            className="min-h-[42px] w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#38BDF8] px-4 text-xs font-bold text-[#070B12] hover:bg-[#7DD3FC] disabled:opacity-50"
          >
            <Navigation className="h-3.5 w-3.5" />
            <span>{loading ? '...' : lang === 'hi' ? 'मार्ग खोजें' : 'Find Routes'}</span>
          </button>
        </div>
      </form>

      {savedPlaces.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[#9FB0C7]">{lang === 'hi' ? 'सहेजे गए गंतव्य:' : 'Quick Destination:'}</span>
          {savedPlaces.map((sp) => (
            <button
              key={sp.id}
              type="button"
              onClick={() => setDestQuery(sp.location.name)}
              className="rounded-lg border border-white/12 bg-[#0C1322] px-2.5 py-1 text-[#E6EDF7] hover:border-[#38BDF8]"
            >
              {sp.customName}
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </p>
      ) : null}

      {routes.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Geometry Comparison Preview */}
          {routeSvg ? (
            <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-2">
              <p className="text-xs font-semibold text-[#E6EDF7]">
                {resolvedLabels?.origin} → {resolvedLabels?.dest}
              </p>
              <svg viewBox={`0 0 ${routeSvg.w} ${routeSvg.h}`} className="h-48 w-full rounded-xl bg-[#070B12] border border-white/10">
                {routeSvg.paths.map((p) => (
                  <g key={p.id}>
                    <path
                      d={p.d}
                      fill="none"
                      stroke={p.recommended ? '#5DCAA5' : '#94a3b8'}
                      strokeWidth={p.recommended ? 3.5 : 2}
                      strokeDasharray={p.recommended ? undefined : '5 4'}
                      strokeOpacity={p.recommended ? 0.95 : 0.6}
                    />
                    {p.waypoints.map((wp, idx) => (
                      <circle key={idx} cx={wp.x} cy={wp.y} r={3.5} fill={p.recommended ? '#5DCAA5' : '#fbbf24'}>
                        <title>{`PM2.5 ~${wp.pm25} µg/m³`}</title>
                      </circle>
                    ))}
                  </g>
                ))}
              </svg>
              <p className="text-[11px] text-[#9FB0C7] flex items-start gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 text-[#38BDF8] mt-0.5" />
                <span>{methodology}</span>
              </p>
            </div>
          ) : null}

          {/* Alternative Routes Comparison Cards */}
          <div className="space-y-2.5">
            {routes.map((rt) => (
              <div
                key={rt.id}
                className={`rounded-2xl border p-4 text-xs space-y-2 ${
                  rt.recommended
                    ? 'border-[#5DCAA5]/50 bg-[#5DCAA5]/10'
                    : 'border-white/12 bg-[#0C1322]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#E6EDF7]">
                      Route {rt.routeIndex + 1}
                    </span>
                    {rt.recommended ? (
                      <span className="rounded-md bg-[#5DCAA5] px-2 py-0.5 text-[10px] font-bold text-[#070B12]">
                        {lang === 'hi' ? 'सुझाया गया कम-प्रदूषण मार्ग' : 'Recommended Lower Exposure'}
                      </span>
                    ) : null}
                  </div>
                  <span className="font-mono-tabular font-semibold text-[#38BDF8]">
                    {Math.round(rt.durationSec / 60)} min · {(rt.distanceMeters / 1000).toFixed(1)} km
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 font-mono-tabular text-[11px]">
                  <div className="rounded-lg bg-[#101A2C] p-2 border border-white/10">
                    <span className="text-[#9FB0C7] block text-[10px]">Avg PM2.5 (Est.)</span>
                    <strong className="text-[#E6EDF7]">{rt.avgPm25} µg/m³</strong>
                  </div>
                  <div className="rounded-lg bg-[#101A2C] p-2 border border-white/10">
                    <span className="text-[#9FB0C7] block text-[10px]">Peak Waypoint</span>
                    <strong className="text-amber-300">{rt.peakPm25} µg/m³</strong>
                  </div>
                  <div className="rounded-lg bg-[#101A2C] p-2 border border-white/10">
                    <span className="text-[#9FB0C7] block text-[10px]">Exposure Index</span>
                    <strong className={rt.recommended ? 'text-[#5DCAA5]' : 'text-[#E6EDF7]'}>
                      {rt.estimatedExposureIndex} ({rt.relativePctVsFastest <= 0 ? `${rt.relativePctVsFastest}%` : `+${rt.relativePctVsFastest}%`})
                    </strong>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
