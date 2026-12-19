import type { Language } from "./types";

export type VoicePlaybackId = string;
export type VoiceListener = (activeId: VoicePlaybackId | null) => void;

const LOCALES: Record<Language, string> = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
};

let activePlaybackId: VoicePlaybackId | null = null;
let playbackSequence = 0;
const listeners = new Set<VoiceListener>();

function notifyListeners(): void {
  for (const listener of listeners) listener(activePlaybackId);
}

function installedVoice(locale: string): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  const exact = voices.find((voice) => voice.lang.toLowerCase() === locale.toLowerCase());
  if (exact) return exact;

  const fallbacks = locale === "mr-IN" ? ["hi-IN", "en-IN"] : ["en-IN"];
  for (const fallback of fallbacks) {
    const voice = voices.find((item) => item.lang.toLowerCase() === fallback.toLowerCase());
    if (voice) return voice;
  }
  return voices.find((voice) => voice.default) ?? voices[0] ?? null;
}

export function supportsSpeechSynthesis(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined";
}

export function isSpeaking(): boolean {
  return activePlaybackId !== null;
}

export function getActivePlaybackId(): VoicePlaybackId | null {
  return activePlaybackId;
}

export function subscribeToVoice(listener: VoiceListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function speak(
  text: string,
  language: Language,
  playbackId?: VoicePlaybackId,
): VoicePlaybackId | null {
  if (!supportsSpeechSynthesis() || !text.trim()) return null;
  try {
    window.speechSynthesis.cancel();
    const id = playbackId ?? `voice-${++playbackSequence}`;
    const requestedLocale = LOCALES[language];
    const voice = installedVoice(requestedLocale);
    const utterance = new SpeechSynthesisUtterance(text.trim());
    utterance.voice = voice;
    utterance.lang = voice?.lang ?? (language === "mr" ? "hi-IN" : requestedLocale);
    utterance.onend = () => {
      if (activePlaybackId === id) {
        activePlaybackId = null;
        notifyListeners();
      }
    };
    utterance.onerror = () => {
      if (activePlaybackId === id) {
        activePlaybackId = null;
        notifyListeners();
      }
    };

    activePlaybackId = id;
    notifyListeners();
    window.speechSynthesis.speak(utterance);
    return id;
  } catch {
    activePlaybackId = null;
    notifyListeners();
    return null;
  }
}

export function stop(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (activePlaybackId !== null) {
    activePlaybackId = null;
    notifyListeners();
  }
}
