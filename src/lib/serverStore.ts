import fs from 'fs';
import path from 'path';
import type {
  AlertHistoryItem,
  AlertRuleConfig,
  ApiSourceHealth,
  CommunityReport,
  CustomFamilyMember,
  HistoricalSeriesPoint,
  IndianLocation,
  ReportCategory,
  SavedLocation,
} from '../types/vayu';

interface StoredDb {
  history: Array<
    HistoricalSeriesPoint & {
      locId: string;
      name: string;
      state: string;
      lat: number;
      lon: number;
    }
  >;
  savedLocations: SavedLocation[];
  alertConfig: AlertRuleConfig;
  alertLog: AlertHistoryItem[];
  familyProfiles: CustomFamilyMember[];
  communityReports: CommunityReport[];
  apiHealth: Record<string, ApiSourceHealth>;
}

const DEFAULT_ALERT_CONFIG: AlertRuleConfig = {
  aqiThreshold: 150,
  pm25Threshold: 60,
  spikeDeltaPct: 25,
  morningForecastEnabled: true,
  eveningSummaryEnabled: true,
  severeWarningsEnabled: true,
  browserPushEnabled: true,
  quietHoursEnabled: false,
};

const DATA_DIR = path.resolve(process.cwd(), '.data');
const SQLITE_PATH = path.join(DATA_DIR, 'vayusaathi.db');
const JSON_FALLBACK_PATH = path.join(DATA_DIR, 'vayusaathi_store.json');

interface SqliteDbLike {
  exec: (sql: string) => void;
  prepare: (sql: string) => {
    run: (...args: unknown[]) => unknown;
    get: (...args: unknown[]) => Record<string, unknown> | undefined;
    all: (...args: unknown[]) => Array<Record<string, unknown>>;
  };
}

let sqliteDb: SqliteDbLike | null = null;
let initAttempted = false;
let memStore: StoredDb = {
  history: [],
  savedLocations: [],
  alertConfig: { ...DEFAULT_ALERT_CONFIG },
  alertLog: [],
  familyProfiles: [],
  communityReports: [],
  apiHealth: {},
};

