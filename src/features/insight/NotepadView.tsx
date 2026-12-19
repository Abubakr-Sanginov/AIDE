import { useEffect } from "react";
import { useNotes } from "@/features/insight/notesStore";
import type { InsightText } from "@/features/insight/strings";

/** Блокнот проекта: текст сохраняется сам в `.aide/notes.md`; при уходе с вкладки дописывается сразу. */
export function NotepadView({ root, text }: { root: string; text: InsightText }) {
  const body = useNotes((s) => s.text);
  const loaded = useNotes((s) => s.loaded);
  const save = useNotes((s) => s.save);
  const error = useNotes((s) => s.error);

  useEffect(() => {
    void useNotes.getState().load();
    return () => void useNotes.getState().flush();
  }, [root]);

  return (
    <div className="flex h-full min-h-[240px] flex-col px-3 pt-3 pb-3">
      <p className="mb-2 text-[10.5px] leading-[1.5] text-ink-600">{text.notepadHint}</p>
      <textarea
        value={body}
        disabled={!loaded}
        onChange={(e) => useNotes.getState().setText(e.target.value)}
        onBlur={() => void useNotes.getState().flush()}
        placeholder={text.notepadPlaceholder}
        aria-label={text.tabNotepad}
        spellCheck={false}
        className="min-h-0 flex-1 resize-none rounded-lg border border-white/[0.09] bg-black/20 p-2 font-mono text-[11.5px] leading-[1.55] text-ink-100 outline-none placeholder:text-ink-600 focus:border-brand-400/50"
      />
      <div className="mt-1.5 h-4 text-[10.5px]" aria-live="polite">
        {save === "saving" && <span className="text-ink-500">{text.notepadSaving}</span>}
        {save === "saved" && <span className="text-emerald-300/80">{text.notepadSaved}</span>}
        {save === "error" && (
          <span className="text-red-300" title={error ?? ""}>
            {text.notepadError}
          </span>
        )}
      </div>
    </div>
  );
}
