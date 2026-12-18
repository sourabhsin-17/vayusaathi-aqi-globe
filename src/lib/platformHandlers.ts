import { z } from 'zod';
import { computeUsAqiFromPm25 } from './cpcb';
import { buildShortGlobeSummary } from './intelEngine';
import { getGeminiClient } from './serverAiHandlers';
import {
  acknowledgeAlert,
  createCommunityReport,
  deleteFamilyProfile,
  deleteSavedLocation,
  getAlertConfig,
  getStoredHistoryForLocation,
  listAlertLog,
  listCommunityReports,
  listFamilyProfiles,
  listSavedLocations,
  listSourceHealth,
  logAlertEvent,
  recordHistoryObservation,
  recordSourceHealth,
  saveAlertConfig,
  updateCommunityReportStatus,
  upsertFamilyProfile,
  upsertSavedLocation,
  upvoteCommunityReport,
} from './serverStore';
import { sanitizeUserText } from './validators';
import type {
  AlertHistoryItem,
  AlertRuleConfig,
  ApiSourceHealth,
  CleanAirRouteAlternative,
  CommunityReport,
  CustomFamilyMember,
  FireHotspot,
  HistoricalSeriesPoint,
  IndianLocation,
  SavedLocation,
} from '../types/vayu';

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';

// In-memory TTL cache + request deduplication
interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}
const routeCache = new Map<string, CacheEntry<unknown>>();
const hotspotCache = new Map<string, CacheEntry<FireHotspot[]>>();
const historyCache = new Map<string, CacheEntry<unknown>>();
const globeExplainCache = new Map<string, CacheEntry<string>>();
const inFlightRequests = new Map<string, Promise<unknown>>();

function dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, p);
  return p;
}

function toRad(d: number): number {
  return (d * Math.PI) / 180;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDegrees(fromLat: number, fromLon: number, toLat: number, toLon: number): number {
  const phi1 = toRad(fromLat);
  const phi2 = toRad(toLat);
  const lam1 = toRad(fromLon);
  const lam2 = toRad(toLon);
  const y = Math.sin(lam2 - lam1) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(lam2 - lam1);
  const theta = Math.atan2(y, x);
  return ((theta * 180) / Math.PI + 360) % 360;
}

function angularDiffDeg(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

async function trackedFetch(
  sourceId: string,
  sourceName: string,
  url: string,
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'VayuSaathi-Environmental-Platform/2.0',
        Accept: 'application/json,text/csv,*/*',
      },
    });
    const latency = Date.now() - t0;
    await recordSourceHealth({
      id: sourceId,
      name: sourceName,
      status: res.ok ? 'healthy' : 'degraded',
      latencyMs: latency,
      lastCheckedIso: new Date().toISOString(),
      detail: res.ok ? `HTTP ${res.status}` : `HTTP ${res.status}`,
    });
    return res;
  } catch (err) {
    const latency = Date.now() - t0;
    await recordSourceHealth({
      id: sourceId,
      name: sourceName,
      status: 'degraded',
      latencyMs: latency,
      lastCheckedIso: new Date().toISOString(),
      detail: err instanceof Error ? err.message.slice(0, 80) : 'Network failure',
    });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function handleSystemHealth(): Promise<ApiResult> {
  const storedHealth = await listSourceHealth();
  const geminiReady = Boolean(getGeminiClient());
  const firmsReady = Boolean(process.env.NASA_FIRMS_MAP_KEY?.trim());
  const mapsReady = Boolean(process.env.VITE_GOOGLE_MAPS_API_KEY?.trim());

  const defaultSources: ApiSourceHealth[] = [
    {
      id: 'open_meteo_aq',
      name: 'Open-Meteo Air Quality (CAMS)',
      status: 'healthy',
      latencyMs: null,
      lastCheckedIso: new Date().toISOString(),
      detail: 'No key required · primary model',
    },
    {
      id: 'sensor_community',
      name: 'Sensor.Community Ground Stations',
      status: 'healthy',
      latencyMs: null,
      lastCheckedIso: new Date().toISOString(),
      detail: 'Public crowd-sourced PM stations',
    },
    {
      id: 'nasa_eonet',
      name: 'NASA EONET Satellite Wildfires',
      status: 'healthy',
      latencyMs: null,
      lastCheckedIso: new Date().toISOString(),
      detail: 'Global thermal/wildfire event feed',
    },
    {
      id: 'nasa_firms',
      name: 'NASA FIRMS VIIRS Thermal Hotspots',
      status: firmsReady ? 'healthy' : 'unconfigured',
      latencyMs: null,
      lastCheckedIso: new Date().toISOString(),
      detail: firmsReady ? 'MAP_KEY active' : 'Optional NASA_FIRMS_MAP_KEY unset (using EONET)',
    },
    {
      id: 'osrm_routing',
      name: 'OSRM Clean-Air Routing',
      status: 'healthy',
      latencyMs: null,
      lastCheckedIso: new Date().toISOString(),
      detail: 'OpenStreetMap multi-route geometry',
    },
    {
      id: 'gemini_ai',
      name: 'Gemini AI Advisory & Explainer',
      status: geminiReady ? 'healthy' : 'unconfigured',
      latencyMs: null,
      lastCheckedIso: new Date().toISOString(),
      detail: geminiReady ? `${GEMINI_MODEL} ready` : 'Rule-based fallback active',
    },
  ];

  const byId = new Map<string, ApiSourceHealth>(defaultSources.map((s) => [s.id, s]));
  for (const s of storedHealth) {
    byId.set(s.id, s);
  }

  return {
    status: 200,
    body: {
      ok: true,
      timestamp: new Date().toISOString(),
      sources: Array.from(byId.values()),
      capabilities: {
        geminiReady,
        firmsReady,
        mapsReady,
        sqlitePersistence: true,
      },
    },
  };
}

const recordHistorySchema = z.object({
  location: z.object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    state: z.string().min(1).max(120),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  recordedAtIso: z.string().min(8).max(40),
  usAqi: z.number().min(0).max(1000),
  pm25: z.number().min(0).max(2000),
  pm10: z.number().min(0).max(3000).nullable(),
  temperatureC: z.number().min(-60).max(65).nullable(),
  humidityPct: z.number().min(0).max(100).nullable(),
  windSpeedKmh: z.number().min(0).max(350).nullable(),
});

export async function handleRecordHistory(rawBody: unknown): Promise<ApiResult> {
  const parsed = recordHistorySchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { ok: false, error: 'Invalid history observation payload.' } };
  }
  await recordHistoryObservation(parsed.data);
  return { status: 200, body: { ok: true } };
}

