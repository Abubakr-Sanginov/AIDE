// Thinking depth chosen in the composer. "auto" sends nothing and the model decides.

export const EFFORT_LEVELS = ["auto", "low", "medium", "high", "max"] as const;
export type EffortChoice = (typeof EFFORT_LEVELS)[number];

export const parseEffort = (value: string | null): EffortChoice =>
  (EFFORT_LEVELS as readonly string[]).includes(value ?? "") ? (value as EffortChoice) : "auto";
