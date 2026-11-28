import type { CpcbCategoryKey, CpcbEvaluation, PollutantReadings } from '../types/vayu';

interface BreakpointRow {
  cLow: number;
  cHigh: number;
  iLow: number;
  iHigh: number;
  key: CpcbCategoryKey;
  labelEn: string;
  labelHi: string;
  aqiRange: string;
  healthImpactEn: string;
  healthImpactHi: string;
}

export interface CpcbBandMetadata {
  key: CpcbCategoryKey;
  aqiRange: string;
  labelEn: string;
  labelHi: string;
  healthImpactEn: string;
  healthImpactHi: string;
}

export const CPCB_HEALTH_BANDS: CpcbBandMetadata[] = [
  {
    key: 'good',
    aqiRange: '0–50',
    labelEn: 'Good',
    labelHi: 'अच्छा (Good)',
    healthImpactEn: 'Minimal impact.',
    healthImpactHi: 'न्यूनतम प्रभाव।',
  },
  {
    key: 'satisfactory',
    aqiRange: '51–100',
    labelEn: 'Satisfactory',
    labelHi: 'संतोषजनक (Satisfactory)',
    healthImpactEn: 'Minor breathing discomfort to sensitive people.',
    healthImpactHi: 'संवेदनशील लोगों को हल्की सांस लेने में परेशानी।',
  },
  {
    key: 'moderate',
    aqiRange: '101–200',
    labelEn: 'Moderately Polluted',
    labelHi: 'मध्यम प्रदूषित (Moderately Polluted)',
    healthImpactEn:
      'Breathing discomfort for people with lung/heart disease, children, and older adults.',
    healthImpactHi:
      'फेफड़े/हृदय रोगियों, बच्चों और बुजुर्गों को सांस लेने में तकलीफ।',
  },
  {
    key: 'poor',
    aqiRange: '201–300',
    labelEn: 'Poor',
    labelHi: 'खराब (Poor)',
    healthImpactEn:
      'Breathing discomfort on prolonged exposure; discomfort for heart disease patients.',
    healthImpactHi:
      'लंबे समय तक संपर्क में रहने पर सांस लेने में तकलीफ; हृदय रोगियों को परेशानी।',
  },
  {
    key: 'very_poor',
    aqiRange: '301–400',
    labelEn: 'Very Poor',
    labelHi: 'बहुत खराब (Very Poor)',
    healthImpactEn:
      'Respiratory illness on prolonged exposure; stronger effects on lung and heart patients.',
    healthImpactHi:
      'लंबे समय तक संपर्क में रहने पर श्वसन संबंधी बीमारी; फेफड़ों और हृदय रोगियों पर गहरा असर।',
  },
  {
    key: 'severe',
    aqiRange: '401–500',
    labelEn: 'Severe',
    labelHi: 'गंभीर (Severe)',
    healthImpactEn:
      'Respiratory effects even in healthy people; serious health impacts during light physical activity or for lung/heart patients.',
    healthImpactHi:
      'स्वस्थ लोगों में भी श्वसन प्रभाव; हल्की शारीरिक गतिविधि या फेफड़े/हृदय रोगियों पर गंभीर स्वास्थ्य प्रभाव।',
  },
];

const BAND_BY_KEY: Record<CpcbCategoryKey, CpcbBandMetadata> = {
  good: CPCB_HEALTH_BANDS[0],
  satisfactory: CPCB_HEALTH_BANDS[1],
  moderate: CPCB_HEALTH_BANDS[2],
  poor: CPCB_HEALTH_BANDS[3],
  very_poor: CPCB_HEALTH_BANDS[4],
  severe: CPCB_HEALTH_BANDS[5],
};

const PM25_BREAKPOINTS: BreakpointRow[] = [
  { cLow: 0, cHigh: 30, iLow: 0, iHigh: 50, ...BAND_BY_KEY.good },
  { cLow: 30, cHigh: 60, iLow: 51, iHigh: 100, ...BAND_BY_KEY.satisfactory },
  { cLow: 60, cHigh: 90, iLow: 101, iHigh: 200, ...BAND_BY_KEY.moderate },
  { cLow: 90, cHigh: 120, iLow: 201, iHigh: 300, ...BAND_BY_KEY.poor },
  { cLow: 120, cHigh: 250, iLow: 301, iHigh: 400, ...BAND_BY_KEY.very_poor },
  { cLow: 250, cHigh: 500, iLow: 401, iHigh: 500, ...BAND_BY_KEY.severe },
];

const PM10_BREAKPOINTS: BreakpointRow[] = [
  { cLow: 0, cHigh: 50, iLow: 0, iHigh: 50, ...BAND_BY_KEY.good },
  { cLow: 50, cHigh: 100, iLow: 51, iHigh: 100, ...BAND_BY_KEY.satisfactory },
  { cLow: 100, cHigh: 250, iLow: 101, iHigh: 200, ...BAND_BY_KEY.moderate },
  { cLow: 250, cHigh: 350, iLow: 201, iHigh: 300, ...BAND_BY_KEY.poor },
  { cLow: 350, cHigh: 430, iLow: 301, iHigh: 400, ...BAND_BY_KEY.very_poor },
  { cLow: 430, cHigh: 700, iLow: 401, iHigh: 500, ...BAND_BY_KEY.severe },
];

