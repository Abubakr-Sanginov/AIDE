import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square } from "lucide-react";
import { listenWhisper, refreshWhisper, type Listener } from "@/features/kins/voice";
import { requestSettingsPage } from "@/features/settings/settingsPage";
import { isRuLike } from "@/i18n/ruLike";
import { useUi } from "@/stores/ui";

/** A longer recording is stopped and transcribed by itself. */
const MAX_RECORDING_MS = 120_000;

/** Dictation into the chat input: records, then Whisper on Groq returns the text. Nothing is sent by itself. */
export function VoiceButton({ lang, onText, onProblem }: { lang: string; onText: (text: string) => void; onProblem: (message: string) => void }) {
  const ru = isRuLike(lang);
  const [phase, setPhase] = useState<"idle" | "listening" | "working">("idle");
  const listener = useRef<Listener | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const starting = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
      listener.current?.cancel(); // the microphone is released when the chat is closed
    };
  }, []);

  const finish = () => {
    window.clearTimeout(timer.current);
    setPhase("working");
    listener.current?.finish();
  };

  const start = async () => {
    if (starting.current) return;
    starting.current = true;
    const hasKey = await refreshWhisper();
    starting.current = false;
    if (!alive.current) return;
    if (!hasKey) {
      onProblem(ru ? "Добавьте ключ Groq: Настройки → Голос" : "Add a Groq key: Settings → Voice");
      requestSettingsPage("voice");
      useUi.getState().setPanel("settings");
      return;
    }
    const done = () => {
      window.clearTimeout(timer.current);
      listener.current = null;
      if (alive.current) setPhase("idle");
    };
    listener.current = listenWhisper("auto", onText, (reason) => onProblem(reason.replace(/^stt:/, "")), done);
    if (!listener.current) {
      onProblem(ru ? "Микрофон недоступен" : "The microphone is not available");
      return;
    }
    setPhase("listening");
    timer.current = window.setTimeout(finish, MAX_RECORDING_MS);
  };

  const label =
    phase === "listening"
      ? ru ? "Остановить запись и распознать" : "Stop and transcribe"
      : phase === "working"
        ? ru ? "Распознаю…" : "Transcribing…"
        : ru ? "Голосовой ввод (Groq Whisper)" : "Voice input (Groq Whisper)";

  return (
    <button
      type="button"
      onClick={() => (phase === "listening" ? finish() : void start())}
      disabled={phase === "working"}
      title={label}
      aria-label={label}
      aria-pressed={phase === "listening"}
      className="aide-icon-button size-8 rounded-full aria-pressed:bg-red-500/20 aria-pressed:text-red-300"
    >
      {phase === "working" ? <Loader2 size={16} className="animate-spin" /> : phase === "listening" ? <Square size={12} fill="currentColor" /> : <Mic size={16} />}
    </button>
  );
}
