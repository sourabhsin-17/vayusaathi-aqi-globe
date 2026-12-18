import { useEffect, useMemo, useState } from 'react';
import { Calculator, Check, ChevronDown, ChevronUp, SlidersHorizontal } from 'lucide-react';
import { t } from '../lib/i18n';
import { calculateWhatIfImpact } from '../lib/impactFormulas';
import { calculateExposureScenarios } from '../lib/intelEngine';
import type { AirQualitySnapshot, HouseholdProfile, WhatIfChoices } from '../types/vayu';

interface WhatIfCalculatorProps {
  snapshot: AirQualitySnapshot;
  profile: HouseholdProfile;
}

export function WhatIfCalculator({ snapshot, profile }: WhatIfCalculatorProps) {
  const lang = profile.language;
  const isHi = lang === 'hi';
  const [showFormulas, setShowFormulas] = useState(false);
  const [adherenceDays, setAdherenceDays] = useState<number>(5);
  const [choices, setChoices] = useState<WhatIfChoices>({
    switchToTransit: profile.commuteMode === 'car' || profile.commuteMode === 'two_wheeler',
    combineErrands: true,
    runPurifier: profile.hasAirPurifier,
    shiftOutdoorActivity: true,
    wearN95Mask: false,
    sealAndDampMop: true,
  });

  useEffect(() => {
    setChoices((prev) => ({
      ...prev,
      switchToTransit: profile.commuteMode === 'car' || profile.commuteMode === 'two_wheeler',
      runPurifier: profile.hasAirPurifier,
    }));
  }, [profile.commuteMode, profile.hasAirPurifier]);

  const result = useMemo(
    () => calculateWhatIfImpact(choices, snapshot, profile),
    [choices, snapshot, profile]
  );

  const scenarios = useMemo(() => calculateExposureScenarios(snapshot), [snapshot]);

  const scaleFactor = adherenceDays / 5;
  const adjustedWeeklyCo2 = Number((result.weeklyCo2SavedKg * scaleFactor).toFixed(1));
  const adjustedMonthlyCo2 = Number((result.monthlyCo2SavedKg * scaleFactor).toFixed(1));

  const baselineDose = Math.max(1, result.estimatedBaselineDoseIndex);
  const adjustedDosePct = Math.max(
    12,
    Math.min(100, Math.round((result.estimatedAdjustedDoseIndex / baselineDose) * 100))
  );

  const toggleItems: Array<{
    key: keyof WhatIfChoices;
    labelEn: string;
    labelHi: string;
    hintEn: string;
    hintHi: string;
  }> = [
    {
      key: 'switchToTransit',
      labelEn:
        profile.commuteMode === 'metro'
          ? 'Replace 1–2 commute days with WFH'
          : 'Switch commute to Metro / AC Bus',
      labelHi:
        profile.commuteMode === 'metro'
          ? 'सप्ताह में 1–2 दिन घर से काम (WFH)'
          : 'आवागमन के लिए मेट्रो / बस चुनें',
      hintEn: `${profile.oneWayDistanceKm} km one-way`,
      hintHi: `${profile.oneWayDistanceKm} किमी दूरी`,
    },
    {
      key: 'combineErrands',
      labelEn: 'Combine errands into one trip',
      labelHi: 'बाहरी काम एक ट्रिप में जोड़ें',
      hintEn: '3 fewer trips/wk',
      hintHi: '3 कम ट्रिप/सप्ताह',
    },
    {
      key: 'shiftOutdoorActivity',
      labelEn: `Shift outdoor time to ${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}`,
      labelHi: `बाहरी समय ${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel} पर रखें`,
      hintEn: `${snapshot.cleanestWindow.avgPm25} vs ${snapshot.worstWindow.avgPm25} µg/m³`,
      hintHi: `${snapshot.cleanestWindow.avgPm25} बनाम ${snapshot.worstWindow.avgPm25} µg/m³`,
    },
    {
      key: 'runPurifier',
      labelEn: `Run HEPA purifier (${profile.roomSizeSqFt} sq ft)`,
      labelHi: `HEPA प्यूरीफायर (${profile.roomSizeSqFt} sq ft)`,
      hintEn: 'Keep windows shut',
      hintHi: 'खिड़कियां बंद रखें',
    },
    {
      key: 'wearN95Mask',
      labelEn: 'Wear fitted N95 / FFP2 outdoors',
      labelHi: 'बाहर फिटेड N95/FFP2 पहनें',
      hintEn: 'Excludes cloth masks',
      hintHi: 'कपड़े के मास्क नहीं',
    },
    {
      key: 'sealAndDampMop',
      labelEn: 'Seal gaps, damp mop & stop incense',
      labelHi: 'दरारें सील, गीला पोंछा व धुआं बंद',
      hintEn: 'No cost',
      hintHi: 'निःशुल्क',
    },
  ];

  const applyPreset = (preset: 'zero_cost' | 'commuter' | 'full_shield') => {
    if (preset === 'zero_cost') {
      setChoices({
        switchToTransit: false,
        combineErrands: true,
        runPurifier: false,
        shiftOutdoorActivity: true,
        wearN95Mask: false,
        sealAndDampMop: true,
      });
    } else if (preset === 'commuter') {
      setChoices({
        switchToTransit: true,
        combineErrands: true,
        runPurifier: profile.hasAirPurifier,
        shiftOutdoorActivity: false,
        wearN95Mask: true,
        sealAndDampMop: false,
      });
    } else {
      setChoices({
        switchToTransit: true,
        combineErrands: true,
        runPurifier: true,
        shiftOutdoorActivity: true,
        wearN95Mask: true,
        sealAndDampMop: true,
      });
    }
  };

  const toggle = (key: keyof WhatIfChoices) => {
    setChoices((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <section id="what-if" aria-label={t(lang, 'whatIfTitle')} className="space-y-4">
      <div>
        <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
          09. {isHi ? 'प्रभाव व जोखिम सिम्युलेटर' : 'What-If Exposure Simulator'}
        </p>
        <h2 className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display">
          {t(lang, 'whatIfTitle')}
        </h2>
      </div>

      <div className="obsidian-surface rounded-3xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9FB0C7] mr-1">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
              <span>{isHi ? 'प्रीसेट:' : 'Presets:'}</span>
            </span>
            <button
              type="button"
              onClick={() => applyPreset('zero_cost')}
              className="min-h-[32px] rounded-lg border border-white/12 bg-[#0C1322] px-3 py-1 text-xs font-semibold text-[#E6EDF7] hover:border-[#38BDF8]/60 hover:bg-[#182947] whitespace-nowrap"
            >
              {isHi ? 'निःशुल्क आदतें' : 'Free Habits'}
            </button>
            <button
              type="button"
              onClick={() => applyPreset('commuter')}
              className="min-h-[32px] rounded-lg border border-white/12 bg-[#0C1322] px-3 py-1 text-xs font-semibold text-[#E6EDF7] hover:border-[#38BDF8]/60 hover:bg-[#182947] whitespace-nowrap"
            >
              {isHi ? 'सफर बदलाव' : 'Commute Shift'}
            </button>
            <button
              type="button"
              onClick={() => applyPreset('full_shield')}
              className="min-h-[32px] rounded-lg border border-white/12 bg-[#0C1322] px-3 py-1 text-xs font-semibold text-[#E6EDF7] hover:border-[#38BDF8]/60 hover:bg-[#182947] whitespace-nowrap"
            >
              {isHi ? 'पूर्ण सुरक्षा' : 'Full Stack'}
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <label htmlFor="adherence-days" className="font-semibold text-[#9FB0C7] whitespace-nowrap">
              {isHi ? 'सप्ताह के दिन:' : 'Days / week:'}{' '}
              <span className="font-mono-tabular text-[#38BDF8]">{adherenceDays}d</span>
            </label>
            <input
              id="adherence-days"
              type="range"
              min={1}
              max={7}
              value={adherenceDays}
              onChange={(e) => setAdherenceDays(Number(e.target.value))}
              className="w-28 accent-[#38BDF8] cursor-pointer"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            <p className="text-sm font-semibold text-[#E6EDF7]">
              {isHi ? 'दैनिक विकल्प चुनें:' : 'Daily choices:'}
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {toggleItems.map((item) => {
                const checked = choices[item.key];
                const stepMetric = result.breakdown.find((b) => b.key === item.key);
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    onClick={() => toggle(item.key)}
                    className={`flex min-h-[72px] flex-col justify-between rounded-2xl border p-3.5 text-left transition-colors ${
                      checked
                        ? 'border-[#38BDF8] bg-[#182947]'
                        : 'border-white/10 bg-[#0C1322]/80 hover:border-white/25 hover:bg-[#142138]'
                    }`}
                  >
                    <div className="flex w-full items-start justify-between gap-2.5">
                      <span className="text-xs font-semibold text-[#E6EDF7] leading-snug">
                        {isHi ? item.labelHi : item.labelEn}
                      </span>
                      <span
                        aria-hidden="true"
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          checked
                            ? 'border-[#38BDF8] bg-[#38BDF8] text-[#0C1322]'
                            : 'border-white/20 bg-[#0C1322]'
                        }`}
                      >
                        {checked ? <Check className="h-3 w-3 text-[#0C1322]" /> : null}
                      </span>
                    </div>

                    <div className="mt-2 flex w-full items-center justify-between gap-2 text-[11px]">
                      <span className="text-[#9FB0C7]">
                        {isHi ? item.hintHi : item.hintEn}
                      </span>
                      {checked && stepMetric ? (
                        <span className="font-mono-tabular font-semibold text-[#5DCAA5] shrink-0">
                          -{stepMetric.exposureReductionPct}%
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            aria-live="polite"
            className="flex flex-col justify-between rounded-2xl border border-[#38BDF8]/25 bg-[#182947] p-6 text-[#E6EDF7] lg:col-span-5"
          >
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#38BDF8]">
                <Calculator className="h-4 w-4" aria-hidden="true" />
                <span>{isHi ? 'अनुमानित दैनिक प्रभाव' : 'Estimated Combined Impact'}</span>
              </div>

              <div className="grid grid-cols-2 gap-4 border-b border-white/15 pb-4">
                <div>
                  <span className="text-xs text-[#9FB0C7]">
                    {isHi ? 'PM2.5 संपर्क में कमी (अनुमान)' : 'Exposure drop (est.)'}
                  </span>
                  <p className="mt-1 text-3xl font-extrabold font-mono-tabular text-[#5DCAA5]">
                    -{result.totalExposureReductionPct}%
                  </p>
                  <p className="mt-0.5 text-[11px] font-mono-tabular text-[#9FB0C7]">
                    ~{result.estimatedBaselineDoseIndex} → ~{result.estimatedAdjustedDoseIndex} µg/m³ eq.
                  </p>
                </div>

                <div>
                  <span className="text-xs text-[#9FB0C7]">
                    {isHi ? `CO2 बचत (${adherenceDays} दिन/सप्ताह)` : `CO2 saved (${adherenceDays}d/wk)`}
                  </span>
                  <p className="mt-1 text-3xl font-extrabold font-mono-tabular text-[#E6EDF7]">
                    {adjustedWeeklyCo2} <span className="text-sm font-semibold text-[#38BDF8]">kg/wk</span>
                  </p>
                  <p className="mt-0.5 text-[11px] font-mono-tabular text-[#9FB0C7]">
                    ~{adjustedMonthlyCo2} kg / month
                  </p>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-white/12 bg-[#0C1322]/75 p-3.5 text-xs">
                <div className="flex items-center justify-between font-mono-tabular text-[11px] text-[#9FB0C7]">
                  <span>{isHi ? 'सामान्य संपर्क' : 'Baseline routine dose'}</span>
                  <span>~{result.estimatedBaselineDoseIndex} µg/m³ eq.</span>
                </div>
                <div className="h-2 w-full rounded-full bg-white/15 overflow-hidden">
                  <div className="h-full w-full rounded-full bg-white/40" />
                </div>

                <div className="flex items-center justify-between font-mono-tabular text-[11px] text-[#5DCAA5] pt-1">
                  <span>{isHi ? 'बदलाव के साथ' : 'With active adjustments'}</span>
                  <span>~{result.estimatedAdjustedDoseIndex} µg/m³ eq.</span>
                </div>
                <div className="h-2 w-full rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#5DCAA5] transition-all duration-300"
                    style={{ width: `${adjustedDosePct}%` }}
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              aria-expanded={showFormulas}
              onClick={() => setShowFormulas((prev) => !prev)}
              className="mt-4 inline-flex min-h-[42px] items-center justify-between rounded-xl bg-[#38BDF8] px-4 py-2 text-xs font-bold text-[#0C1322] hover:bg-[#7DD3FC]"
            >
              <span>{t(lang, 'howCalculated')}</span>
              {showFormulas ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Interactive Activity & Exposure Scenarios */}
        <div className="border-t border-white/10 pt-5 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#38BDF8]">
            {isHi ? 'गतिविधि के अनुसार अनुमानित जोखिम तुलना' : 'Activity Scenario Exposure Comparator (vs Staying Indoors)'}
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {scenarios.map((sc) => (
              <div
                key={sc.id}
                className="rounded-xl border border-white/12 bg-[#0C1322] p-3 text-xs space-y-1"
              >
                <p className="font-semibold text-[#E6EDF7]">{isHi ? sc.labelHi : sc.labelEn}</p>
                <div className="flex items-center justify-between font-mono-tabular text-[11px]">
                  <span className="text-[#9FB0C7]">
                    {sc.durationMin}m · ~{sc.effectivePm25} µg/m³
                  </span>
                  <span
                    className={`font-bold ${
                      sc.deltaVsBaselinePct <= 0
                        ? 'text-[#5DCAA5]'
                        : sc.deltaVsBaselinePct <= 120
                        ? 'text-amber-300'
                        : 'text-rose-300'
                    }`}
                  >
                    {sc.estimatedDoseIndex} dose ({sc.deltaVsBaselinePct > 0 ? `+${sc.deltaVsBaselinePct}%` : `${sc.deltaVsBaselinePct}%`})
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {showFormulas ? (
          <div className="space-y-2.5 border-t border-white/10 pt-4">
            <p className="text-xs text-[#9FB0C7] leading-relaxed">{result.assumptionsAndLimits}</p>
            <h3 className="text-xs font-semibold text-[#E6EDF7]">
              {isHi ? 'गणना विवरण' : 'Formula Breakdown'}
            </h3>
            <ul className="space-y-2">
              {result.breakdown.map((step) => (
                <li key={step.key} className="rounded-xl border border-white/10 bg-[#0C1322]/85 p-3.5 text-xs text-[#9FB0C7]">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#E6EDF7]">
                    <span>{step.label}</span>
                    <span className="font-mono-tabular text-[#5DCAA5]">
                      -{step.exposureReductionPct}% dose · {(step.co2SavedKgPerWeek * scaleFactor).toFixed(1)} kg CO2/wk
                    </span>
                  </div>
                  <p className="mt-1 font-mono-tabular text-[11px] text-[#9FB0C7] leading-relaxed">{step.formula}</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