export async function handleHistoryQuery(
  latRaw: unknown,
  lonRaw: unknown,
  rangeRaw: unknown
): Promise<ApiResult> {
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  const range = String(rangeRaw ?? '7d');

  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return { status: 400, body: { ok: false, error: 'Valid lat & lon query params are required.' } };
  }

  const rangeMap: Record<string, { requestedDays: number; fetchDays: number }> = {
    '24h': { requestedDays: 1, fetchDays: 1 },
    '7d': { requestedDays: 7, fetchDays: 7 },
    '30d': { requestedDays: 30, fetchDays: 30 },
    '6m': { requestedDays: 180, fetchDays: 92 },
    '1y': { requestedDays: 365, fetchDays: 92 },
  };
  const cfg = rangeMap[range] ?? rangeMap['7d'];
  const cacheKey = `${lat.toFixed(2)}_${lon.toFixed(2)}_${range}`;
  const cached = historyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: 200, body: cached.data as Record<string, unknown> };
  }

  return dedupe(`hist:${cacheKey}`, async () => {
    const dbPoints = await getStoredHistoryForLocation(lat, lon);
    const aqUrl = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
    aqUrl.searchParams.set('latitude', lat.toFixed(4));
    aqUrl.searchParams.set('longitude', lon.toFixed(4));
    aqUrl.searchParams.set('hourly', 'pm2_5,pm10,us_aqi');
    aqUrl.searchParams.set('past_days', String(cfg.fetchDays));
    aqUrl.searchParams.set('forecast_days', '1');
    aqUrl.searchParams.set('timezone', 'auto');

    const wxUrl = new URL('https://api.open-meteo.com/v1/forecast');
    wxUrl.searchParams.set('latitude', lat.toFixed(4));
    wxUrl.searchParams.set('longitude', lon.toFixed(4));
    wxUrl.searchParams.set('hourly', 'temperature_2m,relative_humidity_2m,wind_speed_10m');
    wxUrl.searchParams.set('past_days', String(cfg.fetchDays));
    wxUrl.searchParams.set('forecast_days', '1');
    wxUrl.searchParams.set('timezone', 'auto');

    let reanalysisPoints: HistoricalSeriesPoint[] = [];
    try {
      const [aqRes, wxRes] = await Promise.all([
        trackedFetch('open_meteo_aq', 'Open-Meteo Air Quality (CAMS)', aqUrl.toString(), 9000),
        trackedFetch('open_meteo_wx', 'Open-Meteo Weather Forecast', wxUrl.toString(), 9000),
      ]);
      if (aqRes.ok) {
        const aqData = (await aqRes.json()) as {
          hourly?: {
            time?: string[];
            pm2_5?: Array<number | null>;
            pm10?: Array<number | null>;
            us_aqi?: Array<number | null>;
          };
        };
        const wxData = wxRes.ok
          ? ((await wxRes.json()) as {
              hourly?: {
                temperature_2m?: Array<number | null>;
                relative_humidity_2m?: Array<number | null>;
                wind_speed_10m?: Array<number | null>;
              };
            })
          : {};

        const times = aqData.hourly?.time ?? [];
        const pm25s = aqData.hourly?.pm2_5 ?? [];
        const pm10s = aqData.hourly?.pm10 ?? [];
        const aqis = aqData.hourly?.us_aqi ?? [];
        const temps = wxData.hourly?.temperature_2m ?? [];
        const hums = wxData.hourly?.relative_humidity_2m ?? [];
        const winds = wxData.hourly?.wind_speed_10m ?? [];

        const nowMs = Date.now();
        for (let i = 0; i < times.length; i += 1) {
          const ts = times[i];
          const pm = pm25s[i];
          if (!ts || pm === null || pm === undefined || !Number.isFinite(pm)) continue;
          const ms = Date.parse(ts);
          if (Number.isFinite(ms) && ms > nowMs + 3600_000) continue;
          const rawAqi = aqis[i];
          const usAqi =
            rawAqi !== null && rawAqi !== undefined && Number.isFinite(rawAqi)
              ? Math.round(rawAqi)
              : computeUsAqiFromPm25(pm);
          reanalysisPoints.push({
            timestampIso: ts,
            usAqi,
            pm25: Number(pm.toFixed(1)),
            pm10: pm10s[i] !== null && pm10s[i] !== undefined ? Number(pm10s[i]!.toFixed(1)) : null,
            temperatureC: temps[i] ?? null,
            humidityPct: hums[i] ?? null,
            windSpeedKmh: winds[i] ?? null,
            source: 'open_meteo_reanalysis',
          });
        }
      }
    } catch {
      // Fall back cleanly to SQLite recorded points if upstream is offline
    }

    // Merge SQLite points (authoritative if matching timestamp) + reanalysis points
    const mergedByHour = new Map<string, HistoricalSeriesPoint>();
    for (const pt of reanalysisPoints) {
      mergedByHour.set(pt.timestampIso.slice(0, 13), pt);
    }
    for (const pt of dbPoints) {
      mergedByHour.set(pt.timestampIso.slice(0, 13), pt);
    }

    const sortedAll = Array.from(mergedByHour.values()).sort((a, b) =>
      a.timestampIso.localeCompare(b.timestampIso)
    );

    // Aggregate to daily summaries when range >= 30d to keep payload crisp, or keep hourly for 24h / 7d
    let points: HistoricalSeriesPoint[] = sortedAll;
    if (range === '24h') {
      points = sortedAll.slice(-24);
    } else if (range === '7d') {
      points = sortedAll.slice(-168);
    } else {
      const byDay = new Map<string, HistoricalSeriesPoint[]>();
      for (const pt of sortedAll) {
        const day = pt.timestampIso.slice(0, 10);
        const list = byDay.get(day) ?? [];
        list.push(pt);
        byDay.set(day, list);
      }
      points = Array.from(byDay.entries()).map(([day, list]) => {
        const avg = (vals: Array<number | null>): number | null => {
          const valid = vals.filter((v): v is number => v !== null && Number.isFinite(v));
          if (valid.length === 0) return null;
          return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(1));
        };
        return {
          timestampIso: `${day}T12:00`,
          usAqi: Math.round(avg(list.map((x) => x.usAqi)) ?? 0),
          pm25: avg(list.map((x) => x.pm25)) ?? 0,
          pm10: avg(list.map((x) => x.pm10)),
          temperatureC: avg(list.map((x) => x.temperatureC)),
          humidityPct: avg(list.map((x) => x.humidityPct)),
          windSpeedKmh: avg(list.map((x) => x.windSpeedKmh)),
          source: list.some((x) => x.source === 'sqlite_recorded')
            ? 'sqlite_recorded'
            : 'open_meteo_reanalysis',
        };
      });
    }

    const firstMs = sortedAll.length > 0 ? Date.parse(sortedAll[0].timestampIso) : Date.now();
    const lastMs = sortedAll.length > 0 ? Date.parse(sortedAll[sortedAll.length - 1].timestampIso) : Date.now();
    const coveredDays = Math.max(1, Math.round((lastMs - firstMs) / (24 * 3600_000)));

    const body = {
      ok: true,
      range,
      requestedDays: cfg.requestedDays,
      coveredDays,
      sqlitePointsCount: dbPoints.length,
      limitationNote:
        cfg.requestedDays > 92
          ? `Open-Meteo CAMS continuous archive provides up to ~92 days (${coveredDays}d retrieved) combined with ${dbPoints.length} locally saved observation(s). Longer 6m–1y history grows as your database logs visits.`
          : `Showing ${points.length} data points combining CAMS reanalysis & locally logged snapshots.`,
      points,
    };

    historyCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: body });
    return { status: 200, body };
  });
}

