import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { t } from '../lib/i18n';
import type { Language } from '../types/vayu';

interface ExplanationFieldsProps {
  why: string;
  when: string;
  whoFor: string;
  effort: string;
  cost: string;
  expectedBenefit: string;
  limitations: string;
  formulaDetail?: string;
  lang: Language;
  variant?: 'light' | 'dark';
}

export function ExplanationFields({
  why,
  when,
  whoFor,
  effort,
  cost,
  expectedBenefit,
  limitations,
  formulaDetail,
  lang,
  variant = 'dark',
}: ExplanationFieldsProps) {
  const [open, setOpen] = useState(false);
  const isLight = variant === 'light';

  return (
    <div
      className={`mt-4 space-y-2.5 border-t pt-3 text-xs ${
        isLight ? 'border-[#182947]/15' : 'border-white/10'
      }`}
    >
      {/* Compact Highlight Summary Row */}
      <div className="grid grid-cols-2 gap-2">
        <div
          className={`rounded-xl border p-2.5 ${
            isLight
              ? 'border-[#182947]/15 bg-[#F4F0E6] text-[#182947]'
              : 'border-white/10 bg-[#0C1322]/75 text-[#E6EDF7]'
          }`}
        >
          <span
            className={`block text-[10px] font-semibold uppercase tracking-wider ${
              isLight ? 'text-[#182947]/75' : 'text-[#38BDF8]'
            }`}
          >
            {t(lang, 'whenLabel')}
          </span>
          <span className="mt-0.5 block font-medium leading-snug">{when}</span>
        </div>

        <div
          className={`rounded-xl border p-2.5 ${
            isLight
              ? 'border-[#182947]/15 bg-[#F4F0E6] text-[#182947]'
              : 'border-white/10 bg-[#0C1322]/75 text-[#E6EDF7]'
          }`}
        >
          <span
            className={`block text-[10px] font-semibold uppercase tracking-wider ${
              isLight ? 'text-[#1D9E75]' : 'text-[#5DCAA5]'
            }`}
          >
            {t(lang, 'benefitLabel')}
          </span>
          <span className="mt-0.5 block font-semibold leading-snug">{expectedBenefit}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-[11px] font-mono-tabular ${isLight ? 'text-[#182947]/75' : 'text-[#9FB0C7]'}`}>
          {effort} · {cost}
        </span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            isLight
              ? 'border-[#182947]/20 bg-[#F4F0E6] text-[#182947] hover:bg-[#EAE3D5]'
              : 'border-white/15 bg-white/[0.06] text-[#38BDF8] hover:bg-white/[0.12]'
          }`}
        >
          <span>{lang === 'hi' ? (open ? 'कम विवरण' : 'विवरण') : open ? 'Hide details' : 'Details'}</span>
          {open ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {open ? (
        <dl
          className={`space-y-2 rounded-xl border p-3 leading-relaxed ${
            isLight
              ? 'border-[#182947]/15 bg-[#F4F0E6] text-[#182947]'
              : 'border-white/10 bg-[#0C1322]/85 text-[#E6EDF7]/90'
          }`}
        >
          <div>
            <dt className={`inline font-semibold ${isLight ? 'text-[#182947]' : 'text-[#38BDF8]'}`}>
              {t(lang, 'whyLabel')}:{' '}
            </dt>
            <dd className="inline">{why}</dd>
          </div>
          <div>
            <dt className={`inline font-semibold ${isLight ? 'text-[#182947]/80' : 'text-[#9FB0C7]'}`}>
              {t(lang, 'whoLabel')}:{' '}
            </dt>
            <dd className="inline">{whoFor}</dd>
          </div>
          <div>
            <dt className={`inline font-semibold ${isLight ? 'text-[#182947]/80' : 'text-[#9FB0C7]'}`}>
              {t(lang, 'limitsLabel')}:{' '}
            </dt>
            <dd className={`inline ${isLight ? 'text-[#182947]/80' : 'text-[#9FB0C7]'}`}>{limitations}</dd>
          </div>
          {formulaDetail ? (
            <div className="border-t border-white/10 pt-2 font-mono-tabular text-[11px] text-[#9FB0C7]">
              {formulaDetail}
            </div>
          ) : null}
        </dl>
      ) : null}
    </div>
  );
}
