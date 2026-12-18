import { useEffect, useMemo, useRef, useState } from 'react';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import worldAtlasCountries from 'world-atlas/countries-110m.json';
import { Flame, Info, Layers, MapPin, ZoomIn, ZoomOut } from 'lucide-react';
import { ALL_MONITORED_CITIES } from '../lib/aqiCities';
import { computeUsAqiFromPm25 } from '../lib/cpcb';
import type {
  AirQualitySnapshot,
  CommunityReport,
  FireHotspot,
  IndianLocation,
  Language,
} from '../types/vayu';

interface HyperlocalHeatmapPanelProps {
  selectedLocation: IndianLocation;
  snapshot: AirQualitySnapshot | null;
  hotspots?: FireHotspot[];
  reports?: CommunityReport[];
  onSelectLocation: (loc: IndianLocation) => void;
  lang: Language;
}

type HeatmapMetric = 'usAqi' | 'pm25' | 'pm10';
type ZoomSpan = 'neighborhood' | 'city' | 'region';

interface GridSample {
  id: string;
  label: string;
  lat: number;
  lon: number;
  pm25: number;
  pm10: number;
  usAqi: number;
  kind: 'grid_estimate' | 'ground_station';
}

const SPAN_DEGREES: Record<ZoomSpan, number> = {
  neighborhood: 0.16,
  city: 0.45,
  region: 1.6,
};

function heatColorRgba(ratio: number, alpha: number): [number, number, number, number] {
  const t = Math.max(0, Math.min(1, ratio));
  if (t < 0.25) return [52, 211, 153, alpha]; // Good emerald
  if (t < 0.5) return [56, 189, 248, alpha]; // Satisfactory sky
  if (t < 0.72) return [251, 191, 36, alpha]; // Moderate amber
  if (t < 0.88) return [251, 146, 60, alpha]; // Poor orange
  return [244, 63, 94, alpha]; // Very poor / severe rose
}