// Saved Locations
const savedLocationSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  label: z.enum(['home', 'office', 'school', 'custom']),
  customName: z.string().min(1).max(80),
  location: z.object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    state: z.string().min(1).max(120),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    exactAreaLabel: z.string().max(180).optional(),
  }),
  aqiThreshold: z.number().min(25).max(500).default(150),
  pm25Threshold: z.number().min(5).max(500).default(60),
});

export async function handleGetLocations(): Promise<ApiResult> {
  const locations = await listSavedLocations();
  return { status: 200, body: { ok: true, locations } };
}

export async function handleUpsertLocation(rawBody: unknown): Promise<ApiResult> {
  const parsed = savedLocationSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { ok: false, error: 'Invalid saved location payload.' } };
  }
  const item: SavedLocation = {
    id: parsed.data.id || `place-${parsed.data.label}-${Date.now()}`,
    label: parsed.data.label,
    customName: sanitizeUserText(parsed.data.customName, 80) || parsed.data.location.name,
    location: parsed.data.location as IndianLocation,
    aqiThreshold: parsed.data.aqiThreshold,
    pm25Threshold: parsed.data.pm25Threshold,
    createdAtIso: new Date().toISOString(),
  };
  const locations = await upsertSavedLocation(item);
  return { status: 200, body: { ok: true, location: item, locations } };
}

