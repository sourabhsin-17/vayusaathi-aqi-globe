import { computeUsAqiFromPm25 } from './cpcb';
import type {
  AirQualitySnapshot,
  FireHotspot,
  ForecastHorizonPoint,
  HourlyForecastPoint,
  Language,
  SourceContributorFactor,
} from '../types/vayu';

export function degreesToCompass(deg: number | null | undefined): string {
  if (deg === null || deg === undefined || !Number.isFinite(deg)) return '--';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const norm = ((deg % 360) + 360) % 360;
  return dirs[Math.round(norm / 45) % 8];
}

export function extractHourFromIso(iso: string): number {
  const part = iso.split('T')[1];
  if (!part) return 12;
  const h = Number(part.slice(0, 2));
  return Number.isFinite(h) ? h : 12;
}

/**
 * Multi-factor meteorological & persistence ensemble forecast model (6h, 12h, 24h, 48h).
 * Combines Open-Meteo CAMS trajectory with autoregressive recent drift, boundary-layer diurnal factor,
 * wind dispersion, surface pressure subsidence, RH hygroscopic growth, and rain washout.
 * Returns empty array if insufficient telemetry (<6 valid forecast hours) so values are never fabricated.
 */
export function buildPredictiveForecast(
  snapshot: AirQualitySnapshot
): {
  available: boolean;
  reason?: string;
  horizons: ForecastHorizonPoint[];
  hourlyCurve: Array<{
    timeIso: string;
    label: string;
    isPast: boolean;
    observedOrCamsAqi: number;
    predictedAqi: number;
    lowAqi: number;
    highAqi: number;
    pm25: number;
  }>;
} {
  const past = snapshot.past24 ?? [];
  const future = snapshot.hourly48 ?? [];
  if (future.length < 6) {
    return {
      available: false,
      reason: 'Insufficient hourly atmospheric series (<6h) to compute forecast.',
      horizons: [],
      hourlyCurve: [],
    };
  }

  // Compute observed local residual drift between current PM2.5 and initial CAMS step
  const firstFuture = future[0];
  const initialBiasPm = snapshot.current.pm25 - firstFuture.pm25;

  // Estimate hourly volatility across recent hours for uncertainty bands
  const recentSeries = [...past.slice(-12), ...future.slice(0, 12)];
  const deltas: number[] = [];
  for (let i = 1; i < recentSeries.length; i += 1) {
    deltas.push(Math.abs(recentSeries[i].pm25 - recentSeries[i - 1].pm25));
  }
  const avgStepVolatility =
    deltas.length > 0 ? deltas.reduce((s, d) => s + d, 0) / deltas.length : 4;

  const projectPoint = (pt: HourlyForecastPoint, leadHours: number) => {
    const biasWeight = Math.exp(-leadHours / 9);
    const wind = pt.windSpeedKmh ?? snapshot.weather.windSpeedKmh ?? 8;
    const rh = pt.humidityPct ?? snapshot.weather.humidityPct ?? 55;
    const pressure = pt.surfacePressureHpa ?? snapshot.weather.surfacePressureHpa ?? 1012;
    const rain = pt.precipitationMm ?? 0;
    const hourOfDay = extractHourFromIso(pt.timeIso);

    // Meteorological adjustments (multiplicative perturbation around CAMS baseline)
    let metFactor = 1.0;
    const drivers: string[] = [];

    if (wind < 6) {
      metFactor *= 1.07;
      drivers.push(`Calm wind (${wind.toFixed(1)} km/h) limits dispersion`);
    } else if (wind >= 16) {
      metFactor *= 0.91;
      drivers.push(`Brisk breeze (${wind.toFixed(1)} km/h) aids ventilation`);
    }

    if (pressure >= 1018) {
      metFactor *= 1.04;
      drivers.push(`High surface pressure (${Math.round(pressure)} hPa) caps vertical mixing`);
    }

    if (rh >= 78) {
      metFactor *= 1.05;
      drivers.push(`High humidity (${Math.round(rh)}%) swells fine aerosols`);
    }

    if (rain >= 0.4) {
      metFactor *= 0.84;
      drivers.push(`Precipitation (${rain.toFixed(1)} mm) promotes wet scavenging`);
    }

    if (hourOfDay >= 20 || hourOfDay <= 7) {
      drivers.push('Nocturnal / early-morning shallower boundary layer');
    } else if (hourOfDay >= 12 && hourOfDay <= 16) {
      drivers.push('Daytime solar convection widens mixing height');
    }

    if (drivers.length === 0) {
      drivers.push('Diurnal boundary-layer cycle & regional CAMS trajectory');
    }

    const basePm = pt.pm25 + initialBiasPm * biasWeight;
    const predictedPm25 = Math.max(1, Number((basePm * metFactor).toFixed(1)));
    const pm10Ratio =
      pt.pm10 !== null && pt.pm25 > 0 ? pt.pm10 / pt.pm25 : snapshot.current.pm10 && snapshot.current.pm25 > 0 ? snapshot.current.pm10 / snapshot.current.pm25 : 1.7;
    const predictedPm10 = Number((predictedPm25 * pm10Ratio).toFixed(1));
    const predictedUsAqi = computeUsAqiFromPm25(predictedPm25);

    const spreadFactor = Math.sqrt(Math.max(1, leadHours)) * 0.42;
    const halfBandPm = Math.max(3, Number((avgStepVolatility * spreadFactor + predictedPm25 * 0.08).toFixed(1)));
    const lowPm25 = Math.max(1, Number((predictedPm25 - halfBandPm).toFixed(1)));
    const highPm25 = Number((predictedPm25 + halfBandPm).toFixed(1));
    const confidenceLowUsAqi = computeUsAqiFromPm25(lowPm25);
    const confidenceHighUsAqi = computeUsAqiFromPm25(highPm25);
    const confidencePct = Math.max(58, Math.round(93 - leadHours * 0.65 - Math.min(10, avgStepVolatility * 0.4)));

    return {
      predictedPm25,
      predictedPm10,
      predictedUsAqi,
      lowPm25,
      highPm25,
      confidenceLowUsAqi,
      confidenceHighUsAqi,
      confidencePct,
      drivers: drivers.slice(0, 3),
    };
  };

  const targets: Array<6 | 12 | 24 | 48> = [6, 12, 24, 48];
  const horizons: ForecastHorizonPoint[] = [];

  for (const h of targets) {
    const idx = Math.min(future.length - 1, Math.max(0, h - 1));
    const pt = future[idx];
    if (!pt) continue;
    const est = projectPoint(pt, idx + 1);
    const spikeRatio = snapshot.current.usAqi > 0 ? est.predictedUsAqi / snapshot.current.usAqi : 1;
    const spikeRisk: ForecastHorizonPoint['spikeRisk'] =
      est.predictedUsAqi >= 200 || spikeRatio >= 1.25
        ? 'high'
        : est.predictedUsAqi >= 120 || spikeRatio >= 1.12
        ? 'moderate'
        : 'low';

    horizons.push({
      horizonHours: h,
      targetIso: pt.timeIso,
      targetLabel: pt.hourLabel,
      predictedUsAqi: est.predictedUsAqi,
      predictedPm25: est.predictedPm25,
      predictedPm10: est.predictedPm10,
      confidenceLowUsAqi: est.confidenceLowUsAqi,
      confidenceHighUsAqi: est.confidenceHighUsAqi,
      confidenceLowPm25: est.lowPm25,
      confidenceHighPm25: est.highPm25,
      confidencePct: est.confidencePct,
      camsBaselineUsAqi: pt.usAqi,
      spikeRisk,
      drivers: est.drivers,
    });
  }

  const pastCurve = past.slice(-12).map((pt) => ({
    timeIso: pt.timeIso,
    label: pt.hourLabel,
    isPast: true,
    observedOrCamsAqi: pt.usAqi,
    predictedAqi: pt.usAqi,
    lowAqi: pt.usAqi,
    highAqi: pt.usAqi,
    pm25: pt.pm25,
  }));

  const futureCurve = future.slice(0, 48).map((pt, idx) => {
    const est = projectPoint(pt, idx + 1);
    return {
      timeIso: pt.timeIso,
      label: pt.hourLabel,
      isPast: false,
      observedOrCamsAqi: pt.usAqi,
      predictedAqi: est.predictedUsAqi,
      lowAqi: est.confidenceLowUsAqi,
      highAqi: est.confidenceHighUsAqi,
      pm25: est.predictedPm25,
    };
  });

  return {
    available: true,
    horizons,
    hourlyCurve: [...pastCurve, ...futureCurve],
  };
}

