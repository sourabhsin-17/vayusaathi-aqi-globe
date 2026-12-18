import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Compass,
  Flame,
  LayoutDashboard,
  Megaphone,
  Moon,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import { AskAssistant } from './components/AskAssistant';
import { AtmosphericDriftLayer } from './components/AtmosphericDriftLayer';
import { BriefingSlideDeck } from './components/BriefingSlideDeck';
import { CityAqiDirectory } from './components/CityAqiDirectory';
import { CityHeroCarousel } from './components/CityHeroCarousel';
import { DashboardSections } from './components/DashboardSections';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LiveGpsHealthBanner, type GpsSyncStatus } from './components/LiveGpsHealthBanner';
import { LiveOverviewCard } from './components/LiveOverviewCard';
import { LocationExplorer } from './components/LocationExplorer';
import { SetupWizard } from './components/SetupWizard';
import { SystemHealthDrawer } from './components/SystemHealthDrawer';
import { WhatIfCalculator } from './components/WhatIfCalculator';
import {
  AUTO_REFRESH_INTERVAL_MS,
  fetchLiveAirAndWeather,
  getLastKnownSnapshot,
  LIVE_UNAVAILABLE_MESSAGE,
} from './lib/airQualityService';
import {
  buildFallbackCoordinateLocation,
  evaluateHealthWarning,
  getNotificationPermissionState,
  hasSentHealthNotification,
  requestHealthNotificationPermission,
  resolveExactLocationFromCoords,
  sendBrowserHealthNotification,
} from './lib/geolocationService';
import { t } from './lib/i18n';
import { DEFAULT_PROFILE, type SamplePersona } from './lib/personas';
import {
  fetchAlertLog,
  fetchCommunityReports,
  fetchFireHotspots,
  recordAlertEvent,
  recordSnapshotHistory,
} from './lib/platformApi';
import { fetchPersonalizedAdvisory } from './lib/recommendationService';
import { householdProfileSchema } from './lib/validators';
import type {
  AdvisoryResult,
  AirQualitySnapshot,
  CommunityReport,
  FireHotspot,
  HouseholdProfile,
  IndianLocation,
  ThemeMode,
} from './types/vayu';

const LazyAiForecastPanel = lazy(() =>
  import('./components/AiForecastPanel').then((m) => ({ default: m.AiForecastPanel }))
);
const LazyHistoricalAnalytics = lazy(() =>
  import('./components/HistoricalAnalytics').then((m) => ({ default: m.HistoricalAnalytics }))
);
const LazyCleanAirRouteFinder = lazy(() =>
  import('./components/CleanAirRouteFinder').then((m) => ({ default: m.CleanAirRouteFinder }))
);
const LazySourceIntelligencePanel = lazy(() =>
  import('./components/SourceIntelligencePanel').then((m) => ({
    default: m.SourceIntelligencePanel,
  }))
);
const LazySmartAlertsLocationsPanel = lazy(() =>
  import('./components/SmartAlertsLocationsPanel').then((m) => ({
    default: m.SmartAlertsLocationsPanel,
  }))
);
const LazyFamilySchoolSafetyPanel = lazy(() =>
  import('./components/FamilySchoolSafetyPanel').then((m) => ({
    default: m.FamilySchoolSafetyPanel,
  }))
);
const LazyCommunityReportingPanel = lazy(() =>
  import('./components/CommunityReportingPanel').then((m) => ({
    default: m.CommunityReportingPanel,
  }))
);

const PROFILE_STORAGE_KEY = 'vayusaathi_profile_v1';
const EASY_READ_STORAGE_KEY = 'vayusaathi_easy_read_v1';
const THEME_STORAGE_KEY = 'vayusaathi_theme_v1';

type WorkspaceTab = 'overview' | 'forecast' | 'routes' | 'safety' | 'community';

function isSameLocationTarget(
  a: AirQualitySnapshot['location'] | undefined | null,
  b: HouseholdProfile['location']
): boolean {
  if (!a) return false;
  if (a.id === b.id) return true;
  return (
    Math.abs(a.latitude - b.latitude) < 0.005 &&
    Math.abs(a.longitude - b.longitude) < 0.005
  );
}

