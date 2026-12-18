import { useEffect, useState } from 'react';
import { Bell, BellRing, BookmarkPlus, Check, Home, Building2, GraduationCap, Trash2 } from 'lucide-react';
import { fetchBatchCitiesLiveAqi, type LiveCityAqiEntry } from '../lib/airQualityService';
import {
  acknowledgeAlertEvent,
  fetchAlertLog,
  fetchAlertPreferences,
  fetchSavedLocations,
  removeSavedLocation,
  saveFavoriteLocation,
  updateAlertPreferences,
} from '../lib/platformApi';
import type {
  AirQualitySnapshot,
  AlertHistoryItem,
  AlertRuleConfig,
  IndianLocation,
  Language,
  SavedLocation,
  SavedPlaceLabel,
} from '../types/vayu';

interface SmartAlertsLocationsPanelProps {
  snapshot: AirQualitySnapshot;
  selectedLocation: IndianLocation;
  onSelectLocation: (loc: IndianLocation) => void;
  notificationPermission: NotificationPermission | 'unsupported';
  onRequestPushPermission: () => void;
  lang: Language;
  onAlertUnreadCountChange?: (count: number) => void;
}

const DEFAULT_CONFIG: AlertRuleConfig = {
  aqiThreshold: 150,
  pm25Threshold: 60,
  spikeDeltaPct: 25,
  morningForecastEnabled: true,
  eveningSummaryEnabled: true,
  severeWarningsEnabled: true,
  browserPushEnabled: true,
  quietHoursEnabled: false,
};