export async function handleDeleteLocation(idRaw: unknown): Promise<ApiResult> {
  const id = String(idRaw ?? '').trim();
  if (!id) return { status: 400, body: { ok: false, error: 'Location ID required.' } };
  const locations = await deleteSavedLocation(id);
  return { status: 200, body: { ok: true, locations } };
}

// Alerts
const alertConfigSchema = z.object({
  aqiThreshold: z.number().min(25).max(500),
  pm25Threshold: z.number().min(5).max(500),
  spikeDeltaPct: z.number().min(10).max(150),
  morningForecastEnabled: z.boolean(),
  eveningSummaryEnabled: z.boolean(),
  severeWarningsEnabled: z.boolean(),
  browserPushEnabled: z.boolean(),
  quietHoursEnabled: z.boolean(),
});

export async function handleGetAlertConfig(): Promise<ApiResult> {
  const config = await getAlertConfig();
  return { status: 200, body: { ok: true, config } };
}

export async function handleSaveAlertConfig(rawBody: unknown): Promise<ApiResult> {
  const parsed = alertConfigSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { ok: false, error: 'Invalid alert configuration.' } };
  }
  const config = await saveAlertConfig(parsed.data as AlertRuleConfig);
  return { status: 200, body: { ok: true, config } };
}

const logAlertSchema = z.object({
  eventKey: z.string().min(3).max(160),
  severity: z.enum(['info', 'warning', 'critical']),
  title: z.string().min(2).max(120),
  body: z.string().min(2).max(320),
  locationName: z.string().min(1).max(120),
});

export async function handleGetAlertLog(): Promise<ApiResult> {
  const items = await listAlertLog();
  return { status: 200, body: { ok: true, items } };
}

export async function handleLogAlert(rawBody: unknown): Promise<ApiResult> {
  const parsed = logAlertSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { ok: false, error: 'Invalid alert log payload.' } };
  }
  const item: AlertHistoryItem = {
    id: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    eventKey: parsed.data.eventKey,
    severity: parsed.data.severity,
    title: sanitizeUserText(parsed.data.title, 120),
    body: sanitizeUserText(parsed.data.body, 320),
    locationName: sanitizeUserText(parsed.data.locationName, 120),
    triggeredAtIso: new Date().toISOString(),
    acknowledged: false,
  };
  const result = await logAlertEvent(item);
  return { status: 200, body: { ok: true, ...result } };
}

export async function handleAckAlert(idRaw: unknown): Promise<ApiResult> {
  const id = String(idRaw ?? '').trim();
  if (!id) return { status: 400, body: { ok: false, error: 'Alert ID required.' } };
  const items = await acknowledgeAlert(id);
  return { status: 200, body: { ok: true, items } };
}

// Family Profiles
const familyMemberSchema = z.object({
  id: z.string().min(1).max(80).optional(),
  name: z.string().min(1).max(60),
  role: z.enum(['adult', 'child', 'senior', 'outdoor_worker', 'sensitive']),
  activityPref: z.enum(['low', 'moderate', 'vigorous']),
  notes: z.string().max(160).default(''),
});

export async function handleGetFamilyProfiles(): Promise<ApiResult> {
  const members = await listFamilyProfiles();
  return { status: 200, body: { ok: true, members } };
}

export async function handleUpsertFamilyProfile(rawBody: unknown): Promise<ApiResult> {
  const parsed = familyMemberSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { ok: false, error: 'Invalid family member payload.' } };
  }
  const member: CustomFamilyMember = {
    id: parsed.data.id || `member-${Date.now()}`,
    name: sanitizeUserText(parsed.data.name, 60),
    role: parsed.data.role,
    activityPref: parsed.data.activityPref,
    notes: sanitizeUserText(parsed.data.notes, 160),
  };
  const members = await upsertFamilyProfile(member);
  return { status: 200, body: { ok: true, member, members } };
}

export async function handleDeleteFamilyProfile(idRaw: unknown): Promise<ApiResult> {
  const id = String(idRaw ?? '').trim();
  if (!id) return { status: 400, body: { ok: false, error: 'Member ID required.' } };
  const members = await deleteFamilyProfile(id);
  return { status: 200, body: { ok: true, members } };
}

// Community Reports
const createReportSchema = z.object({
  category: z.enum([
    'garbage_burning',
    'industrial_smoke',
    'construction_dust',
    'visible_pollution',
    'unusual_smoke',
  ]),
  title: z.string().min(3).max(100),
  description: z.string().min(6).max(400),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  locationName: z.string().min(1).max(120),
  photoDataUrl: z
    .string()
    .max(360_000)
    .refine((v) => /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(v), 'Only JPEG/PNG/WebP base64 images supported')
    .nullable()
    .optional(),
});

export async function handleGetReports(): Promise<ApiResult> {
  const reports: CommunityReport[] = await listCommunityReports();
  return { status: 200, body: { ok: true, reports } };
}

export async function handleCreateReport(rawBody: unknown): Promise<ApiResult> {
  const parsed = createReportSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { ok: false, error: 'Invalid community report payload.' } };
  }
  const result = await createCommunityReport({
    category: parsed.data.category,
    title: sanitizeUserText(parsed.data.title, 100),
    description: sanitizeUserText(parsed.data.description, 400),
    latitude: parsed.data.latitude,
    longitude: parsed.data.longitude,
    locationName: sanitizeUserText(parsed.data.locationName, 120),
    photoDataUrl: parsed.data.photoDataUrl ?? null,
  });
  return { status: 200, body: { ok: true, ...result } };
}

