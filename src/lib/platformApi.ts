import type {
  AirQualitySnapshot,
  AlertHistoryItem,
  AlertRuleConfig,
  ApiSourceHealth,
  CleanAirRouteAlternative,
  CommunityReport,
  CustomFamilyMember,
  FireHotspot,
  HistoricalSeriesPoint,
  IndianLocation,
  Language,
  ReportCategory,
  SavedLocation,
} from '../types/vayu';

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
  return body;
}

export interface SystemHealthResponse {
  ok: boolean;
  timestamp: string;
  sources: ApiSourceHealth[];
  capabilities: {
    geminiReady: boolean;
    firmsReady: boolean;
    mapsReady: boolean;
    sqlitePersistence: boolean;
  };
}

export function fetchSystemHealth(): Promise<SystemHealthResponse> {
  return jsonRequest<SystemHealthResponse>('/api/system/health');
}

export function recordSnapshotHistory(snapshot: AirQualitySnapshot): Promise<{ ok: boolean }> {
  return jsonRequest<{ ok: boolean }>('/api/history/record', {
    method: 'POST',
    body: JSON.stringify({
      location: {
        id: snapshot.location.id,
        name: snapshot.location.name,
        state: snapshot.location.state,
        latitude: snapshot.location.latitude,
        longitude: snapshot.location.longitude,
      },
      recordedAtIso: snapshot.observationTimestampIso,
      usAqi: snapshot.current.usAqi,
      pm25: snapshot.current.pm25,
      pm10: snapshot.current.pm10,
      temperatureC: snapshot.weather.temperatureC,
      humidityPct: snapshot.weather.humidityPct,
      windSpeedKmh: snapshot.weather.windSpeedKmh,
    }),
  });
}

export interface HistoryQueryResponse {
  ok: boolean;
  range: string;
  requestedDays: number;
  coveredDays: number;
  sqlitePointsCount: number;
  limitationNote: string;
  points: HistoricalSeriesPoint[];
}

export function fetchHistoricalAnalytics(
  lat: number,
  lon: number,
  range: '24h' | '7d' | '30d' | '6m' | '1y'
): Promise<HistoryQueryResponse> {
  return jsonRequest<HistoryQueryResponse>(
    `/api/history?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&range=${encodeURIComponent(range)}`
  );
}

export function fetchSavedLocations(): Promise<{ ok: boolean; locations: SavedLocation[] }> {
  return jsonRequest<{ ok: boolean; locations: SavedLocation[] }>('/api/locations');
}

export function saveFavoriteLocation(payload: {
  id?: string;
  label: SavedLocation['label'];
  customName: string;
  location: IndianLocation;
  aqiThreshold: number;
  pm25Threshold: number;
}): Promise<{ ok: boolean; location: SavedLocation; locations: SavedLocation[] }> {
  return jsonRequest('/api/locations', { method: 'POST', body: JSON.stringify(payload) });
}

