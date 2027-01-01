import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square } from "lucide-react";
import { listenWhisper, refreshWhisper, type Listener } from "@/features/kins/voice";
import { requestSettingsPage } from "@/features/settings/settingsPage";
import { isRuLike } from "@/i18n/ruLike";
import { shortcutKey } from "@/lib/keys";
import { useUi } from "@/stores/ui";

/** A longer recording is stopped and transcribed by itself. */
const MAX_RECORDING_MS = 120_000;

/** Dictation into the chat input: records, then Whisper on Groq returns the text. Nothing is sent by itself. */
export function VoiceButton({ lang, onText, onProblem, onStream }: { lang: string; onText: (text: string) => void; onProblem: (message: string) => void; onStream?: (stream: MediaStream | null) => void }) {
  const ru = isRuLike(lang);
  const [phase, setPhase] = useState<"idle" | "listening" | "working">("idle");
  const listener = useRef<Listener | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const starting = useRef(false);
  const alive = useRef(true);
  const [seconds, setSeconds] = useState(0);
  const toggle = useRef<() => void>(() => {});

  // Ctrl+Shift+M starts and stops the recording.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.repeat || shortcutKey(e) !== "m") return;
      e.preventDefault();
      toggle.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (phase !== "listening") return;
    setSeconds(0);
    const tick = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    // Esc throws the recording away. Capture phase: nothing else should react to this Esc.
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      window.clearTimeout(timer.current);
      listener.current?.cancel();
      listener.current = null;
      setPhase("idle");
    };
    window.addEventListener("keydown", onEsc, true);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("keydown", onEsc, true);
    };
  }, [phase]);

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
    listener.current = listenWhisper("auto", onText, (reason) => onProblem(reason.replace(/^stt:/, "")), done, onStream);
    if (!listener.current) {
      onProblem(ru ? "Микрофон недоступен" : "The microphone is not available");
      return;
    }
    setPhase("listening");
    timer.current = window.setTimeout(finish, MAX_RECORDING_MS);
  };

  toggle.current = () => {
    if (phase === "listening") finish();
    else if (phase === "idle") void start();
  };

  const label =
    phase === "listening"
      ? ru ? "Остановить и распознать (Esc — отменить)" : "Stop and transcribe (Esc cancels)"
      : phase === "working"
        ? ru ? "Распознаю…" : "Transcribing…"
        : ru ? "Голосовой ввод (Groq Whisper), Ctrl+Shift+M" : "Voice input (Groq Whisper), Ctrl+Shift+M";

  return (
    <>
    {phase === "listening" && (
      <span role="timer" className="text-[12px] tabular-nums text-red-300">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
    )}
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
    </>
  );
}
