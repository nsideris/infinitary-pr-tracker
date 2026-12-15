/**
 * Settings for PR Tracker, kept in the panel's store (`storage.kv`).
 *
 * A missing or older value migrates to the current shape. Unknown fields are dropped.
 * `projects` and `repos` are null when the panel covers everything it can
 * see. An empty array means the captain selected none of that kind.
 */

export const SETTINGS_KEY = "settings";

export const SIGNALS = ["failing-ci", "changes-requested", "review-waiting"] as const;
export type Signal = (typeof SIGNALS)[number];

export const SIGNAL_LABEL: Record<Signal, string> = {
  "failing-ci": "Failing checks",
  "changes-requested": "Changes requested",
  "review-waiting": "Review waiting",
};

export const REVIEW_WAIT_HOURS_MIN = 1;
export const REVIEW_WAIT_HOURS_MAX = 24 * 30;

export type TrackerSettings = {
  version: 1;
  /** Which signals count toward "needs you". */
  signals: Record<Signal, boolean>;
  /** How long a requested review waits before it needs you. */
  reviewWaitHours: number;
  /** Project ids to keep. Null covers every project. */
  projects: string[] | null;
  /** Repository names to keep (`owner/name` or a short name). Null covers every repository. */
  repos: string[] | null;
  /** Highest priority first. */
  rank: Signal[];
  includeDrafts: boolean;
};

export type ScopeChoice =
  | { kind: "project"; id: string; label: string }
  | { kind: "repo"; id: string; label: string };

export function defaultSettings(): TrackerSettings {
  return {
    version: 1,
    signals: { "failing-ci": true, "changes-requested": true, "review-waiting": true },
    reviewWaitHours: 24,
    projects: null,
    repos: null,
    rank: [...SIGNALS],
    includeDrafts: false,
  };
}

export function reviewWaitMs(settings: TrackerSettings): number {
  return settings.reviewWaitHours * 60 * 60 * 1000;
}

/** First in `rank` weighs the most. A signal left out of the rank weighs nothing. */
export function signalWeight(rank: readonly Signal[], signal: Signal): number {
  const index = rank.indexOf(signal);
  if (index < 0) return 0;
  return (rank.length - index) * 100;
}

export function coversAll(settings: TrackerSettings): boolean {
  return settings.projects === null && settings.repos === null;
}

export function projectCovered(projectId: string, projects: string[] | null): boolean {
  return projects === null || projects.includes(projectId);
}

export function sameRepo(selected: string, name: string): boolean {
  const left = selected.trim().toLowerCase();
  const right = name.trim().toLowerCase();
  if (!left || !right) return false;
  return left === right || left.endsWith(`/${right}`) || right.endsWith(`/${left}`);
}

export function repoCovered(name: string | null, repos: string[] | null): boolean {
  if (repos === null) return true;
  if (!name) return false;
  return repos.some((selected) => sameRepo(selected, name));
}

export function parseSettings(value: unknown): TrackerSettings {
  const base = defaultSettings();
  const record = asRecord(value);
  if (!record) return base;
  return {
    version: 1,
    signals: parseSignals(record.signals, base.signals),
    reviewWaitHours: parseHours(record.reviewWaitHours, base.reviewWaitHours),
    projects: parseIdList(record.projects),
    repos: parseIdList(record.repos),
    rank: parseRank(record.rank, base.rank),
    includeDrafts: typeof record.includeDrafts === "boolean" ? record.includeDrafts : base.includeDrafts,
  };
}

export function settingsChanged(stored: unknown, parsed: TrackerSettings): boolean {
  return JSON.stringify(parseSettings(stored)) !== JSON.stringify(parsed) || !sameShape(stored, parsed);
}

function sameShape(stored: unknown, parsed: TrackerSettings): boolean {
  const record = asRecord(stored);
  if (!record || record.version !== 1) return false;
  const keys = Object.keys(record).sort();
  const expected = Object.keys(parsed).sort();
  return keys.length === expected.length && keys.every((key, index) => key === expected[index]);
}

export function toStore(settings: TrackerSettings): TrackerSettings {
  return parseSettings(settings);
}

