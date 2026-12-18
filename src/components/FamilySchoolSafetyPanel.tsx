import { useEffect, useMemo, useState } from 'react';
import { GraduationCap, HeartHandshake, Plus, ShieldCheck, Trash2, Users } from 'lucide-react';
import {
  fetchFamilyProfiles,
  removeFamilyProfile,
  saveFamilyProfile,
} from '../lib/platformApi';
import type {
  AirQualitySnapshot,
  CustomFamilyMember,
  FamilyMemberRole,
  Language,
} from '../types/vayu';

interface FamilySchoolSafetyPanelProps {
  snapshot: AirQualitySnapshot;
  lang: Language;
}

const ROLE_LABELS: Record<FamilyMemberRole, { en: string; hi: string; sensitivityMultiplier: number }> = {
  adult: { en: 'Healthy Adult', hi: 'स्वस्थ वयस्क', sensitivityMultiplier: 1.0 },
  child: { en: 'Child (under 14)', hi: 'बच्चा (14 से कम)', sensitivityMultiplier: 1.35 },
  senior: { en: 'Senior Citizen (60+)', hi: 'वरिष्ठ नागरिक (60+)', sensitivityMultiplier: 1.35 },
  outdoor_worker: { en: 'Outdoor Worker', hi: 'बाहरी कामगार', sensitivityMultiplier: 1.45 },
  sensitive: { en: 'Sensitive to Pollution', hi: 'संवेदनशील व्यक्ति', sensitivityMultiplier: 1.5 },
};

function evaluateMemberGuidance(role: FamilyMemberRole, usAqi: number, cleanestLabel: string, lang: Language) {
  const effectiveIndex = Math.round(usAqi * ROLE_LABELS[role].sensitivityMultiplier);
  if (effectiveIndex <= 85) {
    return {
      status: lang === 'hi' ? 'बाहर सुरक्षित' : 'Safe Outdoors',
      badge: 'border-[#5DCAA5]/40 bg-[#5DCAA5]/12 text-[#5DCAA5]',
      tip:
        lang === 'hi'
          ? `सामान्य बाहरी गतिविधि ठीक है; सर्वोत्तम समय ${cleanestLabel}।`
          : `Normal outdoor activity suitable; freshest window ${cleanestLabel}.`,
    };
  }
  if (effectiveIndex <= 170) {
    return {
      status: lang === 'hi' ? 'अवधि सीमित रखें' : 'Moderate Caution',
      badge: 'border-amber-400/40 bg-amber-400/12 text-amber-300',
      tip:
        role === 'outdoor_worker'
          ? 'Wear fitted N95 during road/dust shifts; take indoor breaks.'
          : `Keep strenuous exercise indoors or shift to ${cleanestLabel}.`,
    };
  }
  return {
    status: lang === 'hi' ? 'घर के अंदर रहें' : 'Stay Indoors / N95',
    badge: 'border-rose-400/45 bg-rose-500/15 text-rose-300',
    tip:
      lang === 'hi'
        ? 'बाहरी व्यायाम रोकें, खिड़कियां बंद रखें व बाहर निकलने पर N95 पहनें।'
        : 'Pause outdoor exercise, seal windows, run HEPA filtration, and wear fitted N95 if commuting.',
  };
}