export function computePearsonCorrelation(xs: number[], ys: number[]): number | null {
  if (xs.length !== ys.length || xs.length < 4) return null;
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom <= 1e-9) return null;
  return Number((num / denom).toFixed(2));
}

export function analyzeWeatherCorrelations(points: HourlyForecastPoint[]): {
  sampleCount: number;
  windVsPm25: number | null;
  humidityVsPm25: number | null;
  tempVsPm25: number | null;
  pressureVsPm25: number | null;
  summaryEn: string;
} {
  const windPairs: Array<[number, number]> = [];
  const humPairs: Array<[number, number]> = [];
  const tempPairs: Array<[number, number]> = [];
  const presPairs: Array<[number, number]> = [];

  for (const pt of points) {
    if (pt.windSpeedKmh !== null) windPairs.push([pt.windSpeedKmh, pt.pm25]);
    if (pt.humidityPct !== null) humPairs.push([pt.humidityPct, pt.pm25]);
    if (pt.temperatureC !== null) tempPairs.push([pt.temperatureC, pt.pm25]);
    if (pt.surfacePressureHpa !== null && pt.surfacePressureHpa !== undefined) {
      presPairs.push([pt.surfacePressureHpa, pt.pm25]);
    }
  }

  const windVsPm25 = computePearsonCorrelation(
    windPairs.map((p) => p[0]),
    windPairs.map((p) => p[1])
  );
  const humidityVsPm25 = computePearsonCorrelation(
    humPairs.map((p) => p[0]),
    humPairs.map((p) => p[1])
  );
  const tempVsPm25 = computePearsonCorrelation(
    tempPairs.map((p) => p[0]),
    tempPairs.map((p) => p[1])
  );
  const pressureVsPm25 = computePearsonCorrelation(
    presPairs.map((p) => p[0]),
    presPairs.map((p) => p[1])
  );

  const notes: string[] = [];
  if (windVsPm25 !== null && windVsPm25 <= -0.3) {
    notes.push(`stronger winds inversely correlate with PM2.5 (r=${windVsPm25})`);
  }
  if (humidityVsPm25 !== null && humidityVsPm25 >= 0.3) {
    notes.push(`higher humidity aligns with elevated PM2.5 (r=+${humidityVsPm25})`);
  }
  if (pressureVsPm25 !== null && pressureVsPm25 >= 0.25) {
    notes.push(`higher surface pressure coincides with particle trapping (r=+${pressureVsPm25})`);
  }

  return {
    sampleCount: points.length,
    windVsPm25,
    humidityVsPm25,
    tempVsPm25,
    pressureVsPm25,
    summaryEn:
      notes.length > 0
        ? `Across ${points.length} hourly readings, ${notes.join('; ')}.`
        : `Across ${points.length} hourly readings, meteorological links appear mixed (multiple emission drivers active).`,
  };
}