async function ensureStoreInitialized(): Promise<void> {
  if (initAttempted) return;
  initAttempted = true;

  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch {
    // Vercel serverless filesystem can be read-only outside /tmp; stay safe in-memory
  }

  try {
    const mod = await import('node:sqlite');
    if (typeof mod.DatabaseSync === 'function') {
      const targetPath = fs.existsSync(DATA_DIR) ? SQLITE_PATH : ':memory:';
      const db = new mod.DatabaseSync(targetPath) as unknown as SqliteDbLike;
      db.exec(`
        CREATE TABLE IF NOT EXISTS aqi_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          loc_id TEXT NOT NULL,
          name TEXT NOT NULL,
          state TEXT NOT NULL,
          lat REAL NOT NULL,
          lon REAL NOT NULL,
          recorded_at TEXT NOT NULL,
          us_aqi REAL NOT NULL,
          pm25 REAL NOT NULL,
          pm10 REAL,
          temp_c REAL,
          humidity_pct REAL,
          wind_kmh REAL,
          source TEXT NOT NULL,
          UNIQUE(loc_id, recorded_at)
        );
        CREATE TABLE IF NOT EXISTS saved_locations (
          id TEXT PRIMARY KEY,
          label TEXT NOT NULL,
          custom_name TEXT NOT NULL,
          loc_json TEXT NOT NULL,
          aqi_threshold INTEGER NOT NULL,
          pm25_threshold REAL NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS alert_preferences (
          id TEXT PRIMARY KEY,
          config_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS notification_log (
          id TEXT PRIMARY KEY,
          event_key TEXT UNIQUE NOT NULL,
          severity TEXT NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          location_name TEXT NOT NULL,
          triggered_at TEXT NOT NULL,
          acknowledged INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS family_profiles (
          id TEXT PRIMARY KEY,
          profile_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS community_reports (
          id TEXT PRIMARY KEY,
          category TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          lat REAL NOT NULL,
          lon REAL NOT NULL,
          location_name TEXT NOT NULL,
          photo_data TEXT,
          status TEXT NOT NULL,
          upvotes INTEGER DEFAULT 0,
          duplicate_cluster_count INTEGER DEFAULT 1,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS api_health (
          source_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          status TEXT NOT NULL,
          latency_ms INTEGER,
          last_checked TEXT NOT NULL,
          detail TEXT NOT NULL
        );
      `);
      sqliteDb = db;
      return;
    }
  } catch {
    // Fall back gracefully to JSON / memory store
  }

  try {
    if (fs.existsSync(JSON_FALLBACK_PATH)) {
      const raw = fs.readFileSync(JSON_FALLBACK_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredDb>;
      memStore = {
        ...memStore,
        ...parsed,
        alertConfig: { ...DEFAULT_ALERT_CONFIG, ...(parsed.alertConfig ?? {}) },
      };
    }
  } catch {
    // Start fresh
  }
}

function flushJsonFallback(): void {
  if (sqliteDb) return;
  try {
    if (fs.existsSync(DATA_DIR)) {
      fs.writeFileSync(JSON_FALLBACK_PATH, JSON.stringify(memStore), 'utf8');
    }
  } catch {
    // Ignore read-only filesystem errors
  }
}

export async function recordHistoryObservation(input: {
  location: IndianLocation;
  recordedAtIso: string;
  usAqi: number;
  pm25: number;
  pm10: number | null;
  temperatureC: number | null;
  humidityPct: number | null;
  windSpeedKmh: number | null;
}): Promise<void> {
  await ensureStoreInitialized();
  const hourBucketIso = input.recordedAtIso.slice(0, 13) + ':00';

  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO aqi_history (loc_id, name, state, lat, lon, recorded_at, us_aqi, pm25, pm10, temp_c, humidity_pct, wind_kmh, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sqlite_recorded')
         ON CONFLICT(loc_id, recorded_at) DO UPDATE SET
           us_aqi = excluded.us_aqi,
           pm25 = excluded.pm25,
           pm10 = excluded.pm10,
           temp_c = excluded.temp_c,
           humidity_pct = excluded.humidity_pct,
           wind_kmh = excluded.wind_kmh`
      )
      .run(
        input.location.id,
        input.location.name,
        input.location.state,
        input.location.latitude,
        input.location.longitude,
        hourBucketIso,
        input.usAqi,
        input.pm25,
        input.pm10,
        input.temperatureC,
        input.humidityPct,
        input.windSpeedKmh
      );
    return;
  }

  const idx = memStore.history.findIndex(
    (h) => h.locId === input.location.id && h.timestampIso === hourBucketIso
  );
  const entry = {
    locId: input.location.id,
    name: input.location.name,
    state: input.location.state,
    lat: input.location.latitude,
    lon: input.location.longitude,
    timestampIso: hourBucketIso,
    usAqi: input.usAqi,
    pm25: input.pm25,
    pm10: input.pm10,
    temperatureC: input.temperatureC,
    humidityPct: input.humidityPct,
    windSpeedKmh: input.windSpeedKmh,
    source: 'sqlite_recorded' as const,
  };
  if (idx >= 0) memStore.history[idx] = entry;
  else memStore.history.push(entry);
  if (memStore.history.length > 2000) {
    memStore.history = memStore.history.slice(-2000);
  }
  flushJsonFallback();
}

export async function getStoredHistoryForLocation(
  lat: number,
  lon: number
): Promise<HistoricalSeriesPoint[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(
        `SELECT recorded_at, us_aqi, pm25, pm10, temp_c, humidity_pct, wind_kmh
         FROM aqi_history
         WHERE ABS(lat - ?) < 0.25 AND ABS(lon - ?) < 0.25
         ORDER BY recorded_at ASC
         LIMIT 500`
      )
      .all(lat, lon);
    return rows.map((r) => ({
      timestampIso: String(r.recorded_at),
      usAqi: Number(r.us_aqi),
      pm25: Number(r.pm25),
      pm10: r.pm10 !== null && r.pm10 !== undefined ? Number(r.pm10) : null,
      temperatureC: r.temp_c !== null && r.temp_c !== undefined ? Number(r.temp_c) : null,
      humidityPct: r.humidity_pct !== null && r.humidity_pct !== undefined ? Number(r.humidity_pct) : null,
      windSpeedKmh: r.wind_kmh !== null && r.wind_kmh !== undefined ? Number(r.wind_kmh) : null,
      source: 'sqlite_recorded',
    }));
  }

  return memStore.history
    .filter((h) => Math.abs(h.lat - lat) < 0.25 && Math.abs(h.lon - lon) < 0.25)
    .sort((a, b) => a.timestampIso.localeCompare(b.timestampIso))
    .map((r) => ({
      timestampIso: r.timestampIso,
      usAqi: r.usAqi,
      pm25: r.pm25,
      pm10: r.pm10,
      temperatureC: r.temperatureC,
      humidityPct: r.humidityPct,
      windSpeedKmh: r.windSpeedKmh,
      source: 'sqlite_recorded',
    }));
}

export async function listSavedLocations(): Promise<SavedLocation[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(`SELECT id, label, custom_name, loc_json, aqi_threshold, pm25_threshold, created_at FROM saved_locations ORDER BY created_at DESC`)
      .all();
    return rows.map((r) => ({
      id: String(r.id),
      label: String(r.label) as SavedLocation['label'],
      customName: String(r.custom_name),
      location: JSON.parse(String(r.loc_json)) as IndianLocation,
      aqiThreshold: Number(r.aqi_threshold),
      pm25Threshold: Number(r.pm25_threshold),
      createdAtIso: String(r.created_at),
    }));
  }
  return [...memStore.savedLocations];
}

export async function upsertSavedLocation(item: SavedLocation): Promise<SavedLocation[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO saved_locations (id, label, custom_name, loc_json, aqi_threshold, pm25_threshold, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           label = excluded.label,
           custom_name = excluded.custom_name,
           loc_json = excluded.loc_json,
           aqi_threshold = excluded.aqi_threshold,
           pm25_threshold = excluded.pm25_threshold`
      )
      .run(
        item.id,
        item.label,
        item.customName,
        JSON.stringify(item.location),
        item.aqiThreshold,
        item.pm25Threshold,
        item.createdAtIso
      );
    return listSavedLocations();
  }
  const idx = memStore.savedLocations.findIndex((s) => s.id === item.id);
  if (idx >= 0) memStore.savedLocations[idx] = item;
  else memStore.savedLocations.unshift(item);
  flushJsonFallback();
  return [...memStore.savedLocations];
}

