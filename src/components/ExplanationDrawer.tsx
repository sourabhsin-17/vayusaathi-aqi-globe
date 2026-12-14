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
      className={`mt-3 space-y-2 border-t pt-2.5 text-xs ${
        isLight ? 'border-[#182947]/15' : 'border-white/10'
      }`}
    >
      <div className="space-y-1 leading-snug">
        <p className={isLight ? 'text-[#182947]' : 'text-[#E6EDF7]'}>
          <span className={`font-semibold ${isLight ? 'text-[#182947]/75' : 'text-[#38BDF8]'}`}>
            {t(lang, 'whenLabel')}:{' '}
          </span>
          {when}
        </p>
        <p className={isLight ? 'text-[#182947]/90' : 'text-[#9FB0C7]'}>
          <span className={`font-semibold ${isLight ? 'text-[#1D9E75]' : 'text-[#5DCAA5]'}`}>
            {t(lang, 'benefitLabel')}:{' '}
          </span>
          {expectedBenefit}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-[11px] font-mono-tabular ${isLight ? 'text-[#182947]/70' : 'text-[#9FB0C7]'}`}>
          {effort} · {cost}
        </span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className={`inline-flex min-h-[28px] items-center gap-1 text-[11px] font-semibold transition-colors ${
            isLight
              ? 'text-[#182947] hover:underline'
              : 'text-[#38BDF8] hover:underline'
          }`}
        >
          <span>{lang === 'hi' ? (open ? 'कम' : 'विवरण') : open ? 'Hide' : 'Details'}</span>
          {open ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {open ? (
        <dl
          className={`space-y-1.5 border-t pt-2 text-[11px] leading-relaxed ${
            isLight
              ? 'border-[#182947]/15 text-[#182947]'
              : 'border-white/10 text-[#9FB0C7]'
          }`}
        >
          <div>
            <dt className={`inline font-semibold ${isLight ? 'text-[#182947]' : 'text-[#E6EDF7]'}`}>
              {t(lang, 'whyLabel')}:{' '}
            </dt>
            <dd className="inline">{why}</dd>
          </div>
          <div>
            <dt className={`inline font-semibold ${isLight ? 'text-[#182947]/80' : 'text-[#E6EDF7]'}`}>
              {t(lang, 'whoLabel')}:{' '}
            </dt>
            <dd className="inline">{whoFor}</dd>
          </div>
          <div>
            <dt className={`inline font-semibold ${isLight ? 'text-[#182947]/80' : 'text-[#E6EDF7]'}`}>
              {t(lang, 'limitsLabel')}:{' '}
            </dt>
            <dd className="inline">{limitations}</dd>
          </div>
          {formulaDetail ? (
            <div className="pt-1 font-mono-tabular text-[10px] opacity-85">
              {formulaDetail}
            </div>
          ) : null}
        </dl>
      ) : null}
    </div>
  );
}
