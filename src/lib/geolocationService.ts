import { ALL_MONITORED_CITIES } from './aqiCities';
import type {
  AirQualitySnapshot,
  HouseholdProfile,
  IndianLocation,
  Language,
} from '../types/vayu';

export type HealthWarningSeverity = 'sensitive' | 'elevated' | 'high' | 'critical';

export interface HealthWarningEvaluation {
  severity: HealthWarningSeverity;
  usAqi: number;
  pm25: number;
  whoMultiple: number;
  title: string;
  summary: string;
  immediateActions: string[];
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestMonitoredCity(
  lat: number,
  lon: number
): { city: IndianLocation; distanceKm: number } {
  let best = ALL_MONITORED_CITIES[0];
  let bestDist = Infinity;
  for (const city of ALL_MONITORED_CITIES) {
    const dist = haversineDistanceKm(lat, lon, city.latitude, city.longitude);
    if (dist < bestDist) {
      bestDist = dist;
      best = city;
    }
  }
  return { city: best, distanceKm: Number(bestDist.toFixed(1)) };
}

export function formatCoordPair(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}°${ns}, ${Math.abs(lon).toFixed(4)}°${ew}`;
}

export function buildFallbackCoordinateLocation(
  lat: number,
  lon: number,
  lang: Language,
  accuracyMeters?: number
): IndianLocation {
  const roundedLat = Number(lat.toFixed(4));
  const roundedLon = Number(lon.toFixed(4));
  const { city, distanceKm } = findNearestMonitoredCity(roundedLat, roundedLon);
  const coordText = formatCoordPair(roundedLat, roundedLon);

  const areaLabel =
    distanceKm <= 35
      ? lang === 'hi'
        ? `${city.name} के पास (${distanceKm} किमी)`
        : `Near ${city.name} (~${distanceKm} km)`
      : lang === 'hi'
      ? `मेरा GPS स्थान (${coordText})`
      : `GPS Location (${coordText})`;

  return {
    id: `geo-${roundedLat}-${roundedLon}`,
    name: areaLabel,
    state: distanceKm <= 35 ? `${city.state} · ${coordText}` : coordText,
    latitude: roundedLat,
    longitude: roundedLon,
    isCurrentLocation: true,
    exactAreaLabel: `${areaLabel}, ${city.state} (${coordText})`,
    accuracyMeters,
  };
}

export async function resolveExactLocationFromCoords(
  lat: number,
  lon: number,
  lang: Language,
  accuracyMeters?: number,
  externalSignal?: AbortSignal
): Promise<IndianLocation> {
  const roundedLat = Number(lat.toFixed(4));
  const roundedLon = Number(lon.toFixed(4));
  const fallback = buildFallbackCoordinateLocation(roundedLat, roundedLon, lang, accuracyMeters);

  const controller = new AbortController();
  const onAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      return fallback;
    }
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = globalThis.setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(
      `/api/reverse-geocode?lat=${encodeURIComponent(roundedLat)}&lon=${encodeURIComponent(roundedLon)}`,
      { signal: controller.signal }
    );
    if (!res.ok) return fallback;

    const json = (await res.json()) as {
      ok?: boolean;
      name?: string;
      state?: string;
      exactAreaLabel?: string;
    };
    if (!json?.ok || !json.name) return fallback;

    return {
      id: `geo-${roundedLat}-${roundedLon}`,
      name: json.name,
      state: json.state || fallback.state,
      latitude: roundedLat,
      longitude: roundedLon,
      isCurrentLocation: true,
      exactAreaLabel: json.exactAreaLabel || `${json.name}, ${json.state || ''}`.trim(),
      accuracyMeters,
    };
  } catch {
    return fallback;
  } finally {
    globalThis.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onAbort);
    }
  }
}

export function evaluateHealthWarning(
  snapshot: AirQualitySnapshot | null,
  profile: HouseholdProfile,
  lang: Language
): HealthWarningEvaluation | null {
  if (!snapshot) return null;

  const usAqi = snapshot.current.usAqi;
  const cpcbAqi = snapshot.cpcb.estimatedSubIndex;
  const effectiveAqi = Math.max(usAqi, cpcbAqi);
  const pm25 = snapshot.current.pm25;
  const whoMultiple = snapshot.whoPm25Ratio ?? Number((pm25 / 15).toFixed(1));
  const area = snapshot.location.exactAreaLabel || `${snapshot.location.name}, ${snapshot.location.state}`;
  const isHi = lang === 'hi';

  const hasSensitiveMembers =
    profile.members.childrenUnder12 ||
    profile.members.elderly60Plus ||
    profile.members.respiratoryOrCardiacSensitive ||
    profile.members.outdoorWorkers;

  // 401–500: Severe
  if (cpcbAqi >= 401 || usAqi >= 401) {
    return {
      severity: 'critical',
      usAqi,
      pm25,
      whoMultiple,
      title: isHi
        ? `गंभीर आपातकाल (401–500 · Severe): ${snapshot.location.name} में हवा खतरनाक (CPCB ${cpcbAqi} / US AQI ${usAqi})`
        : `Severe Air Warning (401–500 · Severe): ${snapshot.location.name} (CPCB ${cpcbAqi} / US AQI ${usAqi})`,
      summary: isHi
        ? `${area}: स्वस्थ लोगों में भी श्वसन प्रभाव; हल्की शारीरिक गतिविधि या फेफड़े/हृदय रोगियों पर गंभीर स्वास्थ्य प्रभाव। (PM2.5 ${pm25} µg/m³, WHO सीमा से ${whoMultiple}×)`
        : `${area}: Respiratory effects even in healthy people; serious health impacts during light physical activity or for lung/heart patients. (PM2.5 ${pm25} µg/m³, ${whoMultiple}× WHO limit)`,
      immediateActions: isHi
        ? [
            'सभी बाहरी शारीरिक गतिविधि व बच्चों का बाहर निकलना तुरंत बंद करें।',
            'खिड़कियां व दरवाजे बंद रखें और HEPA एयर प्यूरीफायर चलाएं।',
            'अनिवाय होने पर अच्छी तरह फिट किया हुआ N95/FFP2 मास्क ही पहनें।',
          ]
        : [
            'Halt all outdoor physical activity, including light exertion for sensitive groups.',
            'Keep windows and exterior doors sealed; run a HEPA air purifier continuously.',
            'Wear a tightly fitted N95/FFP2 respirator if stepping outside is unavoidable.',
          ],
    };
  }

  // 301–400: Very Poor
  if (cpcbAqi >= 301 || usAqi >= 301) {
    return {
      severity: 'critical',
      usAqi,
      pm25,
      whoMultiple,
      title: isHi
        ? `बहुत खराब चेतावनी (301–400 · Very Poor): ${snapshot.location.name} (CPCB ${cpcbAqi} / US AQI ${usAqi})`
        : `Very Poor Air Warning (301–400 · Very Poor): ${snapshot.location.name} (CPCB ${cpcbAqi} / US AQI ${usAqi})`,
      summary: isHi
        ? `${area}: लंबे समय तक संपर्क में रहने पर श्वसन संबंधी बीमारी; फेफड़ों और हृदय रोगियों पर गहरा असर। (PM2.5 ${pm25} µg/m³, WHO से ${whoMultiple}×)`
        : `${area}: Respiratory illness on prolonged exposure; stronger effects on lung and heart patients. (PM2.5 ${pm25} µg/m³, ${whoMultiple}× WHO limit)`,
      immediateActions: isHi
        ? [
            'बाहरी व्यायाम, दौड़ और लंबे समय तक बाहर रुकना तुरंत रोकें।',
            'फेफड़े व हृदय रोगियों तथा बुजुर्गों को घर के अंदर रखें और दवाइयां तैयार रखें।',
            'बाहर निकलना जरूरी हो तो फिटेड N95/FFP2 मास्क पहनें।',
          ]
        : [
            'Stop prolonged outdoor exposure and all outdoor workouts immediately.',
            'Keep people with lung or heart disease, children, and seniors indoors.',
            'Wear a snug N95/FFP2 mask when stepping outside; keep rescue medication handy.',
          ],
    };
  }

  // 201–300: Poor
  if (cpcbAqi >= 201 || usAqi >= 201) {
    return {
      severity: 'high',
      usAqi,
      pm25,
      whoMultiple,
      title: isHi
        ? `खराब हवा चेतावनी (201–300 · Poor): ${snapshot.location.name} (CPCB ${cpcbAqi} / US AQI ${usAqi})`
        : `Poor Air Warning (201–300 · Poor): ${snapshot.location.name} (CPCB ${cpcbAqi} / US AQI ${usAqi})`,
      summary: isHi
        ? `${area}: लंबे समय तक संपर्क में रहने पर सांस लेने में तकलीफ; हृदय रोगियों को परेशानी। (PM2.5 ${pm25} µg/m³, WHO से ${whoMultiple}×)`
        : `${area}: Breathing discomfort on prolonged exposure; discomfort for heart disease patients. (PM2.5 ${pm25} µg/m³, ${whoMultiple}× WHO limit)`,
      immediateActions: isHi
        ? [
            'हृदय व श्वसन रोगी, बच्चे और बुजुर्ग लंबे समय तक बाहर रहने से बचें।',
            `जरूरी काम केवल सबसे साफ समय (${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}) में करें।`,
            'ट्रैफिक के पास या बाहर निकलते समय N95/FFP2 मास्क का उपयोग करें।',
          ]
        : [
            'Limit prolonged outdoor time, especially for people with heart or lung conditions.',
            `Schedule essential errands during the cleanest window (${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}).`,
            'Wear a snug N95/FFP2 mask when commuting or near road traffic.',
          ],
    };
  }

  // 101–200: Moderately Polluted
  if (effectiveAqi >= 101) {
    return {
      severity: 'elevated',
      usAqi,
      pm25,
      whoMultiple,
      title: isHi
        ? `मध्यम प्रदूषित अलर्ट (101–200 · Moderately Polluted): ${snapshot.location.name} (AQI ${effectiveAqi})`
        : `Moderately Polluted Alert (101–200): ${snapshot.location.name} (CPCB ${cpcbAqi} / US AQI ${usAqi})`,
      summary: isHi
        ? `${area}: फेफड़े/हृदय रोगियों, बच्चों और बुजुर्गों को सांस लेने में तकलीफ। (PM2.5 ${pm25} µg/m³, WHO से ${whoMultiple}×)`
        : `${area}: Breathing discomfort for people with lung/heart disease, children, and older adults. (PM2.5 ${pm25} µg/m³, ${whoMultiple}× WHO limit)`,
      immediateActions: isHi
        ? [
            'बच्चों, वरिष्ठ नागरिकों व फेफड़े/हृदय रोगियों का बाहर कठिन व्यायाम कम करें।',
            `बाहरी गतिविधियाँ सबसे साफ समय (${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}) में रखें।`,
          ]
        : [
            'Reduce strenuous outdoor exertion for children, older adults, and lung/heart patients.',
            `Prefer outdoor errands during the cleanest window (${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}).`,
          ],
    };
  }

  // 51–100: Satisfactory (Minor breathing discomfort to sensitive people)
  if (effectiveAqi >= 51 && hasSensitiveMembers) {
    return {
      severity: 'sensitive',
      usAqi,
      pm25,
      whoMultiple,
      title: isHi
        ? `संतोषजनक · संवेदनशील सावधानी (51–100): ${snapshot.location.name} (AQI ${effectiveAqi})`
        : `Satisfactory · Sensitive-Group Caution (51–100): ${snapshot.location.name} (AQI ${effectiveAqi})`,
      summary: isHi
        ? `${area}: संवेदनशील लोगों को हल्की सांस लेने में परेशानी हो सकती है। (PM2.5 ${pm25} µg/m³) भारी ट्रैफिक समय (${snapshot.worstWindow.startLabel}–${snapshot.worstWindow.endLabel}) टालें।`
        : `${area}: Minor breathing discomfort to sensitive people. (${pm25} µg/m³ PM2.5) Avoid peak traffic hours (${snapshot.worstWindow.startLabel}–${snapshot.worstWindow.endLabel}).`,
      immediateActions: isHi
        ? [
            `बाहरी सैर या खेल सबसे साफ समय (${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}) में रखें।`,
            'संवेदनशील सदस्य दवाइयां/इनहेलर पास रखें और मुख्य सड़क से दूर मार्ग चुनें।',
          ]
        : [
            `Prefer outdoor walks during ${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}.`,
            'Keep rescue inhalers handy and choose routes away from busy roadways.',
          ],
    };
  }

  // 0–50: Good (Minimal impact)
  return null;
}

const sentNotificationKeys = new Set<string>();

export function clearSentHealthNotifications(): void {
  sentNotificationKeys.clear();
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestHealthNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission !== 'default') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function hasSentHealthNotification(
  locationId: string,
  severity: HealthWarningSeverity
): boolean {
  return sentNotificationKeys.has(`${locationId}_${severity}`);
}

export function sendBrowserHealthNotification(
  warning: HealthWarningEvaluation,
  location: IndianLocation,
  lang: Language
): boolean {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  const dedupeKey = `${location.id}_${warning.severity}`;
  if (sentNotificationKeys.has(dedupeKey)) {
    return false;
  }

  try {
    const areaText = location.exactAreaLabel || `${location.name}, ${location.state}`;
    const body =
      lang === 'hi'
        ? `${areaText} · US AQI ${warning.usAqi} · PM2.5 ${warning.pm25} µg/m³ (${warning.whoMultiple}× WHO)। ${warning.immediateActions[0] ?? ''}`
        : `${areaText} · US AQI ${warning.usAqi} · PM2.5 ${warning.pm25} µg/m³ (${warning.whoMultiple}× WHO). ${warning.immediateActions[0] ?? ''}`;

    new Notification(warning.title, {
      body,
      tag: `vayusaathi-health-${location.id}`,
    });
    sentNotificationKeys.add(dedupeKey);
    return true;
  } catch {
    return false;
  }
}