function loadSavedProfile(): { profile: HouseholdProfile; hasSaved: boolean } {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { profile: DEFAULT_PROFILE, hasSaved: false };
  }
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return { profile: DEFAULT_PROFILE, hasSaved: false };
    const parsed = householdProfileSchema.safeParse(JSON.parse(raw));
    if (parsed.success) {
      return { profile: parsed.data, hasSaved: true };
    }
  } catch {
    // Fall back to default profile if storage is corrupted
  }
  return { profile: DEFAULT_PROFILE, hasSaved: false };
}

function loadEasyReadPreference(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(EASY_READ_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function loadSavedTheme(): ThemeMode {
  if (typeof window === 'undefined' || !window.localStorage) return 'dark';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function WorkspaceFallback({ lang }: { lang: HouseholdProfile['language'] }) {
  return (
    <div className="obsidian-surface rounded-3xl p-10 text-center text-xs font-medium text-[#9FB0C7]">
      {lang === 'hi' ? 'मॉड्यूल लोड हो रहा है...' : 'Loading intelligence module...'}
    </div>
  );
}

export default function App() {
  const initial = loadSavedProfile();
  const [profile, setProfile] = useState<HouseholdProfile>(initial.profile);
  const [view, setView] = useState<'setup' | 'dashboard'>('dashboard');
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('overview');
  const [easyRead, setEasyRead] = useState<boolean>(loadEasyReadPreference);
  const [theme, setTheme] = useState<ThemeMode>(loadSavedTheme);

  const [snapshot, setSnapshot] = useState<AirQualitySnapshot | null>(null);
  const [aqLoading, setAqLoading] = useState(false);
  const [aqError, setAqError] = useState<string | null>(null);

  const [advisoryResult, setAdvisoryResult] = useState<AdvisoryResult | null>(null);
  const [advisoryLoading, setAdvisoryLoading] = useState(false);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  const [hotspots, setHotspots] = useState<FireHotspot[]>([]);
  const [hotspotsLoading, setHotspotsLoading] = useState(false);
  const [firmsKeyConfigured, setFirmsKeyConfigured] = useState(false);
  const [hotspotFilter, setHotspotFilter] = useState({ radiusKm: 350, days: 3 });
  const [reports, setReports] = useState<CommunityReport[]>([]);
  const [unreadAlertCount, setUnreadAlertCount] = useState(0);
  const [healthDrawerOpen, setHealthDrawerOpen] = useState(false);

  const [gpsStatus, setGpsStatus] = useState<GpsSyncStatus>(
    initial.profile.location.isCurrentLocation ? 'locked' : 'idle'
  );
  const [gpsStatusNote, setGpsStatusNote] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getNotificationPermissionState());
  const [warningDismissedKey, setWarningDismissedKey] = useState<string | null>(null);
  const [browserAlertSentKey, setBrowserAlertSentKey] = useState<string | null>(null);

  const profileRef = useRef(profile);
  profileRef.current = profile;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const geoAbortRef = useRef<AbortController | null>(null);
  const didAutoAttemptGpsRef = useRef(false);
  const recordedHistoryKeysRef = useRef<Set<string>>(new Set());
  const recordedAlertKeysRef = useRef<Set<string>>(new Set());

  const lang = profile.language;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('light', theme === 'light');
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      } catch {
        // Ignore quota errors
      }
    }
  }, [theme]);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      geoAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    void fetchCommunityReports()
      .then((res) => setReports(res.reports))
      .catch(() => {});
    void fetchAlertLog()
      .then((res) => setUnreadAlertCount(res.items.filter((item) => !item.acknowledged).length))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
    } catch {
      // Ignore quota errors
    }
  }, [profile]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(EASY_READ_STORAGE_KEY, String(easyRead));
    } catch {
      // Ignore quota errors
    }
  }, [easyRead]);

  const detectAndLockGps = useCallback((isAutomatic: boolean) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('unavailable');
      setGpsStatusNote(
        profileRef.current.language === 'hi'
          ? 'GPS उपलब्ध नहीं — नीचे से शहर चुनें।'
          : 'GPS unavailable — pick a city below.'
      );
      return;
    }

    setGpsStatus('locating');
    setGpsStatusNote(
      profileRef.current.language === 'hi'
        ? 'GPS स्थान खोज रहे हैं...'
        : 'Pinpointing your GPS location...'
    );

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const currentLang = profileRef.current.language;
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        const accuracy = Number.isFinite(pos.coords.accuracy)
          ? pos.coords.accuracy
          : undefined;

        const immediateLocation = buildFallbackCoordinateLocation(
          lat,
          lon,
          currentLang,
          accuracy
        );

        setProfile((prev) => ({ ...prev, location: immediateLocation }));
        setGpsStatus('locked');
        setGpsStatusNote(null);

        geoAbortRef.current?.abort();
        const controller = new AbortController();
        geoAbortRef.current = controller;

        void resolveExactLocationFromCoords(
          lat,
          lon,
          currentLang,
          accuracy,
          controller.signal
        ).then((resolvedLocation) => {
          if (controller.signal.aborted) return;
          if (profileRef.current.location.id !== immediateLocation.id) return;

          setProfile((prev) =>
            prev.location.id === immediateLocation.id
              ? { ...prev, location: resolvedLocation }
              : prev
          );
          setSnapshot((prev) =>
            prev && prev.location.id === immediateLocation.id
              ? { ...prev, location: resolvedLocation }
              : prev
          );
          setGpsStatusNote(null);
        });
      },
      (err) => {
        const currentLang = profileRef.current.language;
        const denied = err?.code === 1;
        setGpsStatus(denied ? 'denied' : 'unavailable');
        setGpsStatusNote(
          denied
            ? currentLang === 'hi'
              ? isAutomatic
                ? 'GPS अनुमति बंद है। शहर चुनें या लोकेशन चालू करें।'
                : 'GPS अनुमति अस्वीकृत है। शहर चुनें या सेटिंग्स से अनुमति दें।'
              : isAutomatic
              ? 'Location blocked. Enable GPS or search your city below.'
              : 'Location denied. Allow access in settings or pick a city below.'
            : currentLang === 'hi'
            ? 'GPS सिग्नल नहीं मिला। नीचे से शहर चुनें।'
            : 'GPS fix failed. Retry or pick a city below.'
        );
      },
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 }
    );
  }, []);

  // Automatically connect to GPS once when the app opens (never re-prompts if denied)
  useEffect(() => {
    if (didAutoAttemptGpsRef.current) return;
    didAutoAttemptGpsRef.current = true;

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('unavailable');
      return;
    }

    const permQuery = navigator.permissions?.query;
    if (typeof permQuery === 'function') {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((status) => {
          if (status.state === 'denied') {
            setGpsStatus('denied');
            setGpsStatusNote(
              profileRef.current.language === 'hi'
                ? 'GPS ब्लॉक है। स्थानीय AQI के लिए शहर खोजें।'
                : 'Location blocked. Search your city for local AQI.'
            );
            return;
          }
          detectAndLockGps(true);
        })
        .catch(() => {
          detectAndLockGps(true);
        });
    } else {
      detectAndLockGps(true);
    }
  }, [detectAndLockGps]);

  const loadTelemetryAndAdvisory = useCallback(
    async (targetProfile: HouseholdProfile, forceRefresh = false) => {
      requestSeqRef.current += 1;
      const seq = requestSeqRef.current;

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      // Never allow a previous city's telemetry or advisory to bleed into a newly selected city
      if (!isSameLocationTarget(snapshotRef.current?.location, targetProfile.location)) {
        const cachedPrior = getLastKnownSnapshot(targetProfile.location);
        setSnapshot(cachedPrior);
        setAdvisoryResult(null);
      }

      setAqLoading(true);
      setAqError(null);
      try {
        const liveSnapshot = await fetchLiveAirAndWeather(targetProfile.location, {
          forceRefresh,
          signal: controller.signal,
        });
        if (seq !== requestSeqRef.current || controller.signal.aborted) return;

        // Preserve any resolved exactAreaLabel / accuracyMeters on the active location
        const latestLoc =
          profileRef.current.location.id === liveSnapshot.location.id
            ? profileRef.current.location
            : liveSnapshot.location;

        const normalizedSnapshot: AirQualitySnapshot = {
          ...liveSnapshot,
          location: latestLoc,
        };

        setSnapshot(normalizedSnapshot);
        setAqLoading(false);

        const recordKey = `${normalizedSnapshot.location.id}_${normalizedSnapshot.observationTimestampIso}`;
        if (!recordedHistoryKeysRef.current.has(recordKey)) {
          recordedHistoryKeysRef.current.add(recordKey);
          void recordSnapshotHistory(normalizedSnapshot).catch(() => {});
        }

        setAdvisoryLoading(true);
        const advice = await fetchPersonalizedAdvisory(
          normalizedSnapshot,
          targetProfile,
          controller.signal
        );
        if (seq !== requestSeqRef.current || controller.signal.aborted) return;

        setAdvisoryResult(advice);
      } catch (err) {
        if (controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }
        const detail = err instanceof Error ? err.message : '';
        const friendlyError =
          detail && detail !== LIVE_UNAVAILABLE_MESSAGE
            ? `${LIVE_UNAVAILABLE_MESSAGE} (${detail})`
            : LIVE_UNAVAILABLE_MESSAGE;
        setAqError(friendlyError);

        // Only keep an older reading if it strictly belongs to the currently selected city
        const currentSnap = snapshotRef.current;
        if (currentSnap && isSameLocationTarget(currentSnap.location, targetProfile.location)) {
          setSnapshot({ ...currentSnap, isStale: true });
        } else {
          setSnapshot(getLastKnownSnapshot(targetProfile.location));
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setAqLoading(false);
          setAdvisoryLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (view === 'dashboard') {
      void loadTelemetryAndAdvisory(profile, false);
    }
  }, [
    view,
    profile.location.id,
    profile.location.latitude,
    profile.location.longitude,
    profile.language,
    loadTelemetryAndAdvisory,
  ]);

  // Fetch satellite fire hotspots when active snapshot coordinates or filter change
  useEffect(() => {
    let active = true;
    const lat = snapshot?.location.latitude ?? profile.location.latitude;
    const lon = snapshot?.location.longitude ?? profile.location.longitude;
    const windDir = snapshot?.weather.windDirectionDeg ?? null;

    setHotspotsLoading(true);
    void fetchFireHotspots({
      lat,
      lon,
      radiusKm: hotspotFilter.radiusKm,
      days: hotspotFilter.days,
      windDir,
    })
      .then((res) => {
        if (!active) return;
        setHotspots(res.hotspots);
        setFirmsKeyConfigured(res.firmsKeyConfigured);
      })
      .catch(() => {
        if (active) setHotspots([]);
      })
      .finally(() => {
        if (active) setHotspotsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    snapshot?.location.latitude,
    snapshot?.location.longitude,
    snapshot?.weather.windDirectionDeg,
    profile.location.latitude,
    profile.location.longitude,
    hotspotFilter.radiusKm,
    hotspotFilter.days,
  ]);

  // Automatic periodic multi-source verification every 5 minutes + on tab refocus
  useEffect(() => {
    if (view !== 'dashboard') return;

    const timer = window.setInterval(() => {
      void loadTelemetryAndAdvisory(profileRef.current, true);
    }, AUTO_REFRESH_INTERVAL_MS);

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const curSnapshot = snapshotRef.current;
      if (!curSnapshot) {
        void loadTelemetryAndAdvisory(profileRef.current, true);
        return;
      }
      const ageMs = Date.now() - Date.parse(curSnapshot.fetchedAtIso);
      if (!Number.isFinite(ageMs) || ageMs >= AUTO_REFRESH_INTERVAL_MS) {
        void loadTelemetryAndAdvisory(profileRef.current, true);
      }
    };

    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [view, loadTelemetryAndAdvisory]);

  const healthWarning = useMemo(
    () => evaluateHealthWarning(snapshot, profile, lang),
    [snapshot, profile, lang]
  );

  const activeWarningKey =
    snapshot && healthWarning ? `${snapshot.location.id}_${healthWarning.severity}` : null;

  useEffect(() => {
    if (!snapshot || !healthWarning || !activeWarningKey) return;
    if (notificationPermission === 'granted') {
      const sent = sendBrowserHealthNotification(healthWarning, snapshot.location, lang);
      if (sent) {
        setBrowserAlertSentKey(activeWarningKey);
      }
    }

    const dayBucket = new Date().toISOString().slice(0, 10);
    const alertEventKey = `${activeWarningKey}_${dayBucket}`;
    if (!recordedAlertKeysRef.current.has(alertEventKey)) {
      recordedAlertKeysRef.current.add(alertEventKey);
      void recordAlertEvent({
        eventKey: alertEventKey,
        severity:
          healthWarning.severity === 'critical' || healthWarning.severity === 'high'
            ? 'critical'
            : 'warning',
        title: healthWarning.title,
        body: healthWarning.summary,
        locationName: snapshot.location.name,
      })
        .then((res) => {
          setUnreadAlertCount(res.items.filter((item) => !item.acknowledged).length);
        })
        .catch(() => {});
    }
  }, [snapshot, healthWarning, activeWarningKey, notificationPermission, lang]);

  const handleEnableNotifications = useCallback(async () => {
    const result = await requestHealthNotificationPermission();
    setNotificationPermission(result);
    if (result === 'granted' && snapshotRef.current && healthWarning) {
      const sent = sendBrowserHealthNotification(
        healthWarning,
        snapshotRef.current.location,
        profileRef.current.language
      );
      if (sent && activeWarningKey) {
        setBrowserAlertSentKey(activeWarningKey);
      }
    }
  }, [healthWarning, activeWarningKey]);

  const handleSelectLocation = useCallback((loc: IndianLocation) => {
    geoAbortRef.current?.abort();
    setProfile((prev) => ({ ...prev, location: loc }));
    setGpsStatus(loc.isCurrentLocation ? 'locked' : 'manual');
    setGpsStatusNote(null);
  }, []);

  const handleSelectPersona = (persona: SamplePersona) => {
    geoAbortRef.current?.abort();
    const nextProfile: HouseholdProfile = {
      ...persona.profile,
      language: profile.language,
    };
    setProfile(nextProfile);
    setGpsStatus('manual');
    setGpsStatusNote(null);
    setView('dashboard');
  };

  const handleCompleteSetup = () => {
    setView('dashboard');
  };

  const workspaceTabs: Array<{
    id: WorkspaceTab;
    labelEn: string;
    labelHi: string;
    icon: typeof LayoutDashboard;
  }> = [
    { id: 'overview', labelEn: 'Overview & Globe', labelHi: 'मुख्य व ग्लोब', icon: LayoutDashboard },
    { id: 'forecast', labelEn: 'AI Forecast & History', labelHi: 'AI पूर्वानुमान व इतिहास', icon: TrendingUp },
    { id: 'routes', labelEn: 'Clean Routes & Fires', labelHi: 'स्वच्छ मार्ग व आग', icon: Compass },
    { id: 'safety', labelEn: 'Alerts & Family Safety', labelHi: 'अलर्ट व परिवार सुरक्षा', icon: ShieldCheck },
    { id: 'community', labelEn: 'Community Reports', labelHi: 'समुदाय रिपोर्ट', icon: Megaphone },
  ];

  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <AtmosphericDriftLayer
          usAqi={snapshot?.current.usAqi}
          windSpeedKmh={snapshot?.weather.windSpeedKmh}
        />
        <div
          className={`theme-shell relative min-h-screen overflow-x-clip bg-[#070B12] bg-dot-grid section-electric-glow text-[#E6EDF7] flex flex-col ${
            easyRead ? 'easy-read' : ''
          }`}
        >
          {mapsQuotaExceeded ? (
            <div
              role="alert"
              className="sticky top-0 z-50 border-b border-amber-400/35 bg-[#1B1308]/95 px-4 py-2.5 text-xs text-amber-200 sm:px-6"
            >
              <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                  <span>
                    {lang === 'hi'
                      ? 'Google Maps उपयोग सीमा पूरी हो गई है। मुख्य वायु गुणवत्ता और 3D ग्लोब सुविधाएं सामान्य रूप से काम कर रही हैं।'
                      : 'Google Maps demo quota exceeded. Core air quality data and the 3D globe continue working.'}{' '}
                    <a
                      href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold underline text-[#38BDF8] hover:text-white"
                    >
                      {lang === 'hi' ? 'विवरण देखें' : 'Learn about Maps quota & billing'}
                    </a>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMapsQuotaExceeded(false)}
                  aria-label="Dismiss Maps quota notice"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-amber-300 hover:bg-white/10"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}

          {/* Top Navigation Bar */}
          <header className="sticky top-0 z-40 border-b border-white/10 bg-[#070B12]/90 backdrop-blur-md">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:gap-6 sm:px-6 sm:py-3.5">
              {/* Zone 1: Brand Wordmark */}
              <a
                href="#top"
                onClick={(e) => {
                  e.preventDefault();
                  setView('dashboard');
                  setWorkspaceTab('overview');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="text-xl font-bold tracking-tight text-[#E6EDF7] font-display whitespace-nowrap shrink-0"
              >
                VayuSaathi
              </a>

              {/* Zone 2: Concise single-line section/workspace navigation (Desktop) */}
              {view === 'dashboard' ? (
                <nav
                  aria-label="Dashboard sections"
                  className="hidden lg:flex items-center gap-5 text-xs font-semibold text-[#9FB0C7]"
                >
                  <a
                    href="#overview"
                    onClick={() => setWorkspaceTab('overview')}
                    className="hover:text-[#38BDF8] transition-colors whitespace-nowrap shrink-0"
                  >
                    {t(lang, 'navOverview')}
                  </a>
                  <a
                    href="#all-cities"
                    onClick={() => setWorkspaceTab('overview')}
                    className="hover:text-[#38BDF8] transition-colors whitespace-nowrap shrink-0"
                  >
                    {t(lang, 'navAllCities')}
                  </a>
                  <a
                    href="#map-globe"
                    onClick={() => setWorkspaceTab('overview')}
                    className="hover:text-[#38BDF8] transition-colors whitespace-nowrap shrink-0"
                  >
                    {t(lang, 'navMapGlobe')}
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceTab('forecast');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`transition-colors whitespace-nowrap shrink-0 ${
                      workspaceTab === 'forecast' ? 'text-[#38BDF8]' : 'hover:text-[#38BDF8]'
                    }`}
                  >
                    {lang === 'hi' ? 'AI पूर्वानुमान' : 'AI Forecast'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceTab('routes');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`transition-colors whitespace-nowrap shrink-0 ${
                      workspaceTab === 'routes' ? 'text-[#38BDF8]' : 'hover:text-[#38BDF8]'
                    }`}
                  >
                    {lang === 'hi' ? 'स्वच्छ मार्ग व आग' : 'Clean Routes'}
                  </button>
                  <a
                    href="#assistant"
                    onClick={() => setWorkspaceTab('overview')}
                    className="hover:text-[#38BDF8] transition-colors whitespace-nowrap shrink-0"
                  >
                    {t(lang, 'navAssistant')}
                  </a>
                </nav>
              ) : (
                <nav aria-label="Setup navigation" className="hidden md:flex items-center gap-6 text-sm font-medium text-[#9FB0C7]">
                  <span className="whitespace-nowrap shrink-0">
                    {lang === 'hi'
                      ? 'वैश्विक और भारतीय वायु सुरक्षा सेटअप'
                      : 'Global & India Air-Safety Setup'}
                  </span>
                </nav>
              )}

              {/* Zone 3: Theme toggle, Alerts badge & Primary Setup CTA */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/12 bg-[#0C1322] text-[#E6EDF7] hover:border-[#38BDF8]"
                >
                  {theme === 'dark' ? (
                    <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" />
                  ) : (
                    <Moon className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
                  )}
                </button>

                {view === 'dashboard' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceTab('safety');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    aria-label={lang === 'hi' ? 'स्मार्ट अलर्ट देखें' : 'View smart alerts'}
                    className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/12 bg-[#0C1322] text-[#E6EDF7] hover:border-[#38BDF8]"
                  >
                    <Bell className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
                    {unreadAlertCount > 0 ? (
                      <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 font-mono-tabular text-[10px] font-bold text-white">
                        {unreadAlertCount > 9 ? '9+' : unreadAlertCount}
                      </span>
                    ) : null}
                  </button>
                ) : null}

                {view === 'dashboard' ? (
                  <button
                    type="button"
                    onClick={() => setView('setup')}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#38BDF8] px-3.5 py-2 text-xs font-bold text-[#0C1322] hover:bg-[#7DD3FC] transition-colors whitespace-nowrap shrink-0"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t(lang, 'editSetup')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleCompleteSetup}
                    className="inline-flex min-h-[40px] items-center rounded-xl bg-[#38BDF8] px-4 py-2 text-xs font-bold text-[#0C1322] hover:bg-[#7DD3FC] transition-colors whitespace-nowrap shrink-0"
                  >
                    {t(lang, 'viewDashboard')}
                  </button>
                )}
              </div>
            </div>
          </header>

          <main id="top" className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
            {view === 'setup' ? (
              <SetupWizard
                profile={profile}
                easyRead={easyRead}
                onToggleEasyRead={() => setEasyRead((p) => !p)}
                onChangeProfile={setProfile}
                onComplete={handleCompleteSetup}
                onSelectPersona={handleSelectPersona}
              />
            ) : (
              <div className="space-y-8">
                {/* INSTANT GPS AREA LOCK & HEALTH ISSUE WARNING BANNER */}
                <LiveGpsHealthBanner
                  location={profile.location}
                  snapshot={snapshot}
                  aqLoading={aqLoading}
                  gpsStatus={gpsStatus}
                  gpsStatusNote={gpsStatusNote}
                  healthWarning={healthWarning}
                  warningDismissed={
                    activeWarningKey !== null && warningDismissedKey === activeWarningKey
                  }
                  browserAlertSent={
                    activeWarningKey !== null &&
                    (browserAlertSentKey === activeWarningKey ||
                      (snapshot !== null &&
                        healthWarning !== null &&
                        hasSentHealthNotification(snapshot.location.id, healthWarning.severity)))
                  }
                  notificationPermission={notificationPermission}
                  onDetectGps={() => detectAndLockGps(false)}
                  onEnableNotifications={() => void handleEnableNotifications()}
                  onDismissWarning={() => setWarningDismissedKey(activeWarningKey)}
                  lang={lang}
                />

                {/* HERO CITY PHOTO SLIDESHOW & GLOBAL COMMAND PANEL */}
                <CityHeroCarousel
                  profile={profile}
                  snapshot={snapshot}
                  loading={aqLoading}
                  easyRead={easyRead}
                  onToggleEasyRead={() => setEasyRead((p) => !p)}
                  onSelectLocation={handleSelectLocation}
                  onSelectPersona={handleSelectPersona}
                  onChangeLanguage={(nextLang) =>
                    setProfile((prev) => ({ ...prev, language: nextLang }))
                  }
                  onRefresh={() => void loadTelemetryAndAdvisory(profile, true)}
                />

                {/* PLATFORM INTELLIGENCE WORKSPACE SWITCHER */}
                <div
                  role="tablist"
                  aria-label={lang === 'hi' ? 'प्लेटफ़ॉर्म कार्यक्षेत्र' : 'Intelligence workspaces'}
                  className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-[#0C1322]/90 p-2"
                >
                  {workspaceTabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = workspaceTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setWorkspaceTab(tab.id)}
                        className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                          active
                            ? 'bg-[#38BDF8] text-[#070B12] shadow-sm'
                            : 'text-[#9FB0C7] hover:bg-white/5 hover:text-[#E6EDF7]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{lang === 'hi' ? tab.labelHi : tab.labelEn}</span>
                        {tab.id === 'routes' && hotspots.length > 0 ? (
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-mono-tabular text-[10px] ${
                              active ? 'bg-[#070B12]/15 text-[#070B12]' : 'bg-rose-500/20 text-rose-300'
                            }`}
                          >
                            <Flame className="inline h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
                            {hotspots.length}
                          </span>
                        ) : null}
                        {tab.id === 'safety' && unreadAlertCount > 0 ? (
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-mono-tabular text-[10px] ${
                              active ? 'bg-[#070B12]/15 text-[#070B12]' : 'bg-amber-400/20 text-amber-300'
                            }`}
                          >
                            {unreadAlertCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {workspaceTab === 'overview' ? (
                  <div className="space-y-8">
                    {/* 01. LIVE AIR QUALITY OVERVIEW & PLAIN ALL-AGES VERDICT */}
                    <LiveOverviewCard
                      snapshot={snapshot}
                      loading={aqLoading}
                      error={aqError}
                      onRetry={() => void loadTelemetryAndAdvisory(profile, true)}
                      onRefresh={() => void loadTelemetryAndAdvisory(profile, true)}
                      lang={lang}
                    />

                    {/* NON-LINEAR INTERACTIVE DAILY BRIEFING DECK */}
                    {snapshot ? (
                      <BriefingSlideDeck
                        snapshot={snapshot}
                        advisoryResult={advisoryResult}
                        profile={profile}
                      />
                    ) : null}

                    {/* 02. SEARCH-FIRST WORLDWIDE & INDIA CITY DIRECTORY */}
                    <CityAqiDirectory
                      selectedLocation={profile.location}
                      onSelectLocation={handleSelectLocation}
                      lang={lang}
                    />

                    {/* 03. HYPERLOCAL POLLUTION HEATMAP & PLAYABLE 3D EARTH GLOBE */}
                    <LocationExplorer
                      selectedLocation={profile.location}
                      snapshot={snapshot}
                      hotspots={hotspots}
                      reports={reports}
                      onSelectLocation={handleSelectLocation}
                      lang={lang}
                    />

                    {/* 04–08. TOP 3 ACTIONS, DAILY PLANNER, SUSTAINABLE ALTERNATIVES, INDOOR & FAMILY */}
                    {snapshot ? (
                      <DashboardSections
                        advisoryResult={advisoryResult}
                        advisoryLoading={advisoryLoading}
                        profile={profile}
                      />
                    ) : null}

                    {/* 09. WHAT-IF EXPOSURE SIMULATOR */}
                    {snapshot ? <WhatIfCalculator snapshot={snapshot} profile={profile} /> : null}

                    {/* 10. VOICE-ENABLED BILINGUAL ASSISTANT */}
                    {snapshot ? <AskAssistant snapshot={snapshot} profile={profile} /> : null}
                  </div>
                ) : null}

                {workspaceTab === 'forecast' ? (
                  <Suspense fallback={<WorkspaceFallback lang={lang} />}>
                    <div className="space-y-8">
                      {snapshot ? (
                        <>
                          <LazyAiForecastPanel snapshot={snapshot} lang={lang} />
                          <LazyHistoricalAnalytics snapshot={snapshot} lang={lang} />
                        </>
                      ) : (
                        <WorkspaceFallback lang={lang} />
                      )}
                    </div>
                  </Suspense>
                ) : null}

                {workspaceTab === 'routes' ? (
                  <Suspense fallback={<WorkspaceFallback lang={lang} />}>
                    <div className="space-y-8">
                      <LazyCleanAirRouteFinder selectedLocation={profile.location} lang={lang} />
                      {snapshot ? (
                        <LazySourceIntelligencePanel
                          snapshot={snapshot}
                          hotspots={hotspots}
                          hotspotsLoading={hotspotsLoading}
                          firmsKeyConfigured={firmsKeyConfigured}
                          radiusKm={hotspotFilter.radiusKm}
                          days={hotspotFilter.days}
                          onChangeFilter={setHotspotFilter}
                          lang={lang}
                        />
                      ) : null}
                    </div>
                  </Suspense>
                ) : null}

                {workspaceTab === 'safety' ? (
                  <Suspense fallback={<WorkspaceFallback lang={lang} />}>
                    <div className="space-y-8">
                      {snapshot ? (
                        <>
                          <LazySmartAlertsLocationsPanel
                            snapshot={snapshot}
                            selectedLocation={profile.location}
                            onSelectLocation={(loc) => {
                              handleSelectLocation(loc);
                              setWorkspaceTab('overview');
                            }}
                            notificationPermission={notificationPermission}
                            onRequestPushPermission={() => void handleEnableNotifications()}
                            lang={lang}
                            onAlertUnreadCountChange={setUnreadAlertCount}
                          />
                          <LazyFamilySchoolSafetyPanel snapshot={snapshot} lang={lang} />
                        </>
                      ) : (
                        <WorkspaceFallback lang={lang} />
                      )}
                    </div>
                  </Suspense>
                ) : null}

                {workspaceTab === 'community' ? (
                  <Suspense fallback={<WorkspaceFallback lang={lang} />}>
                    <LazyCommunityReportingPanel
                      selectedLocation={profile.location}
                      reports={reports}
                      onReportsChange={setReports}
                      lang={lang}
                    />
                  </Suspense>
                ) : null}
              </div>
            )}
          </main>

          <footer className="relative z-10 border-t border-white/10 bg-[#0C1322]">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-[#9FB0C7] sm:px-6">
              <span>
                <strong className="font-display text-[#E6EDF7]">VayuSaathi</strong> ·{' '}
                {t(lang, 'generalGuidanceNote')}
              </span>
              <div className="flex flex-wrap items-center gap-4">
                <span>Open-Meteo (CAMS) · Sensor.Community · NASA EONET · OSRM · No indoor sensor</span>
                <button
                  type="button"
                  onClick={() => setHealthDrawerOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#070B12] px-2.5 py-1.5 text-[11px] font-semibold text-[#5DCAA5] hover:border-[#38BDF8]"
                >
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{lang === 'hi' ? 'सिस्टम व API स्वास्थ्य' : 'System & API Health'}</span>
                </button>
              </div>
            </div>
          </footer>

          <SystemHealthDrawer open={healthDrawerOpen} onClose={() => setHealthDrawerOpen(false)} />
        </div>
      </MotionConfig>
    </ErrorBoundary>
  );
}
