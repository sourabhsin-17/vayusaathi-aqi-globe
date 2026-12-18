import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Compass, Download, GitCompare, Wind } from 'lucide-react';
import { ALL_MONITORED_CITIES } from '../lib/aqiCities';
import { fetchBatchCitiesLiveAqi, type LiveCityAqiEntry } from '../lib/airQualityService';
import { analyzeWeatherCorrelations, degreesToCompass } from '../lib/intelEngine';
import { fetchHistoricalAnalytics, type HistoryQueryResponse } from '../lib/platformApi';
import type { AirQualitySnapshot, IndianLocation, Language } from '../types/vayu';

interface HistoricalAnalyticsProps {
  snapshot: AirQualitySnapshot;
  lang: Language;
}

type RangeKey = '24h' | '7d' | '30d' | '6m' | '1y';

export function HistoricalAnalytics({ snapshot, lang }: HistoricalAnalyticsProps) {
  const [range, setRange] = useState<RangeKey>('7d');
  const [historyData, setHistoryData] = useState<HistoryQueryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [peerSearch, setPeerSearch] = useState('');
  const [peerCity, setPeerCity] = useState<IndianLocation>(() =>
    ALL_MONITORED_CITIES.find((c) => c.id !== snapshot.location.id && c.id === 'in-mumbai') ??
    ALL_MONITORED_CITIES[1]
  );
  const [peerLive, setPeerLive] = useState<LiveCityAqiEntry | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void fetchHistoricalAnalytics(snapshot.location.latitude, snapshot.location.longitude, range)
      .then((res) => {
        if (active) setHistoryData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load historical trends.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [snapshot.location.latitude, snapshot.location.longitude, range]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchBatchCitiesLiveAqi([peerCity], { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setPeerLive(res[peerCity.id] ?? null);
        }
      })
      .catch(() => {
        // Ignore peer error
      });
    return () => controller.abort();
  }, [peerCity]);

  const stats = useMemo(() => {
    const pts = historyData?.points ?? [];
    if (pts.length === 0) return null;
    const avgAqi = Math.round(pts.reduce((s, p) => s + p.usAqi, 0) / pts.length);
    const avgPm25 = Number((pts.reduce((s, p) => s + p.pm25, 0) / pts.length).toFixed(1));
    let cleanest = pts[0];
    let peak = pts[0];
    for (const p of pts) {
      if (p.usAqi < cleanest.usAqi) cleanest = p;
      if (p.usAqi > peak.usAqi) peak = p;
    }
    const deltaVsAvg = snapshot.current.usAqi - avgAqi;
    return { avgAqi, avgPm25, cleanest, peak, deltaVsAvg };
  }, [historyData, snapshot.current.usAqi]);

  const weatherCorrelations = useMemo(() => {
    const combined = [...(snapshot.past24 ?? []), ...snapshot.hourly24];
    return analyzeWeatherCorrelations(combined);
  }, [snapshot]);

  const peerMatches = useMemo(() => {
    const q = peerSearch.trim().toLowerCase();
    if (!q) return [];
    return ALL_MONITORED_CITIES.filter(
      (c) =>
        c.id !== snapshot.location.id &&
        (c.name.toLowerCase().includes(q) || c.state.toLowerCase().includes(q))
    ).slice(0, 6);
  }, [peerSearch, snapshot.location.id]);

  const handleExport = (fmt: 'csv' | 'json') => {
    const pts = historyData?.points ?? [];
    if (pts.length === 0) return;
    let content = '';
    let mime = 'application/json';
    if (fmt === 'json') {
      content = JSON.stringify({ city: snapshot.location.name, range, points: pts }, null, 2);
    } else {
      mime = 'text/csv';
      const header = 'timestamp,us_aqi,pm2_5,pm10,temperature_c,humidity_pct,wind_kmh,source';
      const rows = pts.map((p) =>
        [
          p.timestampIso,
          p.usAqi,
          p.pm25,
          p.pm10 ?? '',
          p.temperatureC ?? '',
          p.humidityPct ?? '',
          p.windSpeedKmh ?? '',
          p.source,
        ].join(',')
      );
      content = [header, ...rows].join('\n');
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vayusaathi-${snapshot.location.name.toLowerCase().replace(/\s+/g, '-')}-${range}.${fmt}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const width = 760;
  const height = 200;
  const padL = 38;
  const padR = 14;
  const padT = 16;
  const padB = 30;

  const chartSvg = useMemo(() => {
    const pts = historyData?.points ?? [];
    if (pts.length < 2) return null;
    const maxAqi = Math.max(80, ...pts.map((p) => p.usAqi));
    const scaleX = (i: number) => padL + (i / (pts.length - 1)) * (width - padL - padR);
    const scaleY = (v: number) => height - padB - (v / maxAqi) * (height - padT - padB);
    const aqiPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${scaleX(i).toFixed(1)} ${scaleY(p.usAqi).toFixed(1)}`)
      .join(' ');
    const pm25Path = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${scaleX(i).toFixed(1)} ${scaleY(p.pm25).toFixed(1)}`)
      .join(' ');
    return { pts, maxAqi, scaleX, scaleY, aqiPath, pm25Path };
  }, [historyData]);

  return (
    <section
      id="historical-analytics"
      aria-labelledby="historical-heading"
      className="obsidian-surface rounded-3xl p-5 sm:p-7 space-y-5"
    >
      <div className="flex flex-col gap-3 border-b border-white/10 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            {lang === 'hi' ? 'ऐतिहासिक विश्लेषण व मौसम सहसंबंध' : 'Historical AQI & Weather Correlation'}
          </p>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
            <h2 id="historical-heading" className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display">
              {lang === 'hi'
                ? `${snapshot.location.name} प्रदूषण इतिहास व विश्लेषण`
                : `${snapshot.location.name} Historical & Weather Analytics`}
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-white/12 bg-[#0C1322] p-1">
            {(['24h', '7d', '30d', '6m', '1y'] as RangeKey[]).map((rk) => (
              <button
                key={rk}
                type="button"
                onClick={() => setRange(rk)}
                aria-pressed={range === rk}
                className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold uppercase ${
                  range === rk ? 'bg-[#38BDF8] text-[#070B12]' : 'text-[#9FB0C7] hover:text-[#E6EDF7]'
                }`}
              >
                {rk}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => handleExport('csv')}
            disabled={!historyData?.points.length}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-white/12 bg-[#0C1322] px-2.5 text-xs font-semibold text-[#E6EDF7] hover:border-[#38BDF8] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('json')}
            disabled={!historyData?.points.length}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-white/12 bg-[#0C1322] px-2.5 text-xs font-semibold text-[#E6EDF7] hover:border-[#38BDF8] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5 text-[#5DCAA5]" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {error ? (
        <p className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{error}</p>
      ) : null}

      {/* Summary KPIs */}
      {stats ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4">
            <p className="text-xs text-[#9FB0C7]">{range.toUpperCase()} Period Avg</p>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#E6EDF7]">
              {stats.avgAqi} <span className="text-xs font-normal text-[#9FB0C7]">AQI ({stats.avgPm25} µg/m³)</span>
            </p>
            <p className={`mt-1 text-[11px] font-semibold ${stats.deltaVsAvg > 0 ? 'text-rose-300' : 'text-[#5DCAA5]'}`}>
              Today is {stats.deltaVsAvg >= 0 ? `+${stats.deltaVsAvg}` : stats.deltaVsAvg} AQI vs average
            </p>
          </div>

          <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4">
            <p className="text-xs text-[#9FB0C7]">{lang === 'hi' ? 'सबसे साफ अवधि' : 'Cleanest Day/Hour'}</p>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#5DCAA5]">{stats.cleanest.usAqi} AQI</p>
            <p className="mt-1 font-mono-tabular text-[11px] text-[#9FB0C7]">
              {stats.cleanest.timestampIso.slice(0, 10)} · PM2.5 {stats.cleanest.pm25}
            </p>
          </div>

          <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4">
            <p className="text-xs text-[#9FB0C7]">{lang === 'hi' ? 'सबसे प्रदूषित शिखर' : 'Pollution Peak'}</p>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-rose-400">{stats.peak.usAqi} AQI</p>
            <p className="mt-1 font-mono-tabular text-[11px] text-[#9FB0C7]">
              {stats.peak.timestampIso.slice(0, 10)} · PM2.5 {stats.peak.pm25}
            </p>
          </div>

          <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4">
            <p className="text-xs text-[#9FB0C7]">{lang === 'hi' ? 'डेटा कवरेज' : 'Archive Coverage'}</p>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#38BDF8]">
              {historyData?.coveredDays ?? '--'} <span className="text-xs font-normal text-[#9FB0C7]">days</span>
            </p>
            <p className="mt-1 text-[11px] text-[#9FB0C7] truncate">
              {historyData?.sqlitePointsCount ?? 0} DB rows + CAMS archive
            </p>
          </div>
        </div>
      ) : loading ? (
        <p className="text-xs text-[#38BDF8]">Loading {range} historical analytics...</p>
      ) : null}

      {/* Historical Chart */}
      {chartSvg ? (
        <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-4">
              <span className="font-semibold text-[#38BDF8]">— US AQI Trend</span>
              <span className="font-semibold text-[#5DCAA5]">— PM2.5 (µg/m³)</span>
            </div>
            {historyData?.limitationNote ? (
              <span className="text-[11px] text-[#9FB0C7]">{historyData.limitationNote}</span>
            ) : null}
          </div>
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-48 overflow-visible" role="img" aria-label="Historical AQI and PM2.5 chart">
            {[0, 0.5, 1].map((frac) => {
              const val = Math.round(chartSvg.maxAqi * frac);
              const y = chartSvg.scaleY(val);
              return (
                <g key={frac}>
                  <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="rgba(148,163,184,0.18)" />
                  <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#94a3b8">{val}</text>
                </g>
              );
            })}
            <path d={chartSvg.aqiPath} fill="none" stroke="#38BDF8" strokeWidth={2.2} />
            <path d={chartSvg.pm25Path} fill="none" stroke="#5DCAA5" strokeWidth={1.8} />
            {[0, Math.floor(chartSvg.pts.length / 2), chartSvg.pts.length - 1].map((idx) => {
              const pt = chartSvg.pts[idx];
              if (!pt) return null;
              return (
                <text key={idx} x={chartSvg.scaleX(idx)} y={height - 8} textAnchor="middle" fontSize="9.5" fill="#94a3b8">
                  {pt.timestampIso.slice(5, 10)}
                </text>
              );
            })}
          </svg>
        </div>
      ) : null}

      {/* Weather-Pollution Correlation + City/State Comparison */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#E6EDF7] inline-flex items-center gap-1.5">
              <Wind className="h-4 w-4 text-[#38BDF8]" />
              {lang === 'hi' ? 'मौसम और प्रदूषण सहसंबंध' : 'Weather-Pollution Correlation'}
            </h3>
            <span className="font-mono-tabular text-[11px] text-[#38BDF8] inline-flex items-center gap-1">
              <Compass className="h-3.5 w-3.5" />
              {snapshot.weather.windSpeedKmh ?? '--'} km/h {degreesToCompass(snapshot.weather.windDirectionDeg)}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono-tabular">
            <div className="rounded-xl border border-white/10 bg-[#101A2C] p-2.5">
              <span className="text-[10px] text-[#9FB0C7] block">Pressure</span>
              <strong className="text-[#E6EDF7]">{snapshot.weather.surfacePressureHpa ?? '--'} hPa</strong>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#101A2C] p-2.5">
              <span className="text-[10px] text-[#9FB0C7] block">Visibility</span>
              <strong className="text-[#E6EDF7]">
                {snapshot.weather.visibilityMeters
                  ? `${(snapshot.weather.visibilityMeters / 1000).toFixed(1)} km`
                  : '--'}
              </strong>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#101A2C] p-2.5">
              <span className="text-[10px] text-[#9FB0C7] block">Wind vs PM2.5</span>
              <strong className="text-[#5DCAA5]">r = {weatherCorrelations.windVsPm25 ?? '--'}</strong>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#101A2C] p-2.5">
              <span className="text-[10px] text-[#9FB0C7] block">RH vs PM2.5</span>
              <strong className="text-amber-300">r = {weatherCorrelations.humidityVsPm25 ?? '--'}</strong>
            </div>
          </div>

          <p className="text-xs text-[#9FB0C7] leading-relaxed">{weatherCorrelations.summaryEn}</p>
        </div>

        {/* City / State Comparison Box */}
        <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#E6EDF7] inline-flex items-center gap-1.5">
              <GitCompare className="h-4 w-4 text-amber-300" />
              {lang === 'hi' ? 'शहर व राज्य तुलना' : 'City & State Comparison'}
            </h3>
          </div>

          <input
            type="text"
            value={peerSearch}
            onChange={(e) => setPeerSearch(e.target.value)}
            placeholder={lang === 'hi' ? 'तुलना के लिए शहर/राज्य लिखें...' : 'Search peer city or state (e.g. Pune, Maharashtra)...'}
            className="w-full rounded-lg border border-white/15 bg-[#101A2C] px-3 py-1.5 text-xs text-[#E6EDF7] focus:border-[#38BDF8] focus:outline-none"
          />

          {peerMatches.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {peerMatches.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setPeerCity(c);
                    setPeerSearch('');
                  }}
                  className="rounded-md border border-white/15 bg-[#142138] px-2 py-1 text-[11px] text-[#E6EDF7] hover:border-[#38BDF8]"
                >
                  {c.name}, {c.state}
                </button>
              ))}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl border border-[#38BDF8]/35 bg-[#101A2C] p-3">
              <p className="text-[11px] text-[#9FB0C7]">{snapshot.location.name} ({snapshot.location.state})</p>
              <p className="mt-1 font-mono-tabular text-lg font-bold text-[#38BDF8]">{snapshot.current.usAqi} AQI</p>
              <p className="font-mono-tabular text-[11px] text-[#9FB0C7]">PM2.5 {snapshot.current.pm25} µg/m³</p>
            </div>
            <div className="rounded-xl border border-amber-400/35 bg-[#101A2C] p-3">
              <p className="text-[11px] text-[#9FB0C7]">{peerCity.name} ({peerCity.state})</p>
              <p className="mt-1 font-mono-tabular text-lg font-bold text-amber-300">
                {peerLive ? `${peerLive.usAqi} AQI` : 'Loading...'}
              </p>
              <p className="font-mono-tabular text-[11px] text-[#9FB0C7]">
                {peerLive ? `PM2.5 ${peerLive.pm25} µg/m³` : '--'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