export async function handleUpvoteReport(idRaw: unknown): Promise<ApiResult> {
  const id = String(idRaw ?? '').trim();
  if (!id) return { status: 400, body: { ok: false, error: 'Report ID required.' } };
  const reports = await upvoteCommunityReport(id);
  return { status: 200, body: { ok: true, reports } };
}

export async function handleUpdateReportStatus(idRaw: unknown, rawBody: unknown): Promise<ApiResult> {
  const id = String(idRaw ?? '').trim();
  const parsed = z.object({ status: z.enum(['reported', 'under_review', 'flagged']) }).safeParse(rawBody);
  if (!id || !parsed.success) {
    return { status: 400, body: { ok: false, error: 'Valid report ID and status required.' } };
  }
  const reports = await updateCommunityReportStatus(id, parsed.data.status);
  return { status: 200, body: { ok: true, reports } };
}

// NASA EONET + Optional NASA FIRMS Hotspots
export async function handleFireHotspots(
  latRaw: unknown,
  lonRaw: unknown,
  radiusRaw: unknown = 1200,
  daysRaw: unknown = 5,
  windDirRaw: unknown = null
): Promise<ApiResult> {
  const lat = Number(latRaw ?? 28.6139);
  const lon = Number(lonRaw ?? 77.209);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return { status: 400, body: { ok: false, error: 'Invalid coordinates for hotspot query.' } };
  }
  const radiusKm = Math.min(3500, Math.max(100, Number(radiusRaw ?? 1200)));
  const days = Math.min(10, Math.max(1, Number(daysRaw ?? 5)));
  const windDir = windDirRaw !== undefined && windDirRaw !== null ? Number(windDirRaw) : null;

  const cacheKey = `${lat.toFixed(1)}_${lon.toFixed(1)}_${radiusKm}_${days}`;
  let rawEvents: Array<{
    id: string;
    lat: number;
    lon: number;
    brightnessK: number | null;
    frpMw: number | null;
    confidence: 'low' | 'nominal' | 'high';
    acqDateIso: string;
    source: FireHotspot['source'];
    title: string;
  }> = [];

  const cached = hotspotCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const recomputed = cached.data.map((item) => {
      const distanceKm = Math.round(haversineKm(lat, lon, item.latitude, item.longitude));
      const bearingDeg = Math.round(bearingDegrees(lat, lon, item.latitude, item.longitude));
      const upwindRisk: FireHotspot['upwindRisk'] =
        distanceKm <= 600 && windDir !== null && Number.isFinite(windDir) && angularDiffDeg(bearingDeg, windDir) <= 45
          ? 'upwind'
          : distanceKm <= 600
          ? 'crosswind'
          : 'distant';
      return { ...item, distanceKm, bearingDeg, upwindRisk };
    });
    return { status: 200, body: { ok: true, hotspots: recomputed, radiusKm, days } };
  }

  // 1. Optional NASA FIRMS VIIRS NRT CSV if configured
  const firmsKey = process.env.NASA_FIRMS_MAP_KEY?.trim();
  if (firmsKey) {
    try {
      const dLat = Math.min(18, radiusKm / 111);
      const dLon = Math.min(24, radiusKm / Math.max(30, 111 * Math.cos(toRad(lat))));
      const bbox = [
        (lon - dLon).toFixed(2),
        Math.max(-85, lat - dLat).toFixed(2),
        (lon + dLon).toFixed(2),
        Math.min(85, lat + dLat).toFixed(2),
      ].join(',');
      const firmsUrl = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(firmsKey)}/VIIRS_SNPP_NRT/${bbox}/${days}`;
      const res = await trackedFetch('nasa_firms', 'NASA FIRMS VIIRS Thermal Hotspots', firmsUrl, 8000);
      if (res.ok) {
        const csv = await res.text();
        const lines = csv.trim().split('\n').slice(1, 160);
        for (let i = 0; i < lines.length; i += 1) {
          const cols = lines[i].split(',');
          const fLat = Number(cols[0]);
          const fLon = Number(cols[1]);
          if (!Number.isFinite(fLat) || !Number.isFinite(fLon)) continue;
          const bright = Number(cols[2]);
          const acqDate = cols[5] ?? new Date().toISOString().slice(0, 10);
          const confRaw = String(cols[9] ?? 'n').toLowerCase();
          const frp = Number(cols[12]);
          rawEvents.push({
            id: `firms-${i}-${fLat.toFixed(2)}-${fLon.toFixed(2)}`,
            lat: fLat,
            lon: fLon,
            brightnessK: Number.isFinite(bright) ? Math.round(bright) : null,
            frpMw: Number.isFinite(frp) ? Number(frp.toFixed(1)) : null,
            confidence: confRaw === 'h' ? 'high' : confRaw === 'l' ? 'low' : 'nominal',
            acqDateIso: `${acqDate}T00:00:00Z`,
            source: 'NASA FIRMS VIIRS',
            title: 'VIIRS Thermal Anomaly',
          });
        }
      }
    } catch {
      // Fallback to EONET below
    }
  }

  // 2. Always fetch NASA EONET global open wildfire events (keyless)
  try {
    const eonetUrl = `https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&status=open&limit=80&days=${Math.max(days, 14)}`;
    const res = await trackedFetch('nasa_eonet', 'NASA EONET Satellite Wildfires', eonetUrl, 8000);
    if (res.ok) {
      const json = (await res.json()) as {
        events?: Array<{
          id: string;
          title: string;
          geometry?: Array<{ date: string; coordinates: [number, number] | unknown }>;
        }>;
      };
      for (const ev of json.events ?? []) {
        const lastGeo = ev.geometry?.[ev.geometry.length - 1];
        if (!lastGeo || !Array.isArray(lastGeo.coordinates) || lastGeo.coordinates.length < 2) continue;
        const eLon = Number(lastGeo.coordinates[0]);
        const eLat = Number(lastGeo.coordinates[1]);
        if (!Number.isFinite(eLat) || !Number.isFinite(eLon)) continue;
        rawEvents.push({
          id: ev.id,
          lat: eLat,
          lon: eLon,
          brightnessK: null,
          frpMw: null,
          confidence: 'nominal',
          acqDateIso: lastGeo.date ?? new Date().toISOString(),
          source: 'NASA EONET Satellite',
          title: ev.title || 'Active Wildfire Event',
        });
      }
    }
  } catch {
    // Graceful empty list if network is unavailable
  }

  const hotspots: FireHotspot[] = rawEvents
    .map((ev) => {
      const distanceKm = Math.round(haversineKm(lat, lon, ev.lat, ev.lon));
      const bearingDeg = Math.round(bearingDegrees(lat, lon, ev.lat, ev.lon));
      const upwindRisk: FireHotspot['upwindRisk'] =
        distanceKm <= 600 && windDir !== null && Number.isFinite(windDir) && angularDiffDeg(bearingDeg, windDir) <= 45
          ? 'upwind'
          : distanceKm <= 600
          ? 'crosswind'
          : 'distant';
      return {
        id: ev.id,
        latitude: Number(ev.lat.toFixed(3)),
        longitude: Number(ev.lon.toFixed(3)),
        brightnessK: ev.brightnessK,
        frpMw: ev.frpMw,
        confidence: ev.confidence,
        acqDateIso: ev.acqDateIso,
        source: ev.source,
        title: ev.title,
        distanceKm,
        bearingDeg,
        upwindRisk,
      };
    })
    .filter((h) => h.distanceKm <= radiusKm || radiusKm >= 3000)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 60);

  hotspotCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: hotspots });
  return {
    status: 200,
    body: {
      ok: true,
      hotspots,
      radiusKm,
      days,
      firmsKeyConfigured: Boolean(firmsKey),
    },
  };
}

// Clean-Air Route Finder (OSRM + Open-Meteo waypoint PM2.5 sampling)
const cleanAirRouteSchema = z.object({
  originLat: z.number().min(-90).max(90).optional(),
  originLon: z.number().min(-180).max(180).optional(),
  originQuery: z.string().max(120).optional(),
  destLat: z.number().min(-90).max(90).optional(),
  destLon: z.number().min(-180).max(180).optional(),
  destQuery: z.string().max(120).optional(),
  mode: z.enum(['foot', 'bicycle', 'driving']).default('foot'),
});

async function geocodePlaceName(query: string): Promise<{ lat: number; lon: number; label: string } | null> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=en&format=json`;
  const res = await trackedFetch('open_meteo_geo', 'Open-Meteo Geocoding', url, 6000);
  if (!res.ok) return null;
  const data = (await res.json()) as {
    results?: Array<{ latitude: number; longitude: number; name: string; admin1?: string; country?: string }>;
  };
  const first = data.results?.[0];
  if (!first) return null;
  return {
    lat: first.latitude,
    lon: first.longitude,
    label: [first.name, first.admin1, first.country].filter(Boolean).join(', '),
  };
}