export function removeSavedLocation(id: string): Promise<{ ok: boolean; locations: SavedLocation[] }> {
  return jsonRequest(`/api/locations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchAlertPreferences(): Promise<{ ok: boolean; config: AlertRuleConfig }> {
  return jsonRequest('/api/alerts/config');
}

export function updateAlertPreferences(
  config: AlertRuleConfig
): Promise<{ ok: boolean; config: AlertRuleConfig }> {
  return jsonRequest('/api/alerts/config', { method: 'PUT', body: JSON.stringify(config) });
}

export function fetchAlertLog(): Promise<{ ok: boolean; items: AlertHistoryItem[] }> {
  return jsonRequest('/api/alerts/log');
}

export function recordAlertEvent(payload: {
  eventKey: string;
  severity: AlertHistoryItem['severity'];
  title: string;
  body: string;
  locationName: string;
}): Promise<{ ok: boolean; inserted: boolean; items: AlertHistoryItem[] }> {
  return jsonRequest('/api/alerts/log', { method: 'POST', body: JSON.stringify(payload) });
}

export function acknowledgeAlertEvent(id: string): Promise<{ ok: boolean; items: AlertHistoryItem[] }> {
  return jsonRequest(`/api/alerts/log/${encodeURIComponent(id)}/ack`, { method: 'POST' });
}

export function fetchFamilyProfiles(): Promise<{ ok: boolean; members: CustomFamilyMember[] }> {
  return jsonRequest('/api/family-profiles');
}

export function saveFamilyProfile(
  member: Omit<CustomFamilyMember, 'id'> & { id?: string }
): Promise<{ ok: boolean; member: CustomFamilyMember; members: CustomFamilyMember[] }> {
  return jsonRequest('/api/family-profiles', { method: 'POST', body: JSON.stringify(member) });
}

export function removeFamilyProfile(id: string): Promise<{ ok: boolean; members: CustomFamilyMember[] }> {
  return jsonRequest(`/api/family-profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchCommunityReports(): Promise<{ ok: boolean; reports: CommunityReport[] }> {
  return jsonRequest('/api/reports');
}

export function submitCommunityReport(payload: {
  category: ReportCategory;
  title: string;
  description: string;
  latitude: number;
  longitude: number;
  locationName: string;
  photoDataUrl: string | null;
}): Promise<{ ok: boolean; report: CommunityReport; deduplicated: boolean; reports: CommunityReport[] }> {
  return jsonRequest('/api/reports', { method: 'POST', body: JSON.stringify(payload) });
}

export function upvoteReport(id: string): Promise<{ ok: boolean; reports: CommunityReport[] }> {
  return jsonRequest(`/api/reports/${encodeURIComponent(id)}/upvote`, { method: 'POST' });
}

export function moderateReportStatus(
  id: string,
  status: CommunityReport['status']
): Promise<{ ok: boolean; reports: CommunityReport[] }> {
  return jsonRequest(`/api/reports/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function fetchFireHotspots(params: {
  lat: number;
  lon: number;
  radiusKm?: number;
  days?: number;
  windDir?: number | null;
}): Promise<{
  ok: boolean;
  hotspots: FireHotspot[];
  radiusKm: number;
  days: number;
  firmsKeyConfigured: boolean;
}> {
  const url = new URL('/api/hotspots', window.location.origin);
  url.searchParams.set('lat', String(params.lat));
  url.searchParams.set('lon', String(params.lon));
  if (params.radiusKm) url.searchParams.set('radiusKm', String(params.radiusKm));
  if (params.days) url.searchParams.set('days', String(params.days));
  if (params.windDir !== null && params.windDir !== undefined) {
    url.searchParams.set('windDir', String(params.windDir));
  }
  return jsonRequest(url.pathname + url.search);
}

export function fetchCleanAirRoutes(payload: {
  originLat?: number;
  originLon?: number;
  originQuery?: string;
  destLat?: number;
  destLon?: number;
  destQuery?: string;
  mode: 'foot' | 'bicycle' | 'driving';
}): Promise<{
  ok: boolean;
  originLabel: string;
  destLabel: string;
  routes: CleanAirRouteAlternative[];
  methodologyNote: string;
}> {
  return jsonRequest('/api/routes/clean-air', { method: 'POST', body: JSON.stringify(payload) });
}

export function fetchGlobeCityExplanation(
  snapshot: AirQualitySnapshot,
  language: Language
): Promise<{ ok: boolean; mode: 'ai' | 'fallback'; summary: string }> {
  return jsonRequest('/api/globe-explain', {
    method: 'POST',
    body: JSON.stringify({
      cityName: snapshot.location.name,
      state: snapshot.location.state,
      usAqi: snapshot.current.usAqi,
      pm25: snapshot.current.pm25,
      pm10: snapshot.current.pm10,
      dominantPollutant: snapshot.dominantPollutant,
      windSpeedKmh: snapshot.weather.windSpeedKmh,
      windDirectionDeg: snapshot.weather.windDirectionDeg ?? null,
      humidityPct: snapshot.weather.humidityPct,
      language,
    }),
  });
}