export async function deleteSavedLocation(id: string): Promise<SavedLocation[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM saved_locations WHERE id = ?`).run(id);
    return listSavedLocations();
  }
  memStore.savedLocations = memStore.savedLocations.filter((s) => s.id !== id);
  flushJsonFallback();
  return [...memStore.savedLocations];
}

export async function getAlertConfig(): Promise<AlertRuleConfig> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    const row = sqliteDb.prepare(`SELECT config_json FROM alert_preferences WHERE id = 'default'`).get();
    if (row?.config_json) {
      return { ...DEFAULT_ALERT_CONFIG, ...(JSON.parse(String(row.config_json)) as Partial<AlertRuleConfig>) };
    }
    return { ...DEFAULT_ALERT_CONFIG };
  }
  return { ...memStore.alertConfig };
}

export async function saveAlertConfig(config: AlertRuleConfig): Promise<AlertRuleConfig> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO alert_preferences (id, config_json, updated_at) VALUES ('default', ?, ?)
         ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(config), new Date().toISOString());
    return config;
  }
  memStore.alertConfig = config;
  flushJsonFallback();
  return config;
}

export async function listAlertLog(): Promise<AlertHistoryItem[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(`SELECT id, event_key, severity, title, body, location_name, triggered_at, acknowledged FROM notification_log ORDER BY triggered_at DESC LIMIT 60`)
      .all();
    return rows.map((r) => ({
      id: String(r.id),
      eventKey: String(r.event_key),
      severity: String(r.severity) as AlertHistoryItem['severity'],
      title: String(r.title),
      body: String(r.body),
      locationName: String(r.location_name),
      triggeredAtIso: String(r.triggered_at),
      acknowledged: Boolean(r.acknowledged),
    }));
  }
  return [...memStore.alertLog].slice(0, 60);
}

export async function logAlertEvent(item: AlertHistoryItem): Promise<{ inserted: boolean; items: AlertHistoryItem[] }> {
  await ensureStoreInitialized();
  const normalized: AlertHistoryItem = {
    id: item.id || `alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    eventKey: item.eventKey,
    severity: item.severity,
    title: item.title,
    body: item.body,
    locationName: item.locationName,
    triggeredAtIso: item.triggeredAtIso || new Date().toISOString(),
    acknowledged: Boolean(item.acknowledged),
  };

  if (sqliteDb) {
    const existing = sqliteDb
      .prepare(`SELECT id FROM notification_log WHERE event_key = ?`)
      .get(normalized.eventKey);
    if (existing) {
      return { inserted: false, items: await listAlertLog() };
    }
    sqliteDb
      .prepare(
        `INSERT INTO notification_log (id, event_key, severity, title, body, location_name, triggered_at, acknowledged)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        normalized.id,
        normalized.eventKey,
        normalized.severity,
        normalized.title,
        normalized.body,
        normalized.locationName,
        normalized.triggeredAtIso,
        normalized.acknowledged ? 1 : 0
      );
    return { inserted: true, items: await listAlertLog() };
  }

  if (memStore.alertLog.some((a) => a.eventKey === item.eventKey)) {
    return { inserted: false, items: [...memStore.alertLog] };
  }
  memStore.alertLog.unshift(item);
  memStore.alertLog = memStore.alertLog.slice(0, 60);
  flushJsonFallback();
  return { inserted: true, items: [...memStore.alertLog] };
}

export async function acknowledgeAlert(id: string): Promise<AlertHistoryItem[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    sqliteDb.prepare(`UPDATE notification_log SET acknowledged = 1 WHERE id = ?`).run(id);
    return listAlertLog();
  }
  memStore.alertLog = memStore.alertLog.map((a) => (a.id === id ? { ...a, acknowledged: true } : a));
  flushJsonFallback();
  return [...memStore.alertLog];
}

export async function listFamilyProfiles(): Promise<CustomFamilyMember[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    const rows = sqliteDb.prepare(`SELECT profile_json FROM family_profiles ORDER BY updated_at ASC`).all();
    return rows.map((r) => JSON.parse(String(r.profile_json)) as CustomFamilyMember);
  }
  return [...memStore.familyProfiles];
}

export async function upsertFamilyProfile(member: CustomFamilyMember): Promise<CustomFamilyMember[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO family_profiles (id, profile_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET profile_json = excluded.profile_json, updated_at = excluded.updated_at`
      )
      .run(member.id, JSON.stringify(member), new Date().toISOString());
    return listFamilyProfiles();
  }
  const idx = memStore.familyProfiles.findIndex((m) => m.id === member.id);
  if (idx >= 0) memStore.familyProfiles[idx] = member;
  else memStore.familyProfiles.push(member);
  flushJsonFallback();
  return [...memStore.familyProfiles];
}