async function samplePointPm25(lat: number, lon: number): Promise<{ pm25: number; usAqi: number }> {
  const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=pm2_5,us_aqi&forecast_days=1`;
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error('PM2.5 sample unavailable');
  const json = (await res.json()) as { current?: { pm2_5?: number | null; us_aqi?: number | null } };
  const pm25 = Number(json.current?.pm2_5 ?? 15);
  const usAqi = Number(json.current?.us_aqi ?? computeUsAqiFromPm25(pm25));
  return { pm25: Number(pm25.toFixed(1)), usAqi: Math.round(usAqi) };
}

export async function handleCleanAirRoutes(rawBody: unknown): Promise<ApiResult> {
  const parsed = cleanAirRouteSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { ok: false, error: 'Invalid route finder parameters.' } };
  }

  let { originLat, originLon, destLat, destLon } = parsed.data;
  let originLabel = parsed.data.originQuery ?? 'Origin';
  let destLabel = parsed.data.destQuery ?? 'Destination';

  if ((originLat === undefined || originLon === undefined) && parsed.data.originQuery) {
    const geo = await geocodePlaceName(parsed.data.originQuery);
    if (!geo) return { status: 404, body: { ok: false, error: `Could not locate "${parsed.data.originQuery}".` } };
    originLat = geo.lat;
    originLon = geo.lon;
    originLabel = geo.label;
  }

  if ((destLat === undefined || destLon === undefined) && parsed.data.destQuery) {
    const geo = await geocodePlaceName(parsed.data.destQuery);
    if (!geo) return { status: 404, body: { ok: false, error: `Could not locate "${parsed.data.destQuery}".` } };
    destLat = geo.lat;
    destLon = geo.lon;
    destLabel = geo.label;
  }

  if (
    originLat === undefined ||
    originLon === undefined ||
    destLat === undefined ||
    destLon === undefined
  ) {
    return { status: 400, body: { ok: false, error: 'Both origin and destination are required.' } };
  }

  const distKm = haversineKm(originLat, originLon, destLat, destLon);
  if (distKm < 0.1 || distKm > 250) {
    return {
      status: 400,
      body: {
        ok: false,
        error:
          distKm < 0.1
            ? 'Origin and destination are too close (<100 m).'
            : 'Clean-air route finder works best for urban trips under 250 km.',
      },
    };
  }

  const cacheKey = `${originLat.toFixed(3)}_${originLon.toFixed(3)}_${destLat.toFixed(3)}_${destLon.toFixed(3)}_${parsed.data.mode}`;
  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: 200, body: cached.data as Record<string, unknown> };
  }

  const osrmProfile =
    parsed.data.mode === 'bicycle' ? 'cycling' : parsed.data.mode === 'foot' ? 'foot' : 'driving';
  const osrmUrl = `https://router.project-osrm.org/route/v1/${osrmProfile}/${originLon.toFixed(5)},${originLat.toFixed(5)};${destLon.toFixed(5)},${destLat.toFixed(5)}?alternatives=true&overview=full&geometries=geojson`;

  try {
    const osrmRes = await trackedFetch('osrm_routing', 'OSRM Clean-Air Routing', osrmUrl, 9000);
    if (!osrmRes.ok) {
      return { status: 502, body: { ok: false, error: `OSRM routing error (HTTP ${osrmRes.status}).` } };
    }
    const osrmData = (await osrmRes.json()) as {
      routes?: Array<{
        duration: number;
        distance: number;
        geometry: { coordinates: Array<[number, number]> };
      }>;
    };
    const routes = (osrmData.routes ?? []).slice(0, 3);
    if (routes.length === 0) {
      return { status: 404, body: { ok: false, error: 'No routable path found between these points.' } };
    }

    const inhalationFactor = parsed.data.mode === 'bicycle' ? 2.2 : parsed.data.mode === 'foot' ? 1.55 : 0.85;
    const rawAlts: CleanAirRouteAlternative[] = await Promise.all(
      routes.map(async (rt, idx): Promise<CleanAirRouteAlternative> => {
        const coords = rt.geometry.coordinates;
        const sampleCount = 5;
        const samples: Array<{ lat: number; lon: number; pm25: number; usAqi: number }> = [];
        for (let s = 0; s < sampleCount; s += 1) {
          const ptIdx = Math.min(
            coords.length - 1,
            Math.round((s / (sampleCount - 1)) * (coords.length - 1))
          );
          const [sLon, sLat] = coords[ptIdx];
          try {
            const reading = await samplePointPm25(sLat, sLon);
            samples.push({ lat: sLat, lon: sLon, ...reading });
          } catch {
            // Skip failed waypoint gracefully
          }
        }
        const avgPm25 =
          samples.length > 0
            ? Number((samples.reduce((sum, x) => sum + x.pm25, 0) / samples.length).toFixed(1))
            : 25;
        const peakPm25 =
          samples.length > 0 ? Math.max(...samples.map((x) => x.pm25)) : avgPm25;
        const avgUsAqi =
          samples.length > 0
            ? Math.round(samples.reduce((sum, x) => sum + x.usAqi, 0) / samples.length)
            : computeUsAqiFromPm25(avgPm25);
        const durationHr = Math.max(0.05, rt.duration / 3600);
        const estimatedExposureIndex = Number((avgPm25 * durationHr * inhalationFactor).toFixed(2));

        // Downsample full geometry cleanly for lightweight SVG & UI rendering
        const step = Math.max(1, Math.floor(coords.length / 80));
        const compactCoords = coords.filter((_, i) => i % step === 0 || i === coords.length - 1);

        return {
          id: `route-${idx}`,
          profile: parsed.data.mode,
          routeIndex: idx,
          durationSec: Math.round(rt.duration),
          distanceMeters: Math.round(rt.distance),
          avgPm25,
          peakPm25,
          avgUsAqi,
          estimatedExposureIndex,
          relativePctVsFastest: 0,
          geometryCoords: compactCoords,
          waypointSamples: samples,
          recommended: false,
        } satisfies CleanAirRouteAlternative;
      })
    );

    const fastestExposure = Math.max(0.01, rawAlts[0].estimatedExposureIndex);
    let minExp = rawAlts[0].estimatedExposureIndex;
    let bestIdx = 0;
    rawAlts.forEach((alt, i) => {
      alt.relativePctVsFastest = Math.round(((alt.estimatedExposureIndex - fastestExposure) / fastestExposure) * 100);
      if (alt.estimatedExposureIndex < minExp) {
        minExp = alt.estimatedExposureIndex;
        bestIdx = i;
      }
    });
    rawAlts[bestIdx].recommended = true;

    const payload = {
      ok: true,
      originLabel,
      destLabel,
      routes: rawAlts,
      methodologyNote:
        'Route geometry from OSRM combined with Open-Meteo regional CAMS PM2.5 samples at 5 corridor waypoints scaled by duration and mode ventilation factor. Reported figures are estimated environmental exposures, not personal street-canyon sensor measurements.',
    };
    routeCache.set(cacheKey, { expiresAt: Date.now() + 8 * 60_000, data: payload });
    return { status: 200, body: payload };
  } catch (err) {
    return {
      status: 502,
      body: {
        ok: false,
        error: err instanceof Error ? err.message : 'Clean-air route lookup failed.',
      },
    };
  }
}

