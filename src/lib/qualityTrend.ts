// История оценок качества проекта: тренд, график и предупреждение о падении. Хранение — в сторе, здесь чистая логика.

export interface QualitySample {
  /** Время проверки, мс. */
  t: number;
  score: number;
  issues: number;
}

export const MAX_SAMPLES = 30;

/** Добавить проверку в историю. Повтор с тем же результатом лишь обновляет время — график не засоряется. */
export function addSample(history: QualitySample[], sample: QualitySample, max = MAX_SAMPLES): QualitySample[] {
  const last = history[history.length - 1];
  if (last && last.score === sample.score && last.issues === sample.issues) return [...history.slice(0, -1), sample];
  return [...history, sample].slice(-max);
}

/** Изменение оценки к предыдущей проверке; null, если сравнивать не с чем. */
export function deltaOf(history: QualitySample[]): number | null {
  if (history.length < 2) return null;
  return history[history.length - 1].score - history[history.length - 2].score;
}

/** Оценка заметно упала с прошлой проверки. */
export function dropped(history: QualitySample[], minDrop = 5): boolean {
  const d = deltaOf(history);
  return d !== null && d <= -minDrop;
}

/**
 * Ломаная для SVG на width×height (0 — внизу). Масштаб по самим данным с запасом, но не уже 10 баллов:
 * иначе изменение на 8 баллов из 100 выглядит почти прямой линией. Одно значение или ровный ряд — линия посередине.
 */
export function sparkline(values: number[], width: number, height: number): string {
  if (values.length === 0) return "";
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(10, hi - lo);
  const mid = (lo + hi) / 2;
  const bottom = mid - span / 2;
  const x = (i: number) => (values.length === 1 ? 0 : (i / (values.length - 1)) * width);
  const y = (v: number) => height - ((v - bottom) / span) * height;
  if (values.length === 1) return `M0 ${y(values[0]).toFixed(1)} L${width} ${y(values[0]).toFixed(1)}`;
  return "M" + values.map((v, i) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" L");
}

/** Прочитать историю из хранилища: всё лишнее и некорректное отбрасывается. */
export function parseHistory(raw: unknown): QualitySample[] {
  if (!Array.isArray(raw)) return [];
  const out: QualitySample[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const { t, score, issues } = r as Record<string, unknown>;
    if (typeof t === "number" && typeof score === "number" && typeof issues === "number" && score >= 0 && score <= 100 && Number.isFinite(t)) {
      out.push({ t, score, issues });
    }
  }
  return out.slice(-MAX_SAMPLES);
}
