import { useState } from 'react';
import { Camera, Flag, Info, MapPin, Megaphone, ThumbsUp } from 'lucide-react';
import {
  moderateReportStatus,
  submitCommunityReport,
  upvoteReport,
} from '../lib/platformApi';
import type {
  CommunityReport,
  IndianLocation,
  Language,
  ReportCategory,
} from '../types/vayu';

interface CommunityReportingPanelProps {
  selectedLocation: IndianLocation;
  reports: CommunityReport[];
  onReportsChange: (next: CommunityReport[]) => void;
  lang: Language;
}

const CATEGORIES: Array<{ id: ReportCategory; en: string; hi: string }> = [
  { id: 'garbage_burning', en: 'Garbage Burning', hi: 'कचरा जलाना' },
  { id: 'industrial_smoke', en: 'Industrial Smoke', hi: 'औद्योगिक धुआं' },
  { id: 'construction_dust', en: 'Construction Dust', hi: 'निर्माण धूल' },
  { id: 'visible_pollution', en: 'Visible Haze / Pollution', hi: 'दृश्य प्रदूषण' },
  { id: 'unusual_smoke', en: 'Unusual Smoke Event', hi: 'असामान्य धुआं' },
];

async function compressImageToDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(null);
      img.onload = () => {
        const maxDim = 640;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = String(reader.result ?? '');
    };
    reader.readAsDataURL(file);
  });
}