// Short AI Globe City Explanation (uses Gemini Interactions API with clean fallback)
const globeExplainSchema = z.object({
  cityName: z.string().min(1).max(120),
  state: z.string().max(120),
  usAqi: z.number().min(0).max(1000),
  pm25: z.number().min(0).max(2000),
  pm10: z.number().nullable(),
  dominantPollutant: z.string().max(20),
  windSpeedKmh: z.number().nullable(),
  windDirectionDeg: z.number().nullable(),
  humidityPct: z.number().nullable(),
  language: z.enum(['en', 'hi']).default('en'),
});

export async function handleGlobeExplain(rawBody: unknown): Promise<ApiResult> {
  const parsed = globeExplainSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { ok: false, error: 'Invalid globe telemetry context.' } };
  }
  const d = parsed.data;
  const cacheKey = `${d.cityName}_${Math.round(d.usAqi / 8)}_${d.language}`;
  const cached = globeExplainCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: 200, body: { ok: true, mode: 'ai', summary: cached.data } };
  }

  const fallbackText = buildShortGlobeSummary(
    {
      location: { id: 'tmp', name: d.cityName, state: d.state, latitude: 0, longitude: 0 },
      sourceName: 'Open-Meteo',
      observationTimestampIso: new Date().toISOString(),
      fetchedAtIso: new Date().toISOString(),
      timezone: 'UTC',
      current: { pm25: d.pm25, pm10: d.pm10, usAqi: d.usAqi, no2: null, o3: null, so2: null, co: null },
      weather: {
        temperatureC: null,
        humidityPct: d.humidityPct,
        windSpeedKmh: d.windSpeedKmh,
        windDirectionDeg: d.windDirectionDeg,
      },
      cpcb: {
        categoryKey: 'moderate',
        labelEn: 'Moderate',
        labelHi: 'मध्यम',
        aqiRange: '101–200',
        healthImpactEn: '',
        healthImpactHi: '',
        estimatedSubIndex: d.usAqi,
        pm25SubIndex: d.usAqi,
        pm10SubIndex: null,
        dominantPmPollutant: 'PM2.5',
        attributionLabelEn: '',
        attributionLabelHi: '',
      },
      dominantPollutant: d.dominantPollutant,
      hourly24: [],
      hourly48: [],
      cleanestWindow: { startIso: '', endIso: '', startLabel: '2 PM', endLabel: '4 PM', avgPm25: d.pm25, avgUsAqi: d.usAqi },
      worstWindow: { startIso: '', endIso: '', startLabel: '8 PM', endLabel: '10 PM', avgPm25: d.pm25, avgUsAqi: d.usAqi },
      fromCache: false,
    },
    d.language
  );

  const ai = getGeminiClient();
  if (!ai) {
    return { status: 200, body: { ok: true, mode: 'fallback', summary: fallbackText } };
  }

  try {
    const prompt = `In 2 short sentences (${d.language === 'hi' ? 'Hindi Devanagari' : 'English'}), explain what the verified air quality in ${d.cityName} (${d.state}) means right now: US AQI ${d.usAqi}, PM2.5 ${d.pm25} µg/m³, PM10 ${d.pm10 ?? 'unavailable'} µg/m³, dominant pollutant ${d.dominantPollutant}, wind ${d.windSpeedKmh ?? 'unknown'} km/h, humidity ${d.humidityPct ?? 'unknown'}%. Do not invent numbers or diagnose medical conditions.`;

    // Prefer modern Interactions API per Gemini SDK guidelines
    const interactionsClient = (ai as unknown as {
      interactions?: {
        create: (args: {
          model: string;
          input: string;
          store?: boolean;
          system_instruction?: string;
        }) => Promise<{ outputs?: Array<{ type?: string; text?: string }> }>;
      };
    }).interactions;

    let text = '';
    if (interactionsClient?.create) {
      const interaction = await interactionsClient.create({
        model: GEMINI_MODEL,
        input: prompt,
        store: false,
        system_instruction: 'Concise atmospheric scientist. Only cite verified numbers supplied.',
      });
      const out = interaction.outputs?.find((o) => o.type === 'text' && o.text) ?? interaction.outputs?.[interaction.outputs.length - 1];
      text = (out?.text ?? '').trim();
    } else {
      const res = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
      });
      text = (res.text ?? '').trim();
    }

    if (text) {
      globeExplainCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: text });
      return { status: 200, body: { ok: true, mode: 'ai', summary: text } };
    }
  } catch {
    // Fallback smoothly on timeout or rate limit
  }

  return { status: 200, body: { ok: true, mode: 'fallback', summary: fallbackText } };
}