export function getCpcbBandByIndex(subIndex: number): CpcbBandMetadata {
  const val = Number.isFinite(subIndex) ? subIndex : 0;
  if (val <= 50) return BAND_BY_KEY.good;
  if (val <= 100) return BAND_BY_KEY.satisfactory;
  if (val <= 200) return BAND_BY_KEY.moderate;
  if (val <= 300) return BAND_BY_KEY.poor;
  if (val <= 400) return BAND_BY_KEY.very_poor;
  return BAND_BY_KEY.severe;
}

export function computeSubIndex(value: number, table: BreakpointRow[]): {
  subIndex: number;
  row: BreakpointRow;
} {
  const safeVal = Number.isFinite(value) && value > 0 ? value : 0;

  for (let i = 0; i < table.length; i += 1) {
    const row = table[i];
    const isLast = i === table.length - 1;
    if (safeVal <= row.cHigh || isLast) {
      if (isLast && safeVal > row.cHigh) {
        // Linearly extend past 500 for extreme episodes
        const slope = (row.iHigh - row.iLow) / (row.cHigh - row.cLow);
        const extended = Math.round(row.iLow + (safeVal - row.cLow) * slope);
        return { subIndex: extended, row };
      }
      const span = row.cHigh - row.cLow;
      const ratio = span > 0 ? (safeVal - row.cLow) / span : 0;
      const subIndex = Math.round(row.iLow + ratio * (row.iHigh - row.iLow));
      return { subIndex, row };
    }
  }

  const last = table[table.length - 1];
  return { subIndex: 500, row: last };
}

export function getPm25CpcbCategory(pm25: number): BreakpointRow {
  return computeSubIndex(pm25, PM25_BREAKPOINTS).row;
}

export function getPm10CpcbCategory(pm10: number): BreakpointRow {
  return computeSubIndex(pm10, PM10_BREAKPOINTS).row;
}

export function estimateCpcbFromPm(pm25: number, pm10: number | null): CpcbEvaluation {
  const pm25Res = computeSubIndex(pm25, PM25_BREAKPOINTS);
  const pm10Res =
    pm10 !== null && Number.isFinite(pm10) && pm10 >= 0
      ? computeSubIndex(pm10, PM10_BREAKPOINTS)
      : null;

  const pm25Wins = !pm10Res || pm25Res.subIndex >= pm10Res.subIndex;
  const winner = pm25Wins ? pm25Res : pm10Res;

  return {
    categoryKey: winner.row.key,
    labelEn: winner.row.labelEn,
    labelHi: winner.row.labelHi,
    aqiRange: winner.row.aqiRange,
    healthImpactEn: winner.row.healthImpactEn,
    healthImpactHi: winner.row.healthImpactHi,
    estimatedSubIndex: winner.subIndex,
    pm25SubIndex: pm25Res.subIndex,
    pm10SubIndex: pm10Res ? pm10Res.subIndex : null,
    dominantPmPollutant: pm25Wins ? 'PM2.5' : 'PM10',
    attributionLabelEn: 'Estimated from model PM data (CPCB breakpoints)',
    attributionLabelHi: 'मॉडल PM डेटा से अनुमानित (CPCB मानक)',
  };
}

export function getDominantPollutantName(readings: PollutantReadings): string {
  // Compare available pollutants normalized to CPCB / WHO 24h-equivalent reference levels
  const candidates: Array<{ name: string; value: number | null; ref: number }> = [
    { name: 'PM2.5', value: readings.pm25, ref: 60 },
    { name: 'PM10', value: readings.pm10, ref: 100 },
    { name: 'NO₂', value: readings.no2, ref: 80 },
    { name: 'O₃', value: readings.o3, ref: 100 },
    { name: 'SO₂', value: readings.so2, ref: 80 },
    { name: 'CO', value: readings.co, ref: 2000 },
  ];

  const ratios = candidates
    .filter((item): item is { name: string; value: number; ref: number } =>
      item.value !== null && Number.isFinite(item.value) && item.value >= 0
    )
    .map((item) => ({ name: item.name, ratio: item.value / item.ref }));

  if (ratios.length === 0) return 'PM2.5';
  ratios.sort((a, b) => b.ratio - a.ratio);
  return ratios[0].name;
}

export interface CategoryVisualStyle {
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  accentHex: string;
  barBg: string;
  surfaceTint: string;
}