export function HyperlocalHeatmapPanel({
  selectedLocation,
  snapshot,
  hotspots = [],
  reports = [],
  onSelectLocation,
  lang,
}: HyperlocalHeatmapPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [metric, setMetric] = useState<HeatmapMetric>('usAqi');
  const [zoomSpan, setZoomSpan] = useState<ZoomSpan>('city');
  const [gridSamples, setGridSamples] = useState<GridSample[]>([]);
  const [gridLoading, setGridLoading] = useState(false);
  const [compareQuadrants, setCompareQuadrants] = useState<{
    cleanest: GridSample | null;
    highest: GridSample | null;
  }>({ cleanest: null, highest: null });

  const spanDeg = SPAN_DEGREES[zoomSpan];

  const countriesGeo = useMemo(() => {
    try {
      const topology = worldAtlasCountries as unknown as Topology<{
        countries: GeometryCollection;
      }>;
      return feature(topology, topology.objects.countries);
    } catch {
      return null;
    }
  }, []);

  // Fetch 3x3 Open-Meteo spatial grid around current location for true hyperlocal interpolation
  useEffect(() => {
    const controller = new AbortController();
    setGridLoading(true);
    const offsets = [-1, 0, 1];
    const coords: Array<{ lat: number; lon: number; label: string }> = [];
    const labels = [
      'NW Sector', 'North Sector', 'NE Sector',
      'West Sector', 'Center', 'East Sector',
      'SW Sector', 'South Sector', 'SE Sector',
    ];
    let idx = 0;
    for (const dLat of offsets) {
      for (const dLon of offsets) {
        coords.push({
          lat: Number((selectedLocation.latitude - dLat * spanDeg * 0.62).toFixed(4)),
          lon: Number((selectedLocation.longitude + dLon * spanDeg * 0.62).toFixed(4)),
          label: labels[idx],
        });
        idx += 1;
      }
    }

    const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
    url.searchParams.set('latitude', coords.map((c) => c.lat).join(','));
    url.searchParams.set('longitude', coords.map((c) => c.lon).join(','));
    url.searchParams.set('current', 'pm2_5,pm10,us_aqi');
    url.searchParams.set('forecast_days', '1');

    fetch(url.toString(), { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((raw) => {
        if (controller.signal.aborted) return;
        const arr = Array.isArray(raw) ? raw : [raw];
        const next: GridSample[] = [];
        coords.forEach((c, i) => {
          const item = arr[i] as { current?: { pm2_5?: number | null; pm10?: number | null; us_aqi?: number | null } } | undefined;
          const pm25 = Number(item?.current?.pm2_5 ?? snapshot?.current.pm25 ?? 20);
          const pm10 = Number(item?.current?.pm10 ?? snapshot?.current.pm10 ?? pm25 * 1.6);
          const usAqi = Number(item?.current?.us_aqi ?? computeUsAqiFromPm25(pm25));
          next.push({
            id: `grid-${i}`,
            label: c.label,
            lat: c.lat,
            lon: c.lon,
            pm25: Number(pm25.toFixed(1)),
            pm10: Number(pm10.toFixed(1)),
            usAqi: Math.round(usAqi),
            kind: 'grid_estimate',
          });
        });

        const groundStations: GridSample[] = (snapshot?.verification?.groundCheck.stations ?? [])
          .filter((s) => s.pm25 !== null)
          .map((s) => ({
            id: `sc-${s.id}`,
            label: `Station #${s.id}`,
            lat: s.latitude,
            lon: s.longitude,
            pm25: Number((s.pm25 ?? 0).toFixed(1)),
            pm10: Number((s.pm10 ?? (s.pm25 ?? 0) * 1.6).toFixed(1)),
            usAqi: computeUsAqiFromPm25(s.pm25 ?? 0),
            kind: 'ground_station',
          }));

        const all = [...next, ...groundStations];
        setGridSamples(all);
        if (next.length > 0) {
          const sorted = [...next].sort((a, b) => a[metric] - b[metric]);
          setCompareQuadrants({ cleanest: sorted[0], highest: sorted[sorted.length - 1] });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && snapshot) {
          setGridSamples([
            {
              id: 'center-fallback',
              label: 'Center',
              lat: selectedLocation.latitude,
              lon: selectedLocation.longitude,
              pm25: snapshot.current.pm25,
              pm10: snapshot.current.pm10 ?? snapshot.current.pm25 * 1.6,
              usAqi: snapshot.current.usAqi,
              kind: 'grid_estimate',
            },
          ]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setGridLoading(false);
      });

    return () => controller.abort();
  }, [selectedLocation.latitude, selectedLocation.longitude, spanDeg, snapshot?.current.pm25]);

  // Render crisp IDW heatmap + coastlines + station pins onto Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const minLat = selectedLocation.latitude - spanDeg;
    const maxLat = selectedLocation.latitude + spanDeg;
    const cosLat = Math.max(0.25, Math.cos((selectedLocation.latitude * Math.PI) / 180));
    const lonSpan = (spanDeg * (w / h)) / cosLat;
    const minLon = selectedLocation.longitude - lonSpan;
    const maxLon = selectedLocation.longitude + lonSpan;

    const project = (lat: number, lon: number): [number, number] => [
      ((lon - minLon) / (maxLon - minLon)) * w,
      ((maxLat - lat) / (maxLat - minLat)) * h,
    ];

    ctx.fillStyle = '#070c17';
    ctx.fillRect(0, 0, w, h);

    // 1. Subtle coordinate grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i += 1) {
      const gx = (i / 6) * w;
      const gy = (i / 6) * h;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    // 2. Render IDW Heatmap pixels if we have samples
    if (gridSamples.length > 0) {
      const cellSize = 10;
      const refMax = metric === 'usAqi' ? 280 : metric === 'pm25' ? 140 : 250;
      for (let py = 0; py < h; py += cellSize) {
        const pLat = maxLat - (py / h) * (maxLat - minLat);
        for (let px = 0; px < w; px += cellSize) {
          const pLon = minLon + (px / w) * (maxLon - minLon);
          let wSum = 0;
          let vSum = 0;
          for (const s of gridSamples) {
            const d2 = (pLat - s.lat) ** 2 + (pLon - s.lon) ** 2 + 0.002;
            const weight = (s.kind === 'ground_station' ? 1.5 : 1.0) / d2;
            wSum += weight;
            vSum += weight * s[metric];
          }
          const est = wSum > 0 ? vSum / wSum : 25;
          const [r, g, b, a] = heatColorRgba(est / refMax, 0.34);
          ctx.fillStyle = `rgba(${r},${g},${b},${a})`;
          ctx.fillRect(px, py, cellSize, cellSize);
        }
      }
    }

    // 3. Draw world-atlas coastlines
    if (countriesGeo && 'features' in countriesGeo) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.38)';
      ctx.lineWidth = 1.1;
      for (const feat of countriesGeo.features) {
        const geom = feat.geometry;
        if (!geom) continue;
        const drawRing = (ring: number[][]) => {
          ctx.beginPath();
          ring.forEach(([lon, lat], idx) => {
            const [px, py] = project(lat, lon);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
        };
        if (geom.type === 'Polygon') {
          geom.coordinates.forEach(drawRing);
        } else if (geom.type === 'MultiPolygon') {
          geom.coordinates.forEach((poly) => poly.forEach(drawRing));
        }
      }
    }

    // 4. Nearby monitored cities
    for (const c of ALL_MONITORED_CITIES) {
      if (c.latitude < minLat || c.latitude > maxLat || c.longitude < minLon || c.longitude > maxLon) continue;
      const [px, py] = project(c.latitude, c.longitude);
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#E6EDF7';
      ctx.font = '10px sans-serif';
      ctx.fillText(c.name, px + 6, py + 3);
    }

    // 5. Grid estimate values & Ground Sensor pins
    for (const s of gridSamples) {
      const [px, py] = project(s.lat, s.lon);
      if (s.kind === 'ground_station') {
        ctx.fillStyle = '#34d399';
        ctx.strokeStyle = '#070B12';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 10px monospace';
        ctx.fillText(`S:${Math.round(s[metric])}`, px + 8, py - 4);
      } else {
        ctx.fillStyle = 'rgba(230,237,247,0.88)';
        ctx.font = '600 10px monospace';
        ctx.fillText(`${Math.round(s[metric])}`, px - 8, py + 3);
      }
    }

    // 6. Active Fire Hotspots & Community Reports inside viewport
    for (const f of hotspots) {
      if (f.latitude < minLat || f.latitude > maxLat || f.longitude < minLon || f.longitude > maxLon) continue;
      const [px, py] = project(f.latitude, f.longitude);
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.arc(px, py, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const rep of reports) {
      if (rep.latitude < minLat || rep.latitude > maxLat || rep.longitude < minLon || rep.longitude > maxLon) continue;
      const [px, py] = project(rep.latitude, rep.longitude);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(px - 4, py - 4, 8, 8);
    }

    // 7. Center active target reticle
    const [cx, cy] = project(selectedLocation.latitude, selectedLocation.longitude);
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.stroke();
  }, [selectedLocation, spanDeg, gridSamples, metric, countriesGeo, hotspots, reports]);

  const groundCount = gridSamples.filter((s) => s.kind === 'ground_station').length;

  return (
    <div className="space-y-3">
      {/* Metric & Zoom Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-xl border border-white/12 bg-[#0C1322] p-1">
          <Layers className="h-3.5 w-3.5 text-[#38BDF8] ml-1.5 mr-1" aria-hidden="true" />
          {([
            { id: 'usAqi', label: 'AQI Heatmap' },
            { id: 'pm25', label: 'PM2.5' },
            { id: 'pm10', label: 'PM10' },
          ] as Array<{ id: HeatmapMetric; label: string }>).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMetric(m.id)}
              aria-pressed={metric === m.id}
              className={`min-h-[30px] rounded-lg px-2.5 text-[11px] font-semibold ${
                metric === m.id ? 'bg-[#38BDF8] text-[#070B12]' : 'text-[#9FB0C7] hover:text-[#E6EDF7]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center gap-1 rounded-xl border border-white/12 bg-[#0C1322] p-1">
          <button
            type="button"
            onClick={() => setZoomSpan('neighborhood')}
            className={`min-h-[28px] rounded-lg px-2 text-[11px] font-medium inline-flex items-center gap-1 ${
              zoomSpan === 'neighborhood' ? 'bg-[#182947] text-[#38BDF8]' : 'text-[#9FB0C7]'
            }`}
          >
            <ZoomIn className="h-3 w-3" /> {lang === 'hi' ? 'मोहल्ला' : 'District'}
          </button>
          <button
            type="button"
            onClick={() => setZoomSpan('city')}
            className={`min-h-[28px] rounded-lg px-2 text-[11px] font-medium ${
              zoomSpan === 'city' ? 'bg-[#182947] text-[#38BDF8]' : 'text-[#9FB0C7]'
            }`}
          >
            {lang === 'hi' ? 'शहर' : 'City'}
          </button>
          <button
            type="button"
            onClick={() => setZoomSpan('region')}
            className={`min-h-[28px] rounded-lg px-2 text-[11px] font-medium inline-flex items-center gap-1 ${
              zoomSpan === 'region' ? 'bg-[#182947] text-[#38BDF8]' : 'text-[#9FB0C7]'
            }`}
          >
            <ZoomOut className="h-3 w-3" /> {lang === 'hi' ? 'क्षेत्र' : 'Region'}
          </button>
        </div>
      </div>

      {/* Hyperlocal Vector + IDW Canvas Map */}
      <div className="relative overflow-hidden rounded-2xl border border-white/15 bg-[#070c17]">
        <canvas
          ref={canvasRef}
          width={640}
          height={390}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = (e.clientX - rect.left) / rect.width;
            const ny = (e.clientY - rect.top) / rect.height;
            const cosLat = Math.max(0.25, Math.cos((selectedLocation.latitude * Math.PI) / 180));
            const lonSpan = (spanDeg * (640 / 390)) / cosLat;
            const lat = Number((selectedLocation.latitude + spanDeg - ny * (spanDeg * 2)).toFixed(4));
            const lon = Number((selectedLocation.longitude - lonSpan + nx * (lonSpan * 2)).toFixed(4));
            onSelectLocation({
              id: `heatpin-${lat}-${lon}`,
              name: `${lang === 'hi' ? 'मानचित्र बिंदु' : 'Sector Pin'} (${lat.toFixed(2)}°, ${lon.toFixed(2)}°)`,
              state: selectedLocation.state,
              latitude: lat,
              longitude: lon,
            });
          }}
          className="h-[340px] sm:h-[390px] w-full cursor-crosshair block"
        />

        {gridLoading ? (
          <span className="absolute right-3 top-3 rounded-md bg-[#0C1322]/90 px-2 py-1 text-[10px] font-mono-tabular text-[#38BDF8]">
            Sampling 9 grid sectors...
          </span>
        ) : null}

        {/* Crisp Source Distinction Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#0C1322] px-3.5 py-2 text-[11px] text-[#9FB0C7]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-[#34d399]" />
              {lang === 'hi' ? `मापा गया सेंसर (${groundCount})` : `Measured Station (${groundCount})`}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3 text-[#38BDF8]" />
              {lang === 'hi' ? 'CAMS मॉडल ग्रिड (अनुमानित)' : 'Interpolated CAMS Grid'}
            </span>
            {hotspots.length > 0 ? (
              <span className="inline-flex items-center gap-1">
                <Flame className="h-3 w-3 text-rose-400" /> Fire Hotspot
              </span>
            ) : null}
          </div>
          {compareQuadrants.cleanest && compareQuadrants.highest ? (
            <span className="font-mono-tabular text-[10px] text-[#E6EDF7]">
              Cleanest: <strong className="text-[#5DCAA5]">{compareQuadrants.cleanest.label} ({compareQuadrants.cleanest[metric]})</strong> · Peak:{' '}
              <strong className="text-rose-300">{compareQuadrants.highest.label} ({compareQuadrants.highest[metric]})</strong>
            </span>
          ) : null}
        </div>
      </div>

      {/* Methodology & Limitations Footnote */}
      <p className="flex items-start gap-1.5 text-[11px] text-[#9FB0C7]">
        <Info className="h-3.5 w-3.5 shrink-0 text-[#38BDF8] mt-0.5" aria-hidden="true" />
        <span>
          {lang === 'hi'
            ? 'हरी पिन Sensor.Community स्टेशनों से मापी गई रीडिंग हैं। रंगीन हीटमैप 9-बिंदु Open-Meteo CAMS ग्रिड पर IDW मॉडल अनुमान है।'
            : 'Methodology: Green pins show Sensor.Community ground stations where available. Heat shading uses inverse-distance weighting across 9 Open-Meteo CAMS grid cells and represents regional model estimates, not street-level roadside meters.'}
        </span>
      </p>
    </div>
  );
}