export async function deleteFamilyProfile(id: string): Promise<CustomFamilyMember[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM family_profiles WHERE id = ?`).run(id);
    return listFamilyProfiles();
  }
  memStore.familyProfiles = memStore.familyProfiles.filter((m) => m.id !== id);
  flushJsonFallback();
  return [...memStore.familyProfiles];
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function listCommunityReports(): Promise<CommunityReport[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(
        `SELECT id, category, title, description, lat, lon, location_name, photo_data, status, upvotes, duplicate_cluster_count, created_at
         FROM community_reports
         ORDER BY created_at DESC
         LIMIT 80`
      )
      .all();
    return rows.map((r) => ({
      id: String(r.id),
      category: String(r.category) as ReportCategory,
      title: String(r.title),
      description: String(r.description),
      latitude: Number(r.lat),
      longitude: Number(r.lon),
      locationName: String(r.location_name),
      photoDataUrl: r.photo_data ? String(r.photo_data) : null,
      status: String(r.status) as CommunityReport['status'],
      upvotes: Number(r.upvotes ?? 0),
      duplicateClusterCount: Number(r.duplicate_cluster_count ?? 1),
      createdAtIso: String(r.created_at),
    }));
  }
  return [...memStore.communityReports].slice(0, 80);
}

const SPAM_PATTERNS = [/http:\/\/|https:\/\//i, /buy\s+now|crypto|casino|click\s+here/i];

export async function createCommunityReport(input: {
  category: ReportCategory;
  title: string;
  description: string;
  latitude: number;
  longitude: number;
  locationName: string;
  photoDataUrl: string | null;
}): Promise<{ report: CommunityReport; deduplicated: boolean; reports: CommunityReport[] }> {
  await ensureStoreInitialized();
  const existing = await listCommunityReports();
  const twoHoursMs = 2 * 60 * 60 * 1000;
  const nowMs = Date.now();

  // Duplicate detection within 1.5 km & 2 hours for same category
  const nearbyDup = existing.find((rep) => {
    if (rep.category !== input.category) return false;
    const ageMs = nowMs - Date.parse(rep.createdAtIso);
    if (!Number.isFinite(ageMs) || ageMs > twoHoursMs) return false;
    return haversineKm(rep.latitude, rep.longitude, input.latitude, input.longitude) <= 1.5;
  });

  if (nearbyDup) {
    const nextCluster = nearbyDup.duplicateClusterCount + 1;
    const nextUpvotes = nearbyDup.upvotes + 1;
    if (sqliteDb) {
      sqliteDb
        .prepare(`UPDATE community_reports SET upvotes = ?, duplicate_cluster_count = ? WHERE id = ?`)
        .run(nextUpvotes, nextCluster, nearbyDup.id);
    } else {
      memStore.communityReports = memStore.communityReports.map((r) =>
        r.id === nearbyDup.id ? { ...r, upvotes: nextUpvotes, duplicateClusterCount: nextCluster } : r
      );
      flushJsonFallback();
    }
    const reports = await listCommunityReports();
    const updated = reports.find((r) => r.id === nearbyDup.id) ?? {
      ...nearbyDup,
      upvotes: nextUpvotes,
      duplicateClusterCount: nextCluster,
    };
    return { report: updated, deduplicated: true, reports };
  }

  const flagged = SPAM_PATTERNS.some((rx) => rx.test(input.description) || rx.test(input.title));
  const report: CommunityReport = {
    id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    category: input.category,
    title: input.title,
    description: input.description,
    latitude: Number(input.latitude.toFixed(4)),
    longitude: Number(input.longitude.toFixed(4)),
    locationName: input.locationName,
    photoDataUrl: input.photoDataUrl,
    status: flagged ? 'flagged' : 'reported',
    upvotes: 1,
    duplicateClusterCount: 1,
    createdAtIso: new Date().toISOString(),
  };

  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO community_reports (id, category, title, description, lat, lon, location_name, photo_data, status, upvotes, duplicate_cluster_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        report.id,
        report.category,
        report.title,
        report.description,
        report.latitude,
        report.longitude,
        report.locationName,
        report.photoDataUrl,
        report.status,
        report.upvotes,
        report.duplicateClusterCount,
        report.createdAtIso
      );
  } else {
    memStore.communityReports.unshift(report);
    memStore.communityReports = memStore.communityReports.slice(0, 80);
    flushJsonFallback();
  }

  return { report, deduplicated: false, reports: await listCommunityReports() };
}

export async function upvoteCommunityReport(id: string): Promise<CommunityReport[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    sqliteDb.prepare(`UPDATE community_reports SET upvotes = upvotes + 1 WHERE id = ?`).run(id);
    return listCommunityReports();
  }
  memStore.communityReports = memStore.communityReports.map((r) =>
    r.id === id ? { ...r, upvotes: r.upvotes + 1 } : r
  );
  flushJsonFallback();
  return [...memStore.communityReports];
}

export async function updateCommunityReportStatus(
  id: string,
  status: CommunityReport['status']
): Promise<CommunityReport[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    sqliteDb.prepare(`UPDATE community_reports SET status = ? WHERE id = ?`).run(status, id);
    return listCommunityReports();
  }
  memStore.communityReports = memStore.communityReports.map((r) =>
    r.id === id ? { ...r, status } : r
  );
  flushJsonFallback();
  return [...memStore.communityReports];
}

export async function recordSourceHealth(entry: ApiSourceHealth): Promise<void> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO api_health (source_id, name, status, latency_ms, last_checked, detail)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_id) DO UPDATE SET
           name = excluded.name,
           status = excluded.status,
           latency_ms = excluded.latency_ms,
           last_checked = excluded.last_checked,
           detail = excluded.detail`
      )
      .run(
        entry.id,
        entry.name,
        entry.status,
        entry.latencyMs,
        entry.lastCheckedIso,
        entry.detail
      );
    return;
  }
  memStore.apiHealth[entry.id] = entry;
  flushJsonFallback();
}

export async function listSourceHealth(): Promise<ApiSourceHealth[]> {
  await ensureStoreInitialized();
  if (sqliteDb) {
    const rows = sqliteDb.prepare(`SELECT source_id, name, status, latency_ms, last_checked, detail FROM api_health`).all();
    return rows.map((r) => ({
      id: String(r.source_id),
      name: String(r.name),
      status: String(r.status) as ApiSourceHealth['status'],
      latencyMs: r.latency_ms !== null && r.latency_ms !== undefined ? Number(r.latency_ms) : null,
      lastCheckedIso: String(r.last_checked),
      detail: String(r.detail),
    }));
  }
  return Object.values(memStore.apiHealth);
}
