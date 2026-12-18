import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MessageSquare, Mic, MicOff, Send, ShieldAlert, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { formatObservationTimestamp } from '../lib/airQualityService';
import { t } from '../lib/i18n';
import { askAssistantQuestion } from '../lib/recommendationService';
import type { AirQualitySnapshot, ChatMessage, HouseholdProfile } from '../types/vayu';

interface AskAssistantProps {
  snapshot: AirQualitySnapshot;
  profile: HouseholdProfile;
}

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

export function AskAssistant({ snapshot, profile }: AskAssistantProps) {
  const lang = profile.language;
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);

  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const recRef = useRef<SpeechRecLike | null>(null);

  const speechRecSupported =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition
    );
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      recRef.current?.stop();
      if (ttsSupported) window.speechSynthesis.cancel();
    };
  }, [ttsSupported]);

  useEffect(() => {
    requestSeqRef.current += 1;
    setMessages([]);
    setAskError(null);
    setSending(false);
  }, [snapshot.location.id]);

  const speakText = (text: string) => {
    if (!ttsSupported) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    utter.rate = 1.0;
    window.speechSynthesis.speak(utter);
  };

  const quickQuestions =
    lang === 'hi'
      ? [
          'क्या आज बाहर जाना सुरक्षित है?',
          'क्या मेरे बच्चे बाहर खेल सकते हैं?',
          'मेरे शहर में प्रदूषण बढ़ने का संभावित कारण क्या है?',
          'मुझे व्यायाम कब करना चाहिए?',
        ]
      : [
          'Is it safe to go outside today?',
          'Can my children play outdoors?',
          'What is causing the high pollution in my city?',
          'When should I exercise?',
        ];

  const submitQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || sending) return;

    const seq = ++requestSeqRef.current;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      createdAtIso: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setAskError(null);
    setSending(true);

    try {
      const reply = await askAssistantQuestion(trimmed, snapshot, profile);
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: reply.answer,
        replyMeta: reply,
        createdAtIso: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      if (autoSpeak) speakText(reply.answer);
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setAskError(
        err instanceof Error
          ? err.message
          : lang === 'hi'
          ? 'उत्तर प्राप्त करने में समस्या आई। कृपया पुनः प्रयास करें।'
          : 'Could not get an answer right now. Please try again.'
      );
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setSending(false);
      }
    }
  };

  const toggleVoiceInput = () => {
    if (!speechRecSupported) return;
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = ((window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as new () => SpeechRecLike;
    const rec = new Ctor();
    rec.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setInput(transcript);
        void submitQuestion(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(input);
  };

  return (
    <section id="assistant" aria-label={t(lang, 'assistantTitle')} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
            10. {lang === 'hi' ? 'AI वायुसाथी सहायक (वॉइस + टेक्स्ट)' : 'AI VayuSaathi Assistant'}
          </p>
          <h2 className="text-2xl font-semibold tracking-tight text-[#E6EDF7] font-display">
            {t(lang, 'assistantTitle')}
          </h2>
        </div>

        {ttsSupported ? (
          <button
            type="button"
            onClick={() => {
              const next = !autoSpeak;
              setAutoSpeak(next);
              if (!next) window.speechSynthesis.cancel();
            }}
            aria-pressed={autoSpeak}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${
              autoSpeak
                ? 'border-[#38BDF8] bg-[#182947] text-[#38BDF8]'
                : 'border-white/12 bg-[#0C1322] text-[#9FB0C7]'
            }`}
          >
            {autoSpeak ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span>{lang === 'hi' ? 'उत्तर सुनें (TTS)' : 'Read Replies Aloud'}</span>
          </button>
        ) : null}
      </div>

      <div className="obsidian-surface rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/12 bg-[#0C1322]/85 px-4 py-2 text-xs text-[#9FB0C7]">
          <div className="flex items-center gap-2 font-semibold text-[#E6EDF7]">
            <Sparkles className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
            <span className="text-[#38BDF8]">{snapshot.location.name}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono-tabular text-[11px] text-[#9FB0C7]">
            <span>US AQI {snapshot.current.usAqi}</span>
            <span>PM2.5 {snapshot.current.pm25} µg/m³</span>
            <span className="text-[#5DCAA5]">
              {lang === 'hi' ? 'स्वच्छ:' : 'Best:'} {snapshot.cleanestWindow.startLabel}–{snapshot.cleanestWindow.endLabel}
            </span>
          </div>
        </div>

        {/* Quick Prompt Chips */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {quickQuestions.map((q) => (
            <button
              key={q}
              type="button"
              disabled={sending}
              onClick={() => void submitQuestion(q)}
              className="min-h-[42px] rounded-2xl border border-white/12 bg-[#0C1322]/85 px-3.5 py-2 text-left text-xs font-semibold text-[#E6EDF7] transition-colors hover:border-[#38BDF8] hover:bg-[#182947] disabled:opacity-60"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Conversation Feed */}
        <div aria-live="polite" className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
          {messages.length === 0 ? (
            <div className="flex items-center gap-2.5 rounded-2xl border border-[#38BDF8]/25 bg-[#182947] px-4 py-3 text-xs text-[#E6EDF7]/90">
              <MessageSquare className="h-4 w-4 shrink-0 text-[#38BDF8]" aria-hidden="true" />
              <span>
                {lang === 'hi'
                  ? `${snapshot.location.name} की हवा, व्यायाम और सुरक्षा के बारे में बोलकर या लिखकर पूछें।`
                  : `Type or tap the mic to ask about ${snapshot.location.name} air quality, exercise windows, or family precautions.`}
              </span>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-2xl border p-4 ${
                  msg.role === 'user'
                    ? 'ml-auto max-w-2xl border-[#38BDF8]/35 bg-[#182947] text-[#E6EDF7]'
                    : 'mr-auto max-w-3xl border-white/12 bg-[#0C1322]/90 text-[#E6EDF7]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className={`text-xs font-semibold ${msg.role === 'user' ? 'text-[#38BDF8]' : 'text-[#5DCAA5]'}`}>
                    {msg.role === 'user' ? (lang === 'hi' ? 'आप' : 'You') : 'VayuSaathi'}
                  </p>
                  {msg.role === 'assistant' && ttsSupported ? (
                    <button
                      type="button"
                      onClick={() => speakText(msg.text)}
                      aria-label="Speak reply"
                      className="rounded p-1 text-[#9FB0C7] hover:bg-white/10 hover:text-[#38BDF8]"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
                <p className="mt-1 text-sm text-[#E6EDF7] leading-relaxed whitespace-pre-line">{msg.text}</p>

                {msg.replyMeta ? (
                  <div className="mt-2.5 border-t border-white/10 pt-2 text-[11px] text-[#9FB0C7]">
                    {msg.replyMeta.promptGuardTriggered ? (
                      <p className="mb-1 flex items-center gap-1.5 font-semibold text-amber-300">
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Prompt guard active</span>
                      </p>
                    ) : null}
                    <p className="font-mono-tabular">
                      Open-Meteo · {formatObservationTimestamp(msg.replyMeta.citedTimestamp)} · US AQI{' '}
                      {msg.replyMeta.citedUsAqi} ({msg.replyMeta.citedCpcbCategory}) ·{' '}
                      {msg.replyMeta.mode === 'ai' ? 'AI' : 'Rule-based'}
                    </p>
                  </div>
                ) : null}
              </div>
            ))
          )}

          {sending ? <p className="text-xs text-[#38BDF8]">{lang === 'hi' ? 'सोच रहा है...' : 'Thinking...'}</p> : null}
          {askError ? (
            <p role="alert" className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-2 text-xs text-rose-200">
              {askError}
            </p>
          ) : null}
        </div>

        {/* Question Form + Voice Mic */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="assistant-question-input" className="sr-only">
            {t(lang, 'assistantTitle')}
          </label>
          <input
            id="assistant-question-input"
            type="text"
            maxLength={400}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t(lang, 'assistantPlaceholder')}
            className="flex-1 min-h-[44px] rounded-xl border border-white/12 bg-[#0C1322] px-4 text-sm text-[#E6EDF7] placeholder:text-[#9FB0C7]/70 focus:border-[#38BDF8] focus:bg-[#142138] focus:outline-none"
          />
          {speechRecSupported ? (
            <button
              type="button"
              onClick={toggleVoiceInput}
              aria-label={listening ? 'Stop voice input' : 'Speak question'}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold ${
                listening
                  ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                  : 'border-white/15 bg-[#0C1322] text-[#E6EDF7] hover:border-[#38BDF8]'
              }`}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4 text-[#38BDF8]" />}
              <span>{listening ? 'Listening...' : 'Voice'}</span>
            </button>
          ) : null}
          <button
            type="submit"
            disabled={sending || input.trim().length < 2}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#38BDF8] px-5 py-2 text-sm font-bold text-[#0C1322] hover:bg-[#7DD3FC] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Send className="h-4 w-4 text-[#0C1322]" aria-hidden="true" />
            <span>{t(lang, 'sendQuestion')}</span>
          </button>
        </form>
      </div>
    </section>
  );
}
