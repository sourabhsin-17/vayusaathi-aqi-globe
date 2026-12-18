import { useMemo, useState } from 'react';
import { AlertTriangle, BrainCircuit, Info, TrendingUp } from 'lucide-react';
import { getCpcbBandByIndex } from '../lib/cpcb';
import { buildPredictiveForecast } from '../lib/intelEngine';
import type { AirQualitySnapshot, Language } from '../types/vayu';

interface AiForecastPanelProps {
  snapshot: AirQualitySnapshot;
  lang: Language;
}

export function AiForecastPanel({ snapshot, lang }: AiForecastPanelProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const forecast = useMemo(() => buildPredictiveForecast(snapshot), [snapshot]);

  const width = 760;
  const height = 230;
  const padL = 40;
  const padR = 16;
  const padT = 18;
  const padB = 34;

  const chartData = useMemo(() => {
    const pts = forecast.hourlyCurve;
    if (pts.length < 2) return null;
    const maxVal = Math.max(
      80,
      ...pts.map((p) => p.highAqi),
      ...pts.map((p) => p.observedOrCamsAqi)
    );
    const scaleX = (i: number) => padL + (i / (pts.length - 1)) * (width - padL - padR);
    const scaleY = (v: number) => height - padB - (v / maxVal) * (height - padT - padB);

    const predLine = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${scaleX(i).toFixed(1)} ${scaleY(p.predictedAqi).toFixed(1)}`)
      .join(' ');
    const camsLine = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${scaleX(i).toFixed(1)} ${scaleY(p.observedOrCamsAqi).toFixed(1)}`)
      .join(' ');

    const futureStartIdx = pts.findIndex((p) => !p.isPast);
    const bandPts = futureStartIdx >= 0 ? pts.slice(futureStartIdx) : [];
    let bandArea = '';
    if (bandPts.length > 1) {
      const top = bandPts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${scaleX(futureStartIdx + idx).toFixed(1)} ${scaleY(p.highAqi).toFixed(1)}`)
        .join(' ');
      const bottom = [...bandPts]
        .reverse()
        .map((p, idx) => {
          const origIdx = futureStartIdx + (bandPts.length - 1 - idx);
          return `L ${scaleX(origIdx).toFixed(1)} ${scaleY(p.lowAqi).toFixed(1)}`;
        })
        .join(' ');
      bandArea = `${top} ${bottom} Z`;
    }

    return { pts, maxVal, scaleX, scaleY, predLine, camsLine, bandArea, futureStartIdx };
  }, [forecast.hourlyCurve]);

  const activePoint = hoverIdx !== null ? forecast.hourlyCurve[hoverIdx] : null;
  const spikeHorizons = forecast.horizons.filter((h) => h.spikeRisk === 'high');

  return (
    <section
      id="ai-forecast"
      aria-labelledby="ai-forecast-heading"
      className="obsidian-surface rounded-3xl p-5 sm:p-7 space-y-5"
    >
      <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            {lang === 'hi' ? 'AI AQI पूर्वानुमान मॉड्यूल' : 'AI-Powered AQI Prediction'}
          </p>
          <div className="flex items-center gap-2">
            <BrainCircuit className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
            <h2 id="ai-forecast-heading" className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display">
              {lang === 'hi' ? '6 से 48 घंटे वायु गुणवत्ता पूर्वानुमान' : '6h–48h Predictive Air-Quality Forecast'}
            </h2>
          </div>
          <p className="text-xs text-[#9FB0C7]">
            {lang === 'hi'
              ? 'पृथक रूप से दर्शाया गया: CAMS मॉडल आधार बनाम मौसम-समायोजित पूर्वानुमान (अनिश्चितता सीमा सहित)।'
              : 'Weather-calibrated persistence & dispersion ensemble (distinct from observed/CAMS baseline, with uncertainty intervals).'}
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 self-start rounded-xl border border-white/12 bg-[#0C1322] px-3 py-1.5 text-[11px] text-[#9FB0C7]">
          <Info className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
          {lang === 'hi' ? 'पूर्वानुमान मॉडल अनुमान है' : 'Forecast = modeled outlook'}
        </span>
      </div>

      {!forecast.available ? (
        <div className="rounded-2xl border border-amber-400/35 bg-amber-400/10 p-4 text-xs text-amber-200">
          {forecast.reason}
        </div>
      ) : (
        <>
          {/* Spike Detection Callout */}
          {spikeHorizons.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-rose-400/40 bg-rose-500/12 px-4 py-3 text-xs text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <span>
                <strong>{lang === 'hi' ? 'संभावित प्रदूषण उछाल:' : 'Potential Pollution Spike:'}</strong>{' '}
                {spikeHorizons
                  .map((h) => `+${h.horizonHours}h (${h.targetLabel}, est. AQI ${h.predictedUsAqi})`)
                  .join(' · ')}
              </span>
            </div>
          ) : null}

          {/* Horizon Cards: 6h / 12h / 24h / 48h */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {forecast.horizons.map((h) => {
              const band = getCpcbBandByIndex(h.predictedUsAqi);
              const isHigh = h.spikeRisk === 'high';
              return (
                <div
                  key={h.horizonHours}
                  className={`rounded-2xl border p-4 space-y-2 ${
                    isHigh
                      ? 'border-rose-400/40 bg-[#182947]/80'
                      : 'border-white/12 bg-[#0C1322]/90'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono-tabular font-bold text-[#38BDF8]">+{h.horizonHours}h ({h.targetLabel})</span>
                    <span className="rounded border border-white/12 bg-[#142138] px-2 py-0.5 font-mono-tabular text-[10px] text-[#5DCAA5]">
                      {h.confidencePct}% conf.
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between">
                    <div>
                      <p className="font-mono-tabular text-2xl font-extrabold text-[#E6EDF7]">
                        {h.predictedUsAqi}
                      </p>
                      <p className="text-[11px] font-semibold text-[#9FB0C7]">
                        {lang === 'hi' ? band.labelHi : band.labelEn}
                      </p>
                    </div>
                    <div className="text-right font-mono-tabular text-[11px] text-[#9FB0C7]">
                      <p>PM2.5: <strong className="text-[#E6EDF7]">{h.predictedPm25}</strong></p>
                      <p>PM10: <strong className="text-[#E6EDF7]">{h.predictedPm10 ?? '--'}</strong></p>
                    </div>
                  </div>

                  <p className="font-mono-tabular text-[10px] text-[#9FB0C7]">
                    {lang === 'hi' ? 'अनिश्चितता सीमा:' : 'Uncertainty band:'} {h.confidenceLowUsAqi}–{h.confidenceHighUsAqi} AQI
                  </p>

                  <ul className="space-y-0.5 border-t border-white/10 pt-2 text-[11px] text-[#9FB0C7]">
                    {h.drivers.slice(0, 2).map((d, idx) => (
                      <li key={idx} className="truncate">• {d}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>

          {/* Interactive Past + Forecast SVG Chart with Confidence Interval */}
          {chartData ? (
            <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3 font-medium">
                  <span className="inline-flex items-center gap-1.5 text-[#38BDF8]">
                    <TrendingUp className="h-3.5 w-3.5" />
                    {lang === 'hi' ? 'मॉडल पूर्वानुमान (ठोस)' : 'Predicted AQI (solid)'}
                  </span>
                  <span className="text-[#9FB0C7]">
                    {lang === 'hi' ? 'पिछला/CAMS आधार (डैश्ड)' : 'Observed/CAMS (dashed)'}
                  </span>
                  <span className="text-[#5DCAA5]">
                    {lang === 'hi' ? 'अनिश्चितता बैंड (छायांकित)' : 'Confidence Range (shaded)'}
                  </span>
                </div>
                {activePoint ? (
                  <span className="font-mono-tabular text-[11px] text-[#E6EDF7]">
                    {activePoint.timeIso.replace('T', ' ')} · {activePoint.isPast ? 'Observed/CAMS' : 'Forecast'}:{' '}
                    <strong>{activePoint.predictedAqi} AQI</strong> ({activePoint.lowAqi}–{activePoint.highAqi})
                  </span>
                ) : null}
              </div>

              <svg
                viewBox={`0 0 ${width} ${height}`}
                role="img"
                aria-label="Past versus predicted AQI with confidence interval"
                className="w-full h-52 overflow-visible"
                onMouseLeave={() => setHoverIdx(null)}
              >
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const yVal = Math.round(chartData.maxVal * frac);
                  const y = chartData.scaleY(yVal);
                  return (
                    <g key={frac}>
                      <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="rgba(148,163,184,0.18)" strokeWidth={1} />
                      <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#94a3b8">
                        {yVal}
                      </text>
                    </g>
                  );
                })}

                {chartData.futureStartIdx > 0 ? (
                  <line
                    x1={chartData.scaleX(chartData.futureStartIdx)}
                    x2={chartData.scaleX(chartData.futureStartIdx)}
                    y1={padT}
                    y2={height - padB}
                    stroke="#5DCAA5"
                    strokeDasharray="3 3"
                    strokeOpacity={0.6}
                  />
                ) : null}

                {chartData.bandArea ? (
                  <path d={chartData.bandArea} fill="rgba(56, 189, 248, 0.16)" />
                ) : null}
                <path
                  d={chartData.camsLine}
                  fill="none"
                  stroke="#94a3b8"
                  strokeWidth={1.6}
                  strokeDasharray="4 4"
                />
                <path d={chartData.predLine} fill="none" stroke="#38BDF8" strokeWidth={2.4} />

                {chartData.pts.map((pt, idx) => {
                  const x = chartData.scaleX(idx);
                  const showLabel = idx === 0 || idx === chartData.pts.length - 1 || idx % 8 === 0;
                  return (
                    <g key={pt.timeIso + idx}>
                      {showLabel ? (
                        <text x={x} y={height - 10} textAnchor="middle" fontSize="9.5" fill="#94a3b8">
                          {pt.label}
                        </text>
                      ) : null}
                      <rect
                        x={x - (width - padL - padR) / chartData.pts.length / 2}
                        y={padT}
                        width={(width - padL - padR) / chartData.pts.length}
                        height={height - padT - padB}
                        fill="transparent"
                        onMouseEnter={() => setHoverIdx(idx)}
                      />
                    </g>
                  );
                })}

                {hoverIdx !== null && chartData.pts[hoverIdx] ? (
                  <circle
                    cx={chartData.scaleX(hoverIdx)}
                    cy={chartData.scaleY(chartData.pts[hoverIdx].predictedAqi)}
                    r={4.5}
                    fill="#38BDF8"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                ) : null}
              </svg>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