export function SmartAlertsLocationsPanel({
  snapshot,
  selectedLocation,
  onSelectLocation,
  notificationPermission,
  onRequestPushPermission,
  lang,
  onAlertUnreadCountChange,
}: SmartAlertsLocationsPanelProps) {
  const [savedPlaces, setSavedPlaces] = useState<SavedLocation[]>([]);
  const [placeLabel, setPlaceLabel] = useState<SavedPlaceLabel>('home');
  const [placeCustomName, setPlaceCustomName] = useState('');
  const [liveByPlace, setLiveByPlace] = useState<Record<string, LiveCityAqiEntry>>({});

  const [config, setConfig] = useState<AlertRuleConfig>(DEFAULT_CONFIG);
  const [alertLog, setAlertLog] = useState<AlertHistoryItem[]>([]);
  const [savingConfig, setSavingConfig] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    void fetchSavedLocations().then((res) => setSavedPlaces(res.locations)).catch(() => {});
    void fetchAlertPreferences().then((res) => setConfig(res.config)).catch(() => {});
    void fetchAlertLog()
      .then((res) => {
        setAlertLog(res.items);
        onAlertUnreadCountChange?.(res.items.filter((i) => !i.acknowledged).length);
      })
      .catch(() => {});
  }, [onAlertUnreadCountChange]);

  useEffect(() => {
    if (savedPlaces.length === 0) return;
    const locs = savedPlaces.map((p) => p.location);
    void fetchBatchCitiesLiveAqi(locs)
      .then((res) => setLiveByPlace(res))
      .catch(() => {});
  }, [savedPlaces]);

  const handleSaveCurrentPlace = async () => {
    const customName =
      placeCustomName.trim() ||
      `${placeLabel.charAt(0).toUpperCase() + placeLabel.slice(1)} · ${selectedLocation.name}`;
    try {
      const res = await saveFavoriteLocation({
        label: placeLabel,
        customName,
        location: selectedLocation,
        aqiThreshold: config.aqiThreshold,
        pm25Threshold: config.pm25Threshold,
      });
      setSavedPlaces(res.locations);
      setPlaceCustomName('');
      setStatusMessage(`Saved "${customName}" for AQI monitoring.`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to save location.');
    }
  };

  const handleRemovePlace = async (id: string) => {
    const res = await removeSavedLocation(id);
    setSavedPlaces(res.locations);
  };

  const handleSaveConfig = async (next: AlertRuleConfig) => {
    setConfig(next);
    setSavingConfig(true);
    try {
      await updateAlertPreferences(next);
      setStatusMessage(lang === 'hi' ? 'अलर्ट प्राथमिकताएं सहेजी गईं।' : 'Alert preferences saved.');
    } catch {
      setStatusMessage('Unable to persist alert settings.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleAck = async (id: string) => {
    const res = await acknowledgeAlertEvent(id);
    setAlertLog(res.items);
    onAlertUnreadCountChange?.(res.items.filter((i) => !i.acknowledged).length);
  };

  const PlaceIcon = ({ label }: { label: SavedPlaceLabel }) => {
    if (label === 'home') return <Home className="h-3.5 w-3.5 text-[#38BDF8]" />;
    if (label === 'office') return <Building2 className="h-3.5 w-3.5 text-[#5DCAA5]" />;
    if (label === 'school') return <GraduationCap className="h-3.5 w-3.5 text-amber-300" />;
    return <BookmarkPlus className="h-3.5 w-3.5 text-[#38BDF8]" />;
  };

  return (
    <section
      id="smart-alerts"
      aria-labelledby="smart-alerts-heading"
      className="obsidian-surface rounded-3xl p-5 sm:p-7 space-y-5"
    >
      <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            {lang === 'hi' ? 'स्मार्ट अलर्ट और सहेजे गए स्थान' : 'Smart AQI Alerts & Saved Places'}
          </p>
          <div className="flex items-center gap-2">
            <BellRing className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
            <h2 id="smart-alerts-heading" className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display">
              {lang === 'hi' ? 'होम, ऑफिस व स्कूल निगरानी और अलर्ट' : 'Saved Locations & Threshold Alerts'}
            </h2>
          </div>
        </div>

        <button
          type="button"
          onClick={onRequestPushPermission}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#070B12] hover:bg-[#7DD3FC]"
        >
          <Bell className="h-3.5 w-3.5" />
          <span>
            {notificationPermission === 'granted'
              ? lang === 'hi'
                ? 'पुश अलर्ट सक्रिय'
                : 'Push Alerts Enabled'
              : lang === 'hi'
              ? 'ब्राउज़र अलर्ट चालू करें'
              : 'Enable Push Alerts'}
          </span>
        </button>
      </div>

      {statusMessage ? (
        <p role="status" className="rounded-xl border border-[#38BDF8]/30 bg-[#0C1322] px-3.5 py-2 text-xs text-[#38BDF8]">
          {statusMessage}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Saved Places Manager */}
        <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-3.5">
          <h3 className="text-sm font-semibold text-[#E6EDF7]">
            {lang === 'hi' ? `वर्तमान स्थान सहेजें (${selectedLocation.name})` : `Save Current City (${selectedLocation.name})`}
          </h3>
          <div className="flex flex-wrap gap-2">
            {(['home', 'office', 'school', 'custom'] as SavedPlaceLabel[]).map((lbl) => (
              <button
                key={lbl}
                type="button"
                onClick={() => setPlaceLabel(lbl)}
                className={`min-h-[32px] rounded-lg border px-2.5 text-xs font-semibold capitalize ${
                  placeLabel === lbl
                    ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B12]'
                    : 'border-white/12 bg-[#101A2C] text-[#E6EDF7]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={placeCustomName}
              onChange={(e) => setPlaceCustomName(e.target.value)}
              placeholder={`${placeLabel.toUpperCase()} · ${selectedLocation.name}`}
              className="flex-1 rounded-xl border border-white/15 bg-[#101A2C] px-3 py-2 text-xs text-[#E6EDF7] focus:border-[#38BDF8] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleSaveCurrentPlace()}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-[#5DCAA5] px-3.5 text-xs font-bold text-[#070B12] hover:opacity-90"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              <span>{lang === 'hi' ? 'सहेजें' : 'Save'}</span>
            </button>
          </div>

          <div className="space-y-2 pt-1">
            {savedPlaces.length === 0 ? (
              <p className="text-xs text-[#9FB0C7]">
                {lang === 'hi'
                  ? 'अभी कोई स्थान सहेजा नहीं गया। होम, ऑफिस या स्कूल जोड़ें।'
                  : 'No saved places yet. Tag Home, Office, or School to watch them automatically.'}
              </p>
            ) : (
              savedPlaces.map((place) => {
                const live = liveByPlace[place.location.id];
                const overLimit = live && live.usAqi >= config.aqiThreshold;
                return (
                  <div
                    key={place.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs ${
                      overLimit ? 'border-rose-400/40 bg-rose-500/10' : 'border-white/10 bg-[#101A2C]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectLocation(place.location)}
                      className="flex items-center gap-2 text-left min-w-0 flex-1"
                    >
                      <PlaceIcon label={place.label} />
                      <div className="min-w-0">
                        <p className="font-semibold text-[#E6EDF7] truncate">{place.customName}</p>
                        <p className="text-[11px] text-[#9FB0C7] truncate">
                          {place.location.name} · {live ? `US AQI ${live.usAqi} (PM2.5 ${live.pm25})` : 'Loading...'}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemovePlace(place.id)}
                      aria-label={`Remove ${place.customName}`}
                      className="rounded-lg p-1.5 text-[#9FB0C7] hover:bg-white/10 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Alert Preferences */}
        <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#E6EDF7]">
              {lang === 'hi' ? 'अलर्ट सीमा व नियम' : 'Alert Rules & Thresholds'}
            </h3>
            {savingConfig ? <span className="text-[10px] text-[#38BDF8]">Saving...</span> : null}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <label className="rounded-xl border border-white/10 bg-[#101A2C] p-2.5 space-y-1">
              <span className="text-[11px] text-[#9FB0C7] block">AQI Trigger ({config.aqiThreshold})</span>
              <input
                type="range"
                min={50}
                max={350}
                step={10}
                value={config.aqiThreshold}
                onChange={(e) => void handleSaveConfig({ ...config, aqiThreshold: Number(e.target.value) })}
                className="w-full"
              />
            </label>
            <label className="rounded-xl border border-white/10 bg-[#101A2C] p-2.5 space-y-1">
              <span className="text-[11px] text-[#9FB0C7] block">PM2.5 ({config.pm25Threshold} µg/m³)</span>
              <input
                type="range"
                min={15}
                max={200}
                step={5}
                value={config.pm25Threshold}
                onChange={(e) => void handleSaveConfig({ ...config, pm25Threshold: Number(e.target.value) })}
                className="w-full"
              />
            </label>
            <label className="rounded-xl border border-white/10 bg-[#101A2C] p-2.5 space-y-1">
              <span className="text-[11px] text-[#9FB0C7] block">Spike Alert (+{config.spikeDeltaPct}%)</span>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={config.spikeDeltaPct}
                onChange={(e) => void handleSaveConfig({ ...config, spikeDeltaPct: Number(e.target.value) })}
                className="w-full"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            {[
              { key: 'severeWarningsEnabled' as const, labelEn: 'Severe pollution warnings', labelHi: 'गंभीर प्रदूषण चेतावनी' },
              { key: 'morningForecastEnabled' as const, labelEn: 'Morning pollution forecast', labelHi: 'सुबह का पूर्वानुमान अलर्ट' },
              { key: 'eveningSummaryEnabled' as const, labelEn: 'Evening pollution summary', labelHi: 'शाम का प्रदूषण सारांश' },
              { key: 'quietHoursEnabled' as const, labelEn: 'Quiet hours (10 PM–6 AM)', labelHi: 'शांत घंटे (रात 10–सुबह 6)' },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#101A2C] px-3 py-2 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={config[item.key]}
                  onChange={(e) => void handleSaveConfig({ ...config, [item.key]: e.target.checked })}
                  className="accent-[#38BDF8]"
                />
                <span className="text-[#E6EDF7]">{lang === 'hi' ? item.labelHi : item.labelEn}</span>
              </label>
            ))}
          </div>

          <div className="rounded-xl border border-white/10 bg-[#101A2C] p-2.5 text-[11px] text-[#9FB0C7]">
            Active threshold status for <strong className="text-[#E6EDF7]">{snapshot.location.name}</strong>:{' '}
            {snapshot.current.usAqi >= config.aqiThreshold || snapshot.current.pm25 >= config.pm25Threshold ? (
              <span className="text-rose-300 font-semibold">
                Above alert trigger (AQI {snapshot.current.usAqi} / PM2.5 {snapshot.current.pm25})
              </span>
            ) : (
              <span className="text-[#5DCAA5] font-semibold">
                Within safe limit (AQI {snapshot.current.usAqi} &lt; {config.aqiThreshold})
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Deduplicated Notification Log */}
      {alertLog.length > 0 ? (
        <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9FB0C7]">
            {lang === 'hi' ? 'हाल के अलर्ट (डुप्लिकेट-रहित)' : 'Recent Notification Log (Deduplicated)'}
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {alertLog.slice(0, 6).map((item) => (
              <div
                key={item.id}
                className={`flex items-start justify-between gap-2 rounded-xl border p-3 text-xs ${
                  item.acknowledged
                    ? 'border-white/10 bg-[#101A2C]/60 opacity-75'
                    : item.severity === 'critical'
                    ? 'border-rose-400/45 bg-rose-500/10'
                    : 'border-amber-400/40 bg-amber-400/10'
                }`}
              >
                <div className="space-y-0.5">
                  <p className="font-semibold text-[#E6EDF7]">{item.title}</p>
                  <p className="text-[11px] text-[#9FB0C7]">{item.body}</p>
                  <p className="font-mono-tabular text-[10px] text-[#9FB0C7]">
                    {item.locationName} · {item.triggeredAtIso.slice(0, 16).replace('T', ' ')}
                  </p>
                </div>
                {!item.acknowledged ? (
                  <button
                    type="button"
                    onClick={() => void handleAck(item.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-[#0C1322] px-2 py-1 text-[10px] font-semibold text-[#5DCAA5] hover:border-[#5DCAA5]"
                  >
                    <Check className="h-3 w-3" /> Read
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