export function CommunityReportingPanel({
  selectedLocation,
  reports,
  onReportsChange,
  lang,
}: CommunityReportingPanelProps) {
  const [category, setCategory] = useState<ReportCategory>('garbage_burning');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageToDataUrl(file);
    setPhotoDataUrl(compressed);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3 || description.trim().length < 6) {
      setFeedback('Please enter a short title and description (min 6 characters).');
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await submitCommunityReport({
        category,
        title: title.trim(),
        description: description.trim(),
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
        locationName: `${selectedLocation.name}, ${selectedLocation.state}`,
        photoDataUrl,
      });
      onReportsChange(res.reports);
      setTitle('');
      setDescription('');
      setPhotoDataUrl(null);
      setFeedback(
        res.deduplicated
          ? 'Matched an active nearby report within 1.5 km (2h window) and merged into its cluster.'
          : 'Community report logged (status: Unverified Citizen Observation).'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      id="community-reports"
      aria-labelledby="community-reports-heading"
      className="obsidian-surface rounded-3xl p-5 sm:p-7 space-y-5"
    >
      <div className="flex flex-col gap-2 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            {lang === 'hi' ? 'सामुदायिक प्रदूषण रिपोर्टिंग' : 'Community Pollution Reporting'}
          </p>
          <div className="flex items-center gap-2">
            <Megaphone className="h-5 w-5 text-amber-300" aria-hidden="true" />
            <h2 id="community-reports-heading" className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display">
              {lang === 'hi' ? 'स्थानीय धुआं या धूल रिपोर्ट करें' : 'Citizen Observation & Smoke Reports'}
            </h2>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-1.5 text-[11px] text-amber-200">
          <Info className="h-3.5 w-3.5 shrink-0" />
          {lang === 'hi' ? 'सत्यापित सेंसर डेटा से अलग' : 'Unverified citizen reports (separate from sensor data)'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Submission Form */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="lg:col-span-5 rounded-2xl border border-white/12 bg-[#0C1322] p-4 space-y-3 text-xs"
        >
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`min-h-[30px] rounded-lg border px-2.5 text-[11px] font-semibold ${
                  category === cat.id
                    ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B12]'
                    : 'border-white/12 bg-[#101A2C] text-[#E6EDF7]'
                }`}
              >
                {lang === 'hi' ? cat.hi : cat.en}
              </button>
            ))}
          </div>

          <input
            type="text"
            maxLength={100}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={lang === 'hi' ? 'संक्षिप्त शीर्षक (जैसे सेक्टर 14 में कचरा जलाना)...' : 'Short summary (e.g. Open waste burning near ring road)...'}
            className="w-full rounded-xl border border-white/15 bg-[#101A2C] px-3 py-2 text-xs text-[#E6EDF7] focus:border-[#38BDF8] focus:outline-none"
          />

          <textarea
            rows={3}
            maxLength={400}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={lang === 'hi' ? 'विवरण और समय लिखें...' : 'Describe visible smoke, odor, or dust duration...'}
            className="w-full rounded-xl border border-white/15 bg-[#101A2C] px-3 py-2 text-xs text-[#E6EDF7] focus:border-[#38BDF8] focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9FB0C7]">
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-[#38BDF8]" />
              Tag: {selectedLocation.name} ({selectedLocation.latitude.toFixed(2)}°, {selectedLocation.longitude.toFixed(2)}°)
            </span>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/15 bg-[#101A2C] px-2.5 py-1 text-[#E6EDF7] hover:border-[#38BDF8]">
              <Camera className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{photoDataUrl ? 'Photo Attached' : 'Attach Photo'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => void handlePhotoChange(e)}
                className="sr-only"
              />
            </label>
          </div>

          {photoDataUrl ? (
            <img
              src={photoDataUrl}
              alt="Compressed report attachment preview"
              className="h-24 w-auto rounded-lg border border-white/15 object-cover"
            />
          ) : null}

          {feedback ? <p className="text-[11px] text-[#5DCAA5]">{feedback}</p> : null}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[40px] w-full rounded-xl bg-[#38BDF8] px-4 text-xs font-bold text-[#070B12] hover:bg-[#7DD3FC] disabled:opacity-50"
          >
            {submitting ? 'Submitting...' : lang === 'hi' ? 'रिपोर्ट दर्ज करें' : 'Submit Community Report'}
          </button>
        </form>

        {/* Live Reports Stream with Duplicate Clustering & Moderation */}
        <div className="lg:col-span-7 space-y-2.5">
          {reports.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#0C1322] p-6 text-center text-xs text-[#9FB0C7]">
              {lang === 'hi'
                ? 'अभी कोई सामुदायिक रिपोर्ट दर्ज नहीं है। आस-पास धुआं या धूल दिखने पर पहली रिपोर्ट जोड़ें।'
                : 'No community reports logged yet. Submit an observation to help highlight hyperlocal smoke or dust events.'}
            </div>
          ) : (
            reports.map((rep) => (
              <div
                key={rep.id}
                className="rounded-2xl border border-white/12 bg-[#0C1322] p-4 text-xs space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-[#182947] px-2 py-0.5 text-[10px] font-bold uppercase text-[#38BDF8]">
                        {rep.category.replace('_', ' ')}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                          rep.status === 'flagged'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-400/15 text-amber-300'
                        }`}
                      >
                        {rep.status === 'reported' ? 'Unverified Citizen Report' : rep.status.replace('_', ' ')}
                      </span>
                      {rep.duplicateClusterCount > 1 ? (
                        <span className="rounded bg-[#5DCAA5]/20 px-2 py-0.5 text-[10px] font-bold text-[#5DCAA5]">
                          {rep.duplicateClusterCount} clustered nearby
                        </span>
                      ) : null}
                    </div>
                    <h3 className="mt-1.5 text-sm font-bold text-[#E6EDF7]">{rep.title}</h3>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void upvoteReport(rep.id).then((r) => onReportsChange(r.reports))}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#101A2C] px-2.5 py-1 text-[11px] font-semibold text-[#E6EDF7] hover:border-[#38BDF8]"
                    >
                      <ThumbsUp className="h-3 w-3 text-[#38BDF8]" />
                      <span>{rep.upvotes}</span>
                    </button>
                    {rep.status !== 'flagged' ? (
                      <button
                        type="button"
                        onClick={() =>
                          void moderateReportStatus(rep.id, 'flagged').then((r) => onReportsChange(r.reports))
                        }
                        aria-label="Flag spam or inaccurate report"
                        title="Flag report"
                        className="rounded-lg border border-white/12 bg-[#101A2C] p-1.5 text-[#9FB0C7] hover:text-rose-300"
                      >
                        <Flag className="h-3 w-3" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <p className="text-[#9FB0C7] leading-relaxed">{rep.description}</p>
                {rep.photoDataUrl ? (
                  <img
                    src={rep.photoDataUrl}
                    alt={rep.title}
                    className="h-28 w-auto rounded-lg border border-white/12 object-cover"
                  />
                ) : null}
                <p className="font-mono-tabular text-[10px] text-[#9FB0C7]">
                  {rep.locationName} ({rep.latitude}°, {rep.longitude}°) · {rep.createdAtIso.slice(0, 16).replace('T', ' ')}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