export function FamilySchoolSafetyPanel({ snapshot, lang }: FamilySchoolSafetyPanelProps) {
  const [members, setMembers] = useState<CustomFamilyMember[]>([]);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<FamilyMemberRole>('child');
  const [newActivity, setNewActivity] = useState<CustomFamilyMember['activityPref']>('moderate');

  useEffect(() => {
    void fetchFamilyProfiles().then((res) => setMembers(res.members)).catch(() => {});
  }, []);

  const displayMembers = useMemo<CustomFamilyMember[]>(() => {
    if (members.length > 0) return members;
    return [
      { id: 'preset-adult', name: 'Adult Commuter', role: 'adult', activityPref: 'moderate', notes: '' },
      { id: 'preset-child', name: 'School Child', role: 'child', activityPref: 'vigorous', notes: '' },
      { id: 'preset-senior', name: 'Senior Parent', role: 'senior', activityPref: 'low', notes: '' },
      { id: 'preset-worker', name: 'Outdoor Worker', role: 'outdoor_worker', activityPref: 'vigorous', notes: '' },
    ];
  }, [members]);

  const handleAddMember = async () => {
    if (!newName.trim()) return;
    const res = await saveFamilyProfile({
      name: newName.trim(),
      role: newRole,
      activityPref: newActivity,
      notes: '',
    });
    setMembers(res.members);
    setNewName('');
  };

  const handleRemoveMember = async (id: string) => {
    if (id.startsWith('preset-')) return;
    const res = await removeFamilyProfile(id);
    setMembers(res.members);
  };

  // School Day Outdoor Safety Schedule Matrix built from hourly24
  const schoolSlots = useMemo(() => {
    const hrs = snapshot.hourly24;
    const pick = (targetHour: number, fallbackIdx: number, titleEn: string, titleHi: string) => {
      const match = hrs.find((h) => Number(h.timeIso.slice(11, 13)) === targetHour) ?? hrs[fallbackIdx] ?? hrs[0];
      const aqi = match?.usAqi ?? snapshot.current.usAqi;
      const guidance =
        aqi <= 100
          ? { verdict: lang === 'hi' ? 'आउटडोर सामान्य' : 'Outdoor OK', color: 'text-[#5DCAA5]' }
          : aqi <= 175
          ? { verdict: lang === 'hi' ? 'हल्की गतिविधि / इनडोर विकल्प' : 'Short Outdoor / Indoor Alt', color: 'text-amber-300' }
          : { verdict: lang === 'hi' ? 'इनडोर असेंबली व पीई' : 'Move Assembly & Sports Indoors', color: 'text-rose-300' };
      return { title: lang === 'hi' ? titleHi : titleEn, aqi, label: match?.hourLabel ?? '--', ...guidance };
    };
    return [
      pick(8, 2, 'Morning Arrival & Assembly (8 AM)', 'सुबह असेंबली (8 AM)'),
      pick(12, 6, 'Midday Recess / Lunch (12 PM)', 'दोपहर रिसेस (12 PM)'),
      pick(15, 9, 'Afternoon Sports & Dispersal (3 PM)', 'खेल व छुट्टी (3 PM)'),
    ];
  }, [snapshot, lang]);

  const cleanest = `${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}`;

  return (
    <section
      id="family-school-safety"
      aria-labelledby="family-school-heading"
      className="obsidian-surface rounded-3xl p-5 sm:p-7 space-y-5"
    >
      <div className="flex flex-col gap-2 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            {lang === 'hi' ? 'परिवार और स्कूल सुरक्षा केंद्र' : 'Family Exposure & School Safety Intelligence'}
          </p>
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
            <h2 id="family-school-heading" className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display">
              {lang === 'hi' ? 'परिवार सदस्य प्रोफ़ाइल व स्कूल दिशानिर्देश' : 'Personalized Family Profiles & School Schedule'}
            </h2>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0C1322] px-3 py-1.5 text-[11px] text-[#9FB0C7]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#5DCAA5]" />
          {lang === 'hi' ? 'गैर-चिकित्सीय सामान्य मार्गदर्शन' : 'Evidence-based, non-diagnostic'}
        </span>
      </div>

      {/* Add Family Member Profile */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/12 bg-[#0C1322] p-3.5">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder={lang === 'hi' ? 'सदस्य का नाम (जैसे Aarav, Dadi)...' : 'Add profile name (e.g. Aarav, Dadi)...'}
          className="min-w-[180px] flex-1 rounded-xl border border-white/15 bg-[#101A2C] px-3 py-2 text-xs text-[#E6EDF7] focus:border-[#38BDF8] focus:outline-none"
        />
        <select
          value={newRole}
          onChange={(e) => setNewRole(e.target.value as FamilyMemberRole)}
          className="rounded-xl border border-white/15 bg-[#101A2C] px-3 py-2 text-xs text-[#E6EDF7]"
        >
          {(Object.keys(ROLE_LABELS) as FamilyMemberRole[]).map((rk) => (
            <option key={rk} value={rk}>
              {lang === 'hi' ? ROLE_LABELS[rk].hi : ROLE_LABELS[rk].en}
            </option>
          ))}
        </select>
        <select
          value={newActivity}
          onChange={(e) => setNewActivity(e.target.value as CustomFamilyMember['activityPref'])}
          className="rounded-xl border border-white/15 bg-[#101A2C] px-3 py-2 text-xs text-[#E6EDF7]"
        >
          <option value="low">Low Activity</option>
          <option value="moderate">Moderate Activity</option>
          <option value="vigorous">Vigorous Outdoor</option>
        </select>
        <button
          type="button"
          onClick={() => void handleAddMember()}
          className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-[#38BDF8] px-3.5 text-xs font-bold text-[#070B12] hover:bg-[#7DD3FC]"
        >
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
      </div>

      {/* Personalized Cards Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {displayMembers.map((member) => {
          const advice = evaluateMemberGuidance(member.role, snapshot.current.usAqi, cleanest, lang);
          return (
            <div key={member.id} className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-2.5 flex flex-col justify-between">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#E6EDF7]">{member.name}</p>
                    <p className="text-[11px] text-[#9FB0C7]">
                      {lang === 'hi' ? ROLE_LABELS[member.role].hi : ROLE_LABELS[member.role].en}
                    </p>
                  </div>
                  {!member.id.startsWith('preset-') ? (
                    <button
                      type="button"
                      onClick={() => void handleRemoveMember(member.id)}
                      aria-label={`Remove ${member.name}`}
                      className="rounded p-1 text-[#9FB0C7] hover:bg-white/10 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
                <span className={`inline-block rounded-lg border px-2 py-0.5 text-[10px] font-bold ${advice.badge}`}>
                  {advice.status}
                </span>
              </div>
              <p className="text-xs text-[#E6EDF7]/90 leading-relaxed">{advice.tip}</p>
            </div>
          );
        })}
      </div>

      {/* School Safety Dashboard & Indoor Protection Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-3">
          <h3 className="text-sm font-semibold text-[#E6EDF7] inline-flex items-center gap-2">
            <GraduationCap className="h-4 w-4 text-amber-300" />
            {lang === 'hi' ? `स्कूल सुरक्षा डैशबोर्ड (${snapshot.location.name})` : `School Safety Schedule (${snapshot.location.name})`}
          </h3>
          <div className="space-y-2">
            {schoolSlots.map((slot) => (
              <div
                key={slot.title}
                className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#101A2C] px-3 py-2 text-xs"
              >
                <div>
                  <p className="font-semibold text-[#E6EDF7]">{slot.title}</p>
                  <p className={`text-[11px] font-semibold ${slot.color}`}>{slot.verdict}</p>
                </div>
                <span className="font-mono-tabular rounded-lg border border-white/10 bg-[#0C1322] px-2.5 py-1 text-xs font-bold text-[#E6EDF7]">
                  ~{slot.aqi} AQI
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-semibold text-[#E6EDF7] inline-flex items-center gap-2">
            <HeartHandshake className="h-4 w-4 text-[#5DCAA5]" />
            {lang === 'hi' ? 'इनडोर वायु सुरक्षा व स्वास्थ्य सूचना' : 'Indoor Air Improvement & Disclaimer'}
          </h3>
          <ul className="space-y-1.5 text-[#E6EDF7]/90">
            <li>• Cross-ventilate briefly only during cleanest window ({cleanest}); keep roadside gaps sealed during spikes.</li>
            <li>• Wet mop floors daily instead of dry sweeping to reduce resuspended coarse PM10 dust.</li>
            <li>• Use exhaust fans while cooking and avoid indoor incense/smoke when outdoor AQI exceeds 100.</li>
          </ul>
          <p className="pt-1 text-[11px] text-[#9FB0C7]">
            Note: Recommendations are evidence-informed general exposure guidelines, not medical diagnoses, and do not assume verified medical profiles.
          </p>
        </div>
      </div>
    </section>
  );
}