export const CPCB_CATEGORY_STYLES: Record<CpcbCategoryKey, CategoryVisualStyle> = {
  good: {
    badgeBg: 'bg-[#1D9E75]/15',
    badgeText: 'text-[#5DCAA5]',
    badgeBorder: 'border-[#1D9E75]/45',
    accentHex: '#5DCAA5',
    barBg: 'bg-[#1D9E75]',
    surfaceTint: 'bg-[#1D9E75]/10',
  },
  satisfactory: {
    badgeBg: 'bg-[#38BDF8]/15',
    badgeText: 'text-[#38BDF8]',
    badgeBorder: 'border-[#38BDF8]/40',
    accentHex: '#38BDF8',
    barBg: 'bg-[#38BDF8]',
    surfaceTint: 'bg-[#38BDF8]/10',
  },
  moderate: {
    badgeBg: 'bg-amber-400/15',
    badgeText: 'text-amber-300',
    badgeBorder: 'border-amber-400/40',
    accentHex: '#FBBF24',
    barBg: 'bg-amber-400',
    surfaceTint: 'bg-amber-400/10',
  },
  poor: {
    badgeBg: 'bg-orange-500/15',
    badgeText: 'text-orange-300',
    badgeBorder: 'border-orange-400/45',
    accentHex: '#FB923C',
    barBg: 'bg-orange-500',
    surfaceTint: 'bg-orange-500/10',
  },
  very_poor: {
    badgeBg: 'bg-rose-500/15',
    badgeText: 'text-rose-300',
    badgeBorder: 'border-rose-400/45',
    accentHex: '#FB7185',
    barBg: 'bg-rose-500',
    surfaceTint: 'bg-rose-500/10',
  },
  severe: {
    badgeBg: 'bg-red-500/20',
    badgeText: 'text-red-200',
    badgeBorder: 'border-red-400/50',
    accentHex: '#FCA5A5',
    barBg: 'bg-red-500',
    surfaceTint: 'bg-red-500/12',
  },
};

export function getUsAqiLabel(usAqi: number): { en: string; hi: string } {
  if (usAqi <= 50) return { en: 'Good', hi: 'अच्छा' };
  if (usAqi <= 100) return { en: 'Moderate', hi: 'मध्यम' };
  if (usAqi <= 150) return { en: 'Unhealthy for Sensitive Groups', hi: 'संवेदनशील समूहों के लिए अस्वस्थ' };
  if (usAqi <= 200) return { en: 'Unhealthy', hi: 'अस्वस्थ' };
  if (usAqi <= 300) return { en: 'Very Unhealthy', hi: 'बहुत अस्वस्थ' };
  return { en: 'Hazardous', hi: 'खतरनाक' };
}

export function getEuropeanAqiLabel(eaqi: number): { en: string; hi: string } {
  if (eaqi <= 20) return { en: 'Good', hi: 'अच्छा' };
  if (eaqi <= 40) return { en: 'Fair', hi: 'संतोषजनक' };
  if (eaqi <= 60) return { en: 'Moderate', hi: 'मध्यम' };
  if (eaqi <= 80) return { en: 'Poor', hi: 'खराब' };
  if (eaqi <= 100) return { en: 'Very Poor', hi: 'बहुत खराब' };
  return { en: 'Extremely Poor', hi: 'अत्यंत खराब' };
}

// Official US EPA (May 2024 revision) PM2.5 AQI breakpoints for cross-verifying model US AQI
const US_EPA_PM25_BREAKPOINTS: Array<{
  cLow: number;
  cHigh: number;
  iLow: number;
  iHigh: number;
}> = [
  { cLow: 0.0, cHigh: 9.0, iLow: 0, iHigh: 50 },
  { cLow: 9.1, cHigh: 35.4, iLow: 51, iHigh: 100 },
  { cLow: 35.5, cHigh: 55.4, iLow: 101, iHigh: 150 },
  { cLow: 55.5, cHigh: 125.4, iLow: 151, iHigh: 200 },
  { cLow: 125.5, cHigh: 225.4, iLow: 201, iHigh: 300 },
  { cLow: 225.5, cHigh: 325.4, iLow: 301, iHigh: 500 },
];

export function computeUsAqiFromPm25(pm25: number): number {
  const truncated = Math.max(0, Math.floor(Math.max(0, pm25) * 10) / 10);
  for (let i = 0; i < US_EPA_PM25_BREAKPOINTS.length; i += 1) {
    const row = US_EPA_PM25_BREAKPOINTS[i];
    const isLast = i === US_EPA_PM25_BREAKPOINTS.length - 1;
    if (truncated <= row.cHigh || isLast) {
      const span = row.cHigh - row.cLow;
      if (span <= 0) return row.iLow;
      if (isLast && truncated > row.cHigh) {
        const slope = (row.iHigh - row.iLow) / span;
        return Math.round(row.iLow + (truncated - row.cLow) * slope);
      }
      return Math.round(
        ((row.iHigh - row.iLow) / span) * (truncated - row.cLow) + row.iLow
      );
    }
  }
  return 0;
}

