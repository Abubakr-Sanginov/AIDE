import { useState } from "react";
import { ArrowCounterClockwise as RotateCcw, FloppyDisk as Save, Trash as Trash2 } from "@phosphor-icons/react";
import { useDesign } from "@/features/design/store";
import { useDesignText } from "@/features/design/strings";

export function HistoryTab() {
  const T = useDesignText();
  const versions = useDesign((s) => s.versions);
  const [label, setLabel] = useState("");

  return (
    <div className="aide-scroll h-full overflow-y-auto px-4 pb-8">
      <div className="mb-3 flex items-center gap-1.5 pt-1">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={T.versionNamePh}
          aria-label={T.versionNamePh}
          className="h-8 min-w-0 flex-1 rounded-lg border border-line-strong bg-canvas px-2.5 text-[13px] text-ink-100 outline-none placeholder:text-ink-500 focus:border-white/30"
        />
        <button
          onClick={() => {
            useDesign.getState().saveVersion(label);
            setLabel("");
          }}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-[12.5px] font-medium text-canvas transition-[filter] hover:brightness-110"
        >
          <Save size={13} />
          {T.saveVersion}
        </button>
      </div>
      {versions.length === 0 ? (
        <p className="pt-4 text-center text-[12.5px] leading-5 text-ink-500">{T.noVersions}</p>
      ) : (
        versions.map((v) => (
          <div key={v.id} className="group mb-1 flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-white/[0.04]">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] text-ink-100">{v.label}</div>
              <div className="text-[11px] text-ink-500">
                {new Date(v.at).toLocaleString()} · {v.frames.length} {T.screens.toLowerCase()}
              </div>
            </div>
            <button
              title={T.restoreVersion}
              aria-label={T.restoreVersion}
              onClick={() => useDesign.getState().restoreVersion(v.id)}
              className="flex h-7 shrink-0 items-center gap-1 rounded-lg bg-white/[0.07] px-2 text-[12px] text-ink-100 transition-colors hover:bg-white/[0.13]"
            >
              <RotateCcw size={12} />
              {T.restoreVersion}
            </button>
            <button
              title={T.deleteSelected}
              aria-label={T.deleteSelected}
              onClick={() => useDesign.getState().deleteVersion(v.id)}
              className="flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-400 opacity-0 transition-opacity hover:bg-white/[0.06] hover:text-red-300 group-hover:opacity-100"
            >
              <Trash2 size={13} />
            </button>
          </div>
        ))
      )}
    </div>
  );
}