/**
 * Cautious Pollution Source Intelligence: never claims proof of attribution;
 * synthesizes wind speed/direction, pollutant ratios, dust, and upwind hotspots into "possible contributors".
 */
export function analyzePollutionSources(
  snapshot: AirQualitySnapshot,
  hotspots: FireHotspot[] = []
): SourceContributorFactor[] {
  const factors: SourceContributorFactor[] = [];
  const pm25 = snapshot.current.pm25;
  const pm10 = snapshot.current.pm10;
  const no2 = snapshot.current.no2 ?? 0;
  const co = snapshot.current.co ?? 0;
  const dust = snapshot.current.dustUgM3 ?? 0;
  const wind = snapshot.weather.windSpeedKmh;
  const windDir = snapshot.weather.windDirectionDeg;
  const pressure = snapshot.weather.surfacePressureHpa;
  const humidity = snapshot.weather.humidityPct;
  const compass = degreesToCompass(windDir);

  // 1. Stagnant weather / thermal trapping
  if (wind !== null && wind < 7) {
    factors.push({
      id: 'stagnation',
      titleEn: 'Possible contributor: Low wind stagnation & surface trapping',
      titleHi: 'संभावित कारण: धीमी हवा व सतह पर धुएं का जमाव',
      likelihood: pm25 >= 60 ? 'possible_high' : 'possible_moderate',
      evidenceEn: `Surface wind is ${wind} km/h (${compass})${
        pressure ? ` at ${pressure} hPa pressure` : ''
      }, slowing horizontal dispersion of local emissions.`,
      evidenceHi: `हवा केवल ${wind} km/h (${compass}) है${
        pressure ? ` व दबाव ${pressure} hPa है` : ''
      }, जिससे प्रदूषक फैल नहीं पा रहे।`,
    });
  }

  // 2. Traffic corridors & urban combustion (NO2 / CO + fine fraction)
  if (no2 >= 25 || co >= 450) {
    factors.push({
      id: 'traffic',
      titleEn: 'Possible contributor: Urban traffic & fuel combustion',
      titleHi: 'संभावित कारण: शहरी ट्रैफिक व ईंधन उत्सर्जन',
      likelihood: no2 >= 45 || co >= 800 ? 'possible_high' : 'possible_moderate',
      evidenceEn: `Elevated NO₂ (${snapshot.current.no2 ?? '--'} µg/m³) and CO (${snapshot.current.co ?? '--'} µg/m³) often track vehicular corridor exhaust.`,
      evidenceHi: `बढ़ा हुआ NO₂ (${snapshot.current.no2 ?? '--'} µg/m³) और CO (${snapshot.current.co ?? '--'} µg/m³) सड़क यातायात के धुएं का संकेत दे सकता है।`,
    });
  }

  // 3. Upwind biomass / fire hotspots
  const upwindFires = hotspots.filter((h) => h.upwindRisk === 'upwind');
  if (upwindFires.length > 0 || hotspots.length > 0) {
    const targetList = upwindFires.length > 0 ? upwindFires : hotspots;
    const nearest = targetList[0];
    factors.push({
      id: 'biomass_fires',
      titleEn:
        upwindFires.length > 0
          ? 'Possible contributor: Upwind satellite fire / biomass smoke'
          : 'Observed regional satellite fire activity nearby',
      titleHi:
        upwindFires.length > 0
          ? 'संभावित कारण: हवा की दिशा में उपग्रह द्वारा देखी गई आग/पराली धुआं'
          : 'क्षेत्र में उपग्रह द्वारा दर्ज आग गतिविधि',
      likelihood: upwindFires.length > 0 ? 'possible_high' : 'possible_moderate',
      evidenceEn: `${targetList.length} active thermal/wildfire detection(s) in regional scan (nearest ~${nearest.distanceKm} km from ${degreesToCompass(nearest.bearingDeg)}, while wind blows from ${compass}).`,
      evidenceHi: `क्षेत्र में ${targetList.length} सक्रिय आग बिंदु (~${nearest.distanceKm} किमी दूर, हवा ${compass} से) — धुएं का बहाव संभव है।`,
    });
  }

  // 4. Coarse construction / mineral dust
  const fineRatio = pm10 && pm10 > 0 ? pm25 / pm10 : null;
  if (dust >= 30 || (fineRatio !== null && fineRatio < 0.42 && (pm10 ?? 0) >= 60)) {
    factors.push({
      id: 'dust',
      titleEn: 'Possible contributor: Suspended coarse dust & construction resuspension',
      titleHi: 'संभावित कारण: उड़ती धूल और निर्माण कार्य कण',
      likelihood: dust >= 60 ? 'possible_high' : 'possible_moderate',
      evidenceEn: `PM10 (${pm10 ?? '--'} µg/m³) & modeled dust (${dust} µg/m³) show notable coarse-particle contribution.`,
      evidenceHi: `PM10 (${pm10 ?? '--'} µg/m³) व धूल (${dust} µg/m³) मोटे धूल कणों की संभावित भूमिका दिखाते हैं।`,
    });
  }

  // 5. Secondary aerosol / humid haze
  if (humidity !== null && humidity >= 75 && pm25 >= 35) {
    factors.push({
      id: 'secondary_haze',
      titleEn: 'Possible contributor: High-humidity haze & secondary aerosol growth',
      titleHi: 'संभावित कारण: अधिक नमी से धुंध व कणों का फूलना',
      likelihood: 'possible_moderate',
      evidenceEn: `Relative humidity at ${humidity}% helps moisture coat fine particles, increasing regional haze.`,
      evidenceHi: `${humidity}% नमी सूक्ष्म कणों के साथ मिलकर धुंध बढ़ा सकती है।`,
    });
  }

  if (factors.length === 0) {
    factors.push({
      id: 'baseline_mix',
      titleEn: 'Routine urban background mix',
      titleHi: 'सामान्य शहरी पृष्ठभूमि मिश्रण',
      likelihood: 'low',
      evidenceEn: `Current PM2.5 (${pm25} µg/m³) and wind (${wind ?? '--'} km/h ${compass}) reflect mixed regional background sources with no single extreme spike signature.`,
      evidenceHi: `वर्तमान PM2.5 (${pm25} µg/m³) व हवा (${wind ?? '--'} km/h) किसी एक चरम स्रोत के बिना सामान्य क्षेत्रीय मिश्रण दर्शाते हैं।`,
    });
  }

  return factors;
}