export function moveSignal(settings: TrackerSettings, signal: Signal, direction: -1 | 1): TrackerSettings {
  const index = settings.rank.indexOf(signal);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= settings.rank.length) return settings;
  const rank = [...settings.rank];
  const swap = rank[next];
  if (!swap) return settings;
  rank[next] = signal;
  rank[index] = swap;
  return { ...settings, rank };
}

export function setSignal(settings: TrackerSettings, signal: Signal, on: boolean): TrackerSettings {
  return { ...settings, signals: { ...settings.signals, [signal]: on } };
}

export function setReviewWaitHours(settings: TrackerSettings, hours: number): TrackerSettings {
  return { ...settings, reviewWaitHours: clampHours(hours) };
}

export function setIncludeDrafts(settings: TrackerSettings, includeDrafts: boolean): TrackerSettings {
  return { ...settings, includeDrafts };
}

/**
 * Turning a choice off while coverage is "all" materializes every other
 * visible choice as selected. Turning the last gap back on collapses to all.
 */
export function setCoverAll(
  settings: TrackerSettings,
  all: boolean,
  visible: readonly ScopeChoice[],
): TrackerSettings {
  if (all) return { ...settings, projects: null, repos: null };
  return {
    ...settings,
    projects: idsOf(visible, "project"),
    repos: idsOf(visible, "repo"),
  };
}

export function toggleScope(
  settings: TrackerSettings,
  choice: ScopeChoice,
  on: boolean,
  visible: readonly ScopeChoice[],
): TrackerSettings {
  const projects = settings.projects ?? idsOf(visible, "project");
  const repos = settings.repos ?? idsOf(visible, "repo");
  const nextProjects = choice.kind === "project" ? toggleId(projects, choice.id, on) : projects;
  const nextRepos = choice.kind === "repo" ? toggleId(repos, choice.id, on) : repos;
  if (coversVisible(nextProjects, nextRepos, visible)) {
    return { ...settings, projects: null, repos: null };
  }
  return { ...settings, projects: nextProjects, repos: nextRepos };
}

export function scopeOn(settings: TrackerSettings, choice: ScopeChoice): boolean {
  if (choice.kind === "project") return projectCovered(choice.id, settings.projects);
  return repoCovered(choice.id, settings.repos);
}

function coversVisible(projects: readonly string[], repos: readonly string[], visible: readonly ScopeChoice[]): boolean {
  return visible.every((choice) =>
    choice.kind === "project" ? projects.includes(choice.id) : repos.includes(choice.id),
  );
}

function idsOf(visible: readonly ScopeChoice[], kind: ScopeChoice["kind"]): string[] {
  return visible.filter((choice) => choice.kind === kind).map((choice) => choice.id);
}

function toggleId(ids: readonly string[], id: string, on: boolean): string[] {
  if (on) return ids.includes(id) ? [...ids] : [...ids, id];
  return ids.filter((item) => item !== id);
}

function parseSignals(value: unknown, fallback: Record<Signal, boolean>): Record<Signal, boolean> {
  const record = asRecord(value);
  const signals = { ...fallback };
  if (!record) return signals;
  for (const signal of SIGNALS) {
    if (typeof record[signal] === "boolean") signals[signal] = record[signal];
  }
  return signals;
}

function parseHours(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return clampHours(value);
}

function clampHours(hours: number): number {
  const rounded = Math.round(hours);
  if (!Number.isFinite(rounded)) return defaultSettings().reviewWaitHours;
  return Math.min(REVIEW_WAIT_HOURS_MAX, Math.max(REVIEW_WAIT_HOURS_MIN, rounded));
}

function parseIdList(value: unknown): string[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) return null;
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (id.length === 0 || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}

function parseRank(value: unknown, fallback: Signal[]): Signal[] {
  if (!Array.isArray(value)) return [...fallback];
  const rank: Signal[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !isSignal(item) || rank.includes(item)) continue;
    rank.push(item);
  }
  for (const signal of fallback) {
    if (!rank.includes(signal)) rank.push(signal);
  }
  return rank;
}

function isSignal(value: string): value is Signal {
  return (SIGNALS as readonly string[]).includes(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
