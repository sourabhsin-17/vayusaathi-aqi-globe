import { useMemo, useState } from 'react';
import { Compass, Factory, Flame, Info, Wind } from 'lucide-react';
import { analyzePollutionSources, degreesToCompass } from '../lib/intelEngine';
import type { AirQualitySnapshot, FireHotspot, Language } from '../types/vayu';

interface SourceIntelligencePanelProps {
  snapshot: AirQualitySnapshot;
  hotspots: FireHotspot[];
  hotspotsLoading: boolean;
  firmsKeyConfigured: boolean;
  radiusKm: number;
  days: number;
  onChangeFilter: (next: { radiusKm: number; days: number }) => void;
  lang: Language;
}

export function SourceIntelligencePanel({
  snapshot,
  hotspots,
  hotspotsLoading,
  firmsKeyConfigured,
  radiusKm,
  days,
  onChangeFilter,
  lang,
}: SourceIntelligencePanelProps) {
  const [onlyUpwind, setOnlyUpwind] = useState(false);

  const contributors = useMemo(
    () => analyzePollutionSources(snapshot, hotspots),
    [snapshot, hotspots]
  );

  const filteredHotspots = useMemo(() => {
    if (!onlyUpwind) return hotspots;
    return hotspots.filter((h) => h.upwindRisk === 'upwind');
  }, [hotspots, onlyUpwind]);

  const upwindCount = hotspots.filter((h) => h.upwindRisk === 'upwind').length;

  return (
    <section
      id="source-fire-intel"
      aria-labelledby="source-intel-heading"
      className="obsidian-surface rounded-3xl p-5 sm:p-7 space-y-5"
    >
      <div className="flex flex-col gap-3 border-b border-white/10 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            {lang === 'hi' ? 'प्रदूषण स्रोत और उपग्रह आग निगरानी' : 'Pollution Source & Satellite Fire Intelligence'}
          </p>
          <div className="flex items-center gap-2">
            <Flame className="h-5 w-5 text-rose-400" aria-hidden="true" />
            <h2 id="source-intel-heading" className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display">
              {lang === 'hi' ? 'संभावित कारण व NASA उपग्रह हॉटस्पॉट' : 'Possible Contributors & Active Fire Hotspots'}
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Hotspot scan radius"
            value={radiusKm}
            onChange={(e) => onChangeFilter({ radiusKm: Number(e.target.value), days })}
            className="min-h-[36px] rounded-xl border border-white/12 bg-[#0C1322] px-2.5 text-xs text-[#E6EDF7]"
          >
            <option value={500}>Within 500 km</option>
            <option value={1200}>Within 1,200 km</option>
            <option value={3000}>Global / Wide Scan</option>
          </select>

          <select
            aria-label="Hotspot window days"
            value={days}
            onChange={(e) => onChangeFilter({ radiusKm, days: Number(e.target.value) })}
            className="min-h-[36px] rounded-xl border border-white/12 bg-[#0C1322] px-2.5 text-xs text-[#E6EDF7]"
          >
            <option value={2}>Last 48 hours</option>
            <option value={5}>Last 5 days</option>
            <option value={10}>Last 10 days</option>
          </select>
        </div>
      </div>

      {/* Cautious Attribution Source Intelligence */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {contributors.map((factor) => (
          <div key={factor.id} className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#E6EDF7]">
                <Factory className="h-3.5 w-3.5 text-[#38BDF8]" />
                {lang === 'hi' ? factor.titleHi : factor.titleEn}
              </span>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                  factor.likelihood === 'possible_high'
                    ? 'bg-rose-500/20 text-rose-300'
                    : factor.likelihood === 'possible_moderate'
                    ? 'bg-amber-400/20 text-amber-300'
                    : 'bg-[#5DCAA5]/20 text-[#5DCAA5]'
                }`}
              >
                {factor.likelihood.replace('_', ' ')}
              </span>
            </div>
            <p className="text-[#9FB0C7] leading-relaxed">
              {lang === 'hi' ? factor.evidenceHi : factor.evidenceEn}
            </p>
          </div>
        ))}
      </div>

      {/* NASA Satellite Fire Hotspot Table & Wind Alignment */}
      <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-[#E6EDF7] inline-flex items-center gap-2">
              <Compass className="h-4 w-4 text-rose-400" />
              {lang === 'hi'
                ? `सक्रिय उपग्रह आग बिंदु (${hotspots.length})`
                : `Satellite Fire Detections (${hotspots.length} found · ${upwindCount} upwind)`}
            </h3>
            <p className="text-[11px] text-[#9FB0C7]">
              Wind arriving at {snapshot.location.name}: {snapshot.weather.windSpeedKmh ?? '--'} km/h from{' '}
              {degreesToCompass(snapshot.weather.windDirectionDeg)} · Feed:{' '}
              {firmsKeyConfigured ? 'NASA FIRMS VIIRS + NASA EONET' : 'NASA EONET Wildfire Feed'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setOnlyUpwind((v) => !v)}
            className={`min-h-[32px] rounded-lg border px-3 text-xs font-semibold inline-flex items-center gap-1.5 ${
              onlyUpwind ? 'border-rose-400 bg-rose-500/20 text-rose-200' : 'border-white/12 bg-[#101A2C] text-[#9FB0C7]'
            }`}
          >
            <Wind className="h-3.5 w-3.5" />
            <span>{onlyUpwind ? 'Showing Upwind Only' : 'Filter Upwind Risks'}</span>
          </button>
        </div>

        {hotspotsLoading ? (
          <p className="text-xs text-[#38BDF8]">Scanning NASA satellite fire feeds...</p>
        ) : filteredHotspots.length === 0 ? (
          <p className="rounded-xl border border-white/10 bg-[#101A2C] px-4 py-3 text-xs text-[#9FB0C7]">
            No active satellite thermal/wildfire detections found within {radiusKm} km ({days}d window) matching current filter.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {filteredHotspots.slice(0, 9).map((h) => (
              <div
                key={h.id}
                className={`rounded-xl border p-3 text-xs space-y-1 ${
                  h.upwindRisk === 'upwind'
                    ? 'border-rose-400/45 bg-rose-500/10'
                    : 'border-white/10 bg-[#101A2C]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#E6EDF7] truncate">{h.title}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      h.upwindRisk === 'upwind'
                        ? 'bg-rose-500/25 text-rose-200'
                        : 'bg-[#182947] text-[#9FB0C7]'
                    }`}
                  >
                    {h.upwindRisk}
                  </span>
                </div>
                <p className="font-mono-tabular text-[11px] text-[#9FB0C7]">
                  {h.distanceKm} km ({degreesToCompass(h.bearingDeg)}) · {h.source}
                </p>
                <p className="font-mono-tabular text-[10px] text-[#9FB0C7]">
                  {h.latitude}°, {h.longitude}° · {h.acqDateIso.slice(0, 10)}
                </p>
              </div>
            ))}
          </div>
        )}

        <p className="flex items-start gap-1.5 text-[11px] text-[#9FB0C7] pt-1">
          <Info className="h-3.5 w-3.5 shrink-0 text-[#38BDF8] mt-0.5" />
          <span>
            Satellite fire markers indicate thermal anomalies observed from orbit (distinct from ground-level CAMS or Sensor.Community PM readings). Upwind proximity suggests possible smoke transport but does not prove single-source attribution.
          </span>
        </p>
      </div>
    </section>
  );
}