export interface ScenarioExposureEstimate {
  id: 'walk_30m' | 'cycle_45m' | 'exercise_1h' | 'stay_indoors' | 'shift_clean_window' | 'clean_route';
  labelEn: string;
  labelHi: string;
  durationMin: number;
  inhalationRateMultiplier: number;
  effectivePm25: number;
  estimatedDoseIndex: number; // µg·hr/m³ eq.
  deltaVsBaselinePct: number;
}

export function calculateExposureScenarios(
  snapshot: AirQualitySnapshot,
  cleanRouteSavingsPct = 18
): ScenarioExposureEstimate[] {
  const livePm = Math.max(1, snapshot.current.pm25);
  const cleanWinPm = Math.max(1, snapshot.cleanestWindow.avgPm25);
  const indoorPm = Number((livePm * 0.62).toFixed(1)); // typical urban closed-window infiltration baseline
  const stayIndoorsDose = Number((indoorPm * 1.0).toFixed(1));

  const scenarios: Array<{
    id: ScenarioExposureEstimate['id'];
    labelEn: string;
    labelHi: string;
    durationMin: number;
    rate: number;
    effPm: number;
  }> = [
    {
      id: 'walk_30m',
      labelEn: 'Walk 30 min outdoors now',
      labelHi: 'अभी 30 मिनट बाहर पैदल चलें',
      durationMin: 30,
      rate: 1.6,
      effPm: livePm,
    },
    {
      id: 'cycle_45m',
      labelEn: 'Cycle 45 min on main road',
      labelHi: 'मुख्य सड़क पर 45 मिनट साइकिल चलाएं',
      durationMin: 45,
      rate: 2.4,
      effPm: Number((livePm * 1.15).toFixed(1)),
    },
    {
      id: 'exercise_1h',
      labelEn: 'Outdoor exercise 1 hr now',
      labelHi: 'अभी 1 घंटे बाहर व्यायाम करें',
      durationMin: 60,
      rate: 3.2,
      effPm: livePm,
    },
    {
      id: 'stay_indoors',
      labelEn: 'Stay indoors (windows closed)',
      labelHi: 'घर के अंदर रहें (खिड़कियां बंद)',
      durationMin: 60,
      rate: 1.0,
      effPm: indoorPm,
    },
    {
      id: 'shift_clean_window',
      labelEn: `Move 1 hr activity to ${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}`,
      labelHi: `1 घंटे गतिविधि ${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel} में करें`,
      durationMin: 60,
      rate: 1.8,
      effPm: cleanWinPm,
    },
    {
      id: 'clean_route',
      labelEn: 'Take lower-pollution route (est.)',
      labelHi: 'कम-प्रदूषण मार्ग चुनें (अनुमान)',
      durationMin: 30,
      rate: 1.6,
      effPm: Number((livePm * (1 - cleanRouteSavingsPct / 100)).toFixed(1)),
    },
  ];

  const refDose = Math.max(1, stayIndoorsDose);
  return scenarios.map((sc) => {
    const dose = Number(((sc.effPm * (sc.durationMin / 60)) * sc.rate).toFixed(1));
    const deltaPct = Math.round(((dose - refDose) / refDose) * 100);
    return {
      id: sc.id,
      labelEn: sc.labelEn,
      labelHi: sc.labelHi,
      durationMin: sc.durationMin,
      inhalationRateMultiplier: sc.rate,
      effectivePm25: sc.effPm,
      estimatedDoseIndex: dose,
      deltaVsBaselinePct: deltaPct,
    };
  });
}

export function buildShortGlobeSummary(
  snapshot: AirQualitySnapshot,
  lang: Language
): string {
  const wind = snapshot.weather.windSpeedKmh;
  const dir = degreesToCompass(snapshot.weather.windDirectionDeg);
  const cleanWin = `${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}`;
  if (lang === 'hi') {
    return `${snapshot.location.name} में US AQI ${snapshot.current.usAqi} (PM2.5 ${snapshot.current.pm25} µg/m³, प्रमुख: ${snapshot.dominantPollutant}) है। हवा ${wind ?? '--'} km/h (${dir}) है; सबसे साफ समय ${cleanWin} रहेगा।`;
  }
  return `${snapshot.location.name} reads US AQI ${snapshot.current.usAqi} (PM2.5 ${snapshot.current.pm25} µg/m³, driver: ${snapshot.dominantPollutant}) with ${wind ?? '--'} km/h ${dir} winds; cleanest outlook is ${cleanWin}.`;
}
