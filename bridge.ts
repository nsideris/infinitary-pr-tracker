/**
 * Attention ranking and Jira-key matching for GitHub & Jira Bridge.
 *
 * Grounded in Infinitary (infinitary-labs/infinitary-apps):
 * - Live work is a task whose status is `open` or `active`. `done` and
 *   `dropped` are the other board statuses (`PanelTaskRow`).
 * - `tasks.board` lists open and underway work plus recently closed rows.
 *   `forge.changes` lists the captain's open pull requests: host, project,
 *   number, label, title, url, draft, a checks rollup (`passed`, `failed`,
 *   `pending`, `none`), and `updatedAt`. That rollup is the one reading the
 *   task card's checks cell uses in aggregate. The panel read does not
 *   include check names, GitHub's review, or mergeability (`PanelForgeChange`).
 * - The host's own review fact (`PullReview` in `src/shared/pullReview.ts`)
 *   is `required`, `changes-requested`, `approved`, `none`, or `unknown`.
 *   The forge reads it with GraphQL (`REVIEW_QUERY` in
 *   `src/core/forge/providers/github/reviews.ts`). A panel's GitHub
 *   integration is REST only: `read` is GET or HEAD, "JSON only, no
 *   GraphQL" (`src/core/integrations/providers/github.ts`). This file
 *   summarizes REST reviews. That is not `reviewDecision`.
 * - A read answer is the gateway envelope `{ status, ok, body, nextPath }`
 *   (`render` in `src/core/orchestrator/gatewayAnswer.ts`).
 * - Check names, when the host has not put them on the row, come from
 *   GitHub check runs. Red states match `isRedCheckState` in
 *   `src/shared/checkSnapshot.ts`.
 * - Integration kinds are github, gitlab, github-enterprise, bitbucket,
 *   google, mcp, inbox, and stand-in (`integrationKindSchema`). There is
 *   no Jira kind. An issue's status, assignee, sprint, and fix version
 *   are accepted only when a caller already holds them. This file does
 *   not fetch them.
 */

/** One urgency step is not used. Attention is ordered by kind. */
export const ATTENTION_WEIGHT = {
  "failing-ci": 400,
  "changes-requested": 300,
  "review-waiting": 200,
  "jira-out-of-sync": 100,
} as const;

export type AttentionCode = keyof typeof ATTENTION_WEIGHT;

/** A pull request still waiting on review after this is "for long". A panel choice, not a host fact. */
export const REVIEW_WAIT_MS = 24 * 60 * 60 * 1000;

/** Status words treated as a finished Jira issue. A panel choice, not a Jira catalog. */
export const DEFAULT_DONE_STATUSES = ["done", "closed", "resolved", "complete"] as const;

/** A key shaped like ABC-123. The task's own key is never one of these. */
export const DEFAULT_KEY_PATTERN = "[A-Z][A-Z0-9]+-\\d+";

const PATTERN_MAX = 80;
const PROJECT = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA = /^[0-9a-fA-F]{7,64}$/;
const GITHUB_HOST = "github.com";

const RED_CHECK = new Set([
  "failure",
  "error",
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
  "stale",
]);

export type BridgeTask = {
  id: string;
  key: string;
  projectId: string;
  title: string;
  /** `open`, `active`, `done`, or `dropped`, as the board says. */
  status: string;
  updatedAt: number;
  createdAt: number;
  branch: string | null;
  repoName: string | null;
  tags: string[];
  waitingCardId: string | null;
};

export type BridgeProject = { id: string; name: string };

export type CheckRollup = "passed" | "failed" | "pending" | "none";

/** One open pull request as `forge.changes` shapes it, plus an optional head branch. */
export type BridgePull = {
  host: string;
  project: string;
  number: number;
  label: string;
  title: string;
  url: string;
  draft: boolean;
  checks: CheckRollup;
  updatedAt: string | null;
};

export type ReviewState =
  | "approved"
  | "changes-requested"
  | "review-requested"
  | "none"
  | "unknown";

export type ReviewView = { state: ReviewState; who: string[] };

export type PullFacts = {
  headBranch: string | null;
  headSha: string | null;
  mergeable: boolean | null;
  mergeableState: string | null;
  merged: boolean;
  review: ReviewView;
  failingChecks: string[];
  pendingChecks: string[];
  checksNamed: boolean;
  reviewNamed: boolean;
  pullNamed: boolean;
};

/** A Jira issue the caller already has. This module never fetches one. */
export type JiraSnapshot = {
  key: string;
  status: string | null;
  assignee: string | null;
  sprint: string | null;
  fixVersions: readonly string[];
  url: string | null;
};

export type AttentionReason = { code: AttentionCode; text: string };

export type BridgeRow = {
  taskId: string;
  cardId: string | null;
  key: string;
  title: string;
  projectName: string;
  status: string;
  score: number;
  reasons: AttentionReason[];
  updatedAt: number;
  pull: null | {
    id: string;
    number: number;
    label: string;
    url: string;
    host: string;
    project: string;
    draft: boolean;
    checks: CheckRollup;
    review: ReviewView;
    mergeable: boolean | null;
    mergeableState: string | null;
    failingChecks: string[];
    pendingChecks: string[];
    merged: boolean;
  };
  jira: null | {
    keys: string[];
    key: string;
    status: string | null;
    assignee: string | null;
    sprint: string | null;
    fixVersions: string[];
    url: string | null;
    /** True when the key was matched and no issue snapshot was supplied. */
    unread: boolean;
  };
};

export type BridgeBoard = {
  projects: readonly BridgeProject[];
  tasks: readonly BridgeTask[];
  pulls: readonly BridgePull[];
};

export type CollectOptions = {
  pattern?: string | null;
  now?: number;
  facts?: ReadonlyMap<string, PullFacts>;
  issues?: readonly JiraSnapshot[];
  doneStatuses?: readonly string[];
  reviewWaitMs?: number;
};

export function emptyFacts(): PullFacts {
  return {
    headBranch: null,
    headSha: null,
    mergeable: null,
    mergeableState: null,
    merged: false,
    review: { state: "unknown", who: [] },
    failingChecks: [],
    pendingChecks: [],
    checksNamed: false,
    reviewNamed: false,
    pullNamed: false,
  };
}

export function pullId(pull: Pick<BridgePull, "host" | "project" | "number">): string {
  return `${pull.host.toLowerCase()}/${pull.project}#${pull.number}`;
}

export function isLive(status: string): boolean {
  return status === "open" || status === "active";
}

export function compileKeyPattern(source: string | null | undefined): {
  source: string;
  usedDefault: boolean;
} {
  const trimmed = source?.trim() ?? "";
  if (trimmed.length === 0 || trimmed.length > PATTERN_MAX) {
    return { source: DEFAULT_KEY_PATTERN, usedDefault: trimmed.length > 0 };
  }
  try {
    new RegExp(trimmed);
  } catch {
    return { source: DEFAULT_KEY_PATTERN, usedDefault: true };
  }
  if (/\\[1-9]/.test(trimmed) || trimmed.includes("(?") || nestedRepeat(trimmed)) {
    return { source: DEFAULT_KEY_PATTERN, usedDefault: true };
  }
  return { source: trimmed, usedDefault: false };
}

function nestedRepeat(source: string): boolean {
  return /[+*]\)[+*{]/.test(source) || /\([^)]*[+*][^)]*\)[+*{]/.test(source);
}

export function findKeys(text: string, patternSource: string): string[] {
  const { source } = compileKeyPattern(patternSource);
  let pattern: RegExp;
  try {
    pattern = new RegExp(source, "g");
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const match of text.matchAll(pattern)) {
    const key = match[0];
    if (!key || found.includes(key)) continue;
    const index = match.index ?? 0;
    const before = index === 0 ? "" : text[index - 1];
    const after = text[index + key.length] ?? "";
    if (before && /[A-Za-z0-9]/.test(before)) continue;
    if (/[A-Za-z0-9]/.test(after)) continue;
    found.push(key);
  }
  return found;
}

/**
 * Keys in title, then tags, then branch, then the pull request title.
 * The task's own key is left out: Infinitary keys share this shape.
 */
export function jiraKeysFor(
  task: Pick<BridgeTask, "key" | "title" | "tags" | "branch">,
  pullTitle: string | null,
  patternSource: string,
): string[] {
  const texts = [task.title, ...task.tags, task.branch ?? "", pullTitle ?? ""];
  const found: string[] = [];
  const own = task.key.toLowerCase();
  for (const text of texts) {
    for (const key of findKeys(text, patternSource)) {
      if (key.toLowerCase() === own || found.includes(key)) continue;
      found.push(key);
    }
  }
  return found;
}

export function reposAlign(task: Pick<BridgeTask, "repoName">, pull: Pick<BridgePull, "project">): boolean {
  const name = task.repoName?.trim().toLowerCase() ?? "";
  if (!name) return true;
  const project = pull.project.trim().toLowerCase();
  return project === name || project.endsWith(`/${name}`);
}

export function matchScore(
  task: BridgeTask,
  pull: BridgePull,
  headBranch: string | null,
  jiraKeys: readonly string[],
): number {
  if (!reposAlign(task, pull)) return 0;
  let score = 0;
  const title = pull.title.toLowerCase();
  const key = task.key.toLowerCase();
  if (key.length > 0 && title.includes(key)) score += 80;
  const branch = task.branch?.trim().toLowerCase() ?? "";
  const head = headBranch?.trim().toLowerCase() ?? "";
  if (branch.length > 0 && head.length > 0 && branch === head) score += 100;
  const number = `#${pull.number}`;
  const label = pull.label.trim();
  if (task.title.includes(number) || (label.length > 0 && task.title.includes(label))) score += 60;
  for (const jira of jiraKeys) {
    if (title.includes(jira.toLowerCase())) score += 70;
  }
  return score;
}

type Assignment = { taskId: string; pull: BridgePull; score: number };

export function assignPulls(
  tasks: readonly BridgeTask[],
  pulls: readonly BridgePull[],
  facts: ReadonlyMap<string, PullFacts>,
  patternSource: string,
): Map<string, BridgePull> {
  const ranked: Assignment[] = [];
  for (const task of tasks) {
    const earlyKeys = jiraKeysFor(task, null, patternSource);
    for (const pull of pulls) {
      const head = facts.get(pullId(pull))?.headBranch ?? null;
      const score = matchScore(task, pull, head, earlyKeys);
      if (score > 0) ranked.push({ taskId: task.id, pull, score });
    }
  }
  ranked.sort(
    (a, b) => b.score - a.score || a.pull.number - b.pull.number || (a.taskId < b.taskId ? -1 : 1),
  );
  const byTask = new Map<string, BridgePull>();
  const used = new Set<string>();
  for (const row of ranked) {
    const id = pullId(row.pull);
    if (byTask.has(row.taskId) || used.has(id)) continue;
    byTask.set(row.taskId, row.pull);
    used.add(id);
  }
  return byTask;
}

type ReviewItem = { state: string; user: string; at: number };
type Asked = { name: string };

export function parseGatewayAnswer(text: string): {
  ok: boolean;
  body: unknown;
  nextPath: string | null;
} | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const record = value as { ok?: unknown; status?: unknown; body?: unknown; nextPath?: unknown };
  const status = typeof record.status === "number" ? record.status : null;
  const ok = record.ok === true || (record.ok === undefined && status !== null && status < 300);
  if (status === null && record.ok === undefined) return null;
  const next = typeof record.nextPath === "string" ? record.nextPath : null;
  const nextPath = next && next.startsWith("/") && !next.includes("://") ? next : null;
  return { ok: ok && (status === null || status < 300), body: record.body, nextPath };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringOf(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function parsePullBody(body: unknown): Partial<PullFacts> | null {
  const record = asRecord(body);
  if (!record) return null;
  const head = asRecord(record.head);
  const headBranch = stringOf(head?.ref);
  const headSha = stringOf(head?.sha);
  const mergeable = typeof record.mergeable === "boolean" ? record.mergeable : null;
  const mergeableState = stringOf(record.mergeable_state);
  const merged = record.merged === true;
  const asked: string[] = [];
  if (Array.isArray(record.requested_reviewers)) {
    for (const person of record.requested_reviewers) {
      const login = stringOf(asRecord(person)?.login);
      if (login && !asked.includes(login)) asked.push(login);
    }
  }
  if (Array.isArray(record.requested_teams)) {
    for (const team of record.requested_teams) {
      const row = asRecord(team);
      const slug = stringOf(row?.slug);
      const org = stringOf(asRecord(row?.organization)?.login);
      const name = slug ? (org ? `${org}/${slug}` : slug) : null;
      if (name && !asked.includes(name)) asked.push(name);
    }
  }
  const partial: Partial<PullFacts> = {
    headBranch,
    headSha: headSha && SHA.test(headSha) ? headSha : null,
    mergeable,
    mergeableState,
    merged,
    pullNamed: true,
  };
  if (asked.length > 0) {
    partial.review = { state: "review-requested", who: asked };
  }
  return partial;
}

export function parseReviews(body: unknown): ReviewItem[] | null {
  if (!Array.isArray(body)) return null;
  const items: ReviewItem[] = [];
  for (const entry of body) {
    const record = asRecord(entry);
    if (!record) continue;
    const state = stringOf(record.state);
    const user = stringOf(asRecord(record.user)?.login);
    if (!state || !user) continue;
    const at = Date.parse(typeof record.submitted_at === "string" ? record.submitted_at : "");
    items.push({ state, user, at: Number.isNaN(at) ? 0 : at });
  }
  return items;
}

/**
 * Newest APPROVED or CHANGES_REQUESTED review per person, then anyone the
 * pull request still asks. REST does not carry the host's `reviewDecision`.
 */
export function summarizeReviews(items: readonly ReviewItem[], asked: readonly Asked[]): ReviewView {
  const latest = new Map<string, ReviewItem>();
  for (const item of items) {
    if (item.state !== "APPROVED" && item.state !== "CHANGES_REQUESTED") continue;
    const held = latest.get(item.user);
    if (!held || item.at >= held.at) latest.set(item.user, item);
  }
  const changes = [...latest.values()].filter((item) => item.state === "CHANGES_REQUESTED");
  if (changes.length > 0) {
    return { state: "changes-requested", who: unique(changes.map((item) => item.user)) };
  }
  const waiting = unique(asked.map((person) => person.name).filter((name) => name.length > 0));
  if (waiting.length > 0) return { state: "review-requested", who: waiting };
  const approved = [...latest.values()].filter((item) => item.state === "APPROVED");
  if (approved.length > 0) {
    return { state: "approved", who: unique(approved.map((item) => item.user)) };
  }
  return { state: "none", who: [] };
}

export function parseCheckRuns(body: unknown): { failing: string[]; pending: string[] } | null {
  const record = asRecord(body);
  const runs = record && Array.isArray(record.check_runs) ? record.check_runs : null;
  if (!runs) return null;
  const failing: string[] = [];
  const pending: string[] = [];
  for (const entry of runs) {
    const run = asRecord(entry);
    if (!run) continue;
    const name = stringOf(run.name);
    if (!name) continue;
    const status = stringOf(run.status) ?? "";
    const conclusion = stringOf(run.conclusion);
    if (status === "queued" || status === "in_progress" || status === "pending") {
      pushName(pending, name);
      continue;
    }
    if (conclusion && RED_CHECK.has(conclusion)) pushName(failing, name);
  }
  return { failing, pending };
}

function pushName(names: string[], name: string) {
  if (!names.includes(name)) names.push(name);
}

function unique(names: string[]): string[] {
  const found: string[] = [];
  for (const name of names) if (!found.includes(name)) found.push(name);
  return found;
}

const HOST_REVIEW = new Set(["required", "changes-requested", "approved", "none", "unknown"]);

/**
 * Facts the board type does not declare, noticed only when a row carries
 * them. Missing fields stay unread. This does not invent a read.
 */
export function readUnexposedPullFacts(value: object): Partial<PullFacts> | null {
  const record = value as {
    review?: unknown;
    mergeable?: unknown;
    merged?: unknown;
    head?: unknown;
    headBranch?: unknown;
    checks?: unknown;
    checkItems?: unknown;
  };
  const partial: Partial<PullFacts> = {};
  let any = false;
  const review = asRecord(record.review);
  const state = stringOf(review?.state);
  if (state && HOST_REVIEW.has(state)) {
    const who =
      state === "changes-requested"
        ? namesOf(review?.changesBy)
        : state === "required"
          ? namesOf(review?.waitsOn)
          : state === "approved"
            ? namesOf(review?.waitsOn)
            : [];
    partial.review = {
      state: state === "required" ? "review-requested" : (state as ReviewState),
      who,
    };
    partial.reviewNamed = true;
    any = true;
  }
  if (typeof record.mergeable === "boolean") {
    partial.mergeable = record.mergeable;
    partial.pullNamed = true;
    any = true;
  }
  if (record.merged === true) {
    partial.merged = true;
    any = true;
  }
  const head = asRecord(record.head);
  const branch = stringOf(record.headBranch) ?? stringOf(head?.ref) ?? stringOf(head?.branch);
  const sha = stringOf(head?.sha);
  if (branch) {
    partial.headBranch = branch;
    any = true;
  }
  if (sha && SHA.test(sha)) {
    partial.headSha = sha;
    any = true;
  }
  const items = checkItemsOf(record.checkItems) ?? checkItemsOf(asRecord(record.checks)?.items);
  if (items) {
    partial.failingChecks = items.failing;
    partial.pendingChecks = items.pending;
    partial.checksNamed = true;
    any = true;
  }
  return any ? partial : null;
}

function namesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const entry of value) {
    const name = stringOf(asRecord(entry)?.name) ?? stringOf(entry);
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

function checkItemsOf(value: unknown): { failing: string[]; pending: string[] } | null {
  if (!Array.isArray(value)) return null;
  const failing: string[] = [];
  const pending: string[] = [];
  for (const entry of value) {
    const record = asRecord(entry);
    const name = stringOf(record?.name);
    const state = stringOf(record?.state);
    if (!name || !state) continue;
    if (state === "pending") pushName(pending, name);
    else if (RED_CHECK.has(state)) pushName(failing, name);
  }
  return { failing, pending };
}

/**
 * One pull request's facts from the host row, when it carried any, and from
 * the REST bodies the panel was allowed to read. A host review is kept
 * until a reviews body arrives. Requested reviewers on the pull count as
 * review requested only while no review has been named.
 */
export function factsFromReads(input: {
  host?: Partial<PullFacts> | null;
  pullBody?: unknown;
  reviewsBody?: unknown;
  checksBody?: unknown;
}): PullFacts {
  let facts = input.host ? mergeFacts(emptyFacts(), input.host) : emptyFacts();
  const pull = input.pullBody === undefined ? null : parsePullBody(input.pullBody);
  if (pull) {
    const asked = pull.review;
    const rest: Partial<PullFacts> = { ...pull };
    delete rest.review;
    facts = mergeFacts(facts, rest);
    if (asked && !facts.reviewNamed) facts = mergeFacts(facts, { review: asked });
  }
  if (input.reviewsBody !== undefined) {
    const items = parseReviews(input.reviewsBody);
    if (items) {
      const asked =
        facts.review.state === "review-requested" ? facts.review.who.map((name) => ({ name })) : [];
      facts = mergeFacts(facts, { review: summarizeReviews(items, asked), reviewNamed: true });
    }
  }
  if (input.checksBody !== undefined) {
    const checks = parseCheckRuns(input.checksBody);
    if (checks) {
      facts = mergeFacts(facts, {
        failingChecks: checks.failing,
        pendingChecks: checks.pending,
        checksNamed: true,
      });
    }
  }
  return facts;
}

export function mergeFacts(base: PullFacts, extra: Partial<PullFacts>): PullFacts {
  return {
    headBranch: extra.headBranch === undefined ? base.headBranch : extra.headBranch,
    headSha: extra.headSha === undefined ? base.headSha : extra.headSha,
    mergeable: extra.mergeable === undefined ? base.mergeable : extra.mergeable,
    mergeableState: extra.mergeableState === undefined ? base.mergeableState : extra.mergeableState,
    merged: extra.merged === undefined ? base.merged : extra.merged,
    review: extra.review ?? base.review,
    failingChecks: extra.failingChecks ?? base.failingChecks,
    pendingChecks: extra.pendingChecks ?? base.pendingChecks,
    checksNamed: extra.checksNamed === true || base.checksNamed,
    reviewNamed: extra.reviewNamed === true || base.reviewNamed,
    pullNamed: extra.pullNamed === true || base.pullNamed,
  };
}

export type GithubRead = "pull" | "reviews" | "checks";

/** GitHub REST paths for what `forge.changes` does not carry. GitHub.com only. */
export function githubReadPath(pull: BridgePull, read: GithubRead, sha: string | null): string | null {
  if (pull.host.trim().toLowerCase() !== GITHUB_HOST) return null;
  if (!PROJECT.test(pull.project) || !Number.isInteger(pull.number) || pull.number < 1) return null;
  if (read === "pull") return `/repos/${pull.project}/pulls/${pull.number}`;
  if (read === "reviews") return `/repos/${pull.project}/pulls/${pull.number}/reviews?per_page=100`;
  if (!sha || !SHA.test(sha)) return null;
  return `/repos/${pull.project}/commits/${sha}/check-runs?per_page=100`;
}

export function githubReadsNeeded(pull: BridgePull, facts: PullFacts | undefined): GithubRead[] {
  if (pull.host.trim().toLowerCase() !== GITHUB_HOST) return [];
  const needs: GithubRead[] = [];
  const namesNeeded = !facts?.checksNamed && (pull.checks === "failed" || pull.checks === "pending");
  if (!facts?.pullNamed || (namesNeeded && !facts?.headSha)) needs.push("pull");
  if (!facts?.reviewNamed) needs.push("reviews");
  if (namesNeeded) needs.push("checks");
  return needs;
}

export function isDoneStatus(status: string | null, doneStatuses: readonly string[]): boolean {
  if (!status) return false;
  const folded = status.trim().toLowerCase();
  return doneStatuses.some((done) => done.trim().toLowerCase() === folded);
}

export function jiraDrift(
  taskStatus: string,
  merged: boolean,
  issue: JiraSnapshot | null,
  doneStatuses: readonly string[],
): string[] {
  if (!issue || !issue.status) return [];
  if (isDoneStatus(issue.status, doneStatuses)) return [];
  const lines: string[] = [];
  if (taskStatus === "done") lines.push(`Task is done and ${issue.key} is still ${issue.status}`);
  if (merged) lines.push(`Pull request is merged and ${issue.key} is still ${issue.status}`);
  return lines;
}

function ageMs(updatedAt: string | null, now: number): number | null {
  if (!updatedAt) return null;
  const at = Date.parse(updatedAt);
  if (Number.isNaN(at)) return null;
  return Math.max(0, now - at);
}

export function ageWords(ms: number): string {
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  if (ms < day) {
    const hours = Math.max(1, Math.floor(ms / hour));
    return hours === 1 ? "1 hour" : `${hours} hours`;
  }
  const days = Math.floor(ms / day);
  return days === 1 ? "1 day" : `${days} days`;
}

function whoWords(who: readonly string[]): string {
  if (who.length === 0) return "";
  if (who.length === 1) return who[0] ?? "";
  if (who.length === 2) return `${who[0]} and ${who[1]}`;
  return `${who[0]}, ${who[1]}, and ${who.length - 2} more`;
}

export function attentionFor(input: {
  checks: CheckRollup;
  failingChecks: readonly string[];
  review: ReviewView;
  draft: boolean;
  merged: boolean;
  updatedAt: string | null;
  now: number;
  reviewWaitMs: number;
  taskStatus: string;
  issue: JiraSnapshot | null;
  doneStatuses: readonly string[];
}): AttentionReason[] {
  const reasons: AttentionReason[] = [];
  const failing = input.checks === "failed" || input.failingChecks.length > 0;
  if (failing && input.checks !== "passed") {
    const names = nameList(input.failingChecks);
    reasons.push({
      code: "failing-ci",
      text: names ? `Checks are failing: ${names}` : "Checks are failing",
    });
  }
  if (!input.merged && input.review.state === "changes-requested") {
    const who = whoWords(input.review.who);
    reasons.push({
      code: "changes-requested",
      text: who ? `Changes requested by ${who}` : "Changes requested",
    });
  }
  const age = ageMs(input.updatedAt, input.now);
  if (
    !input.merged &&
    !input.draft &&
    input.review.state === "review-requested" &&
    age !== null &&
    age >= input.reviewWaitMs
  ) {
    const who = whoWords(input.review.who);
    reasons.push({
      code: "review-waiting",
      text: who
        ? `Review requested from ${who}, for ${ageWords(age)}`
        : `Review requested for ${ageWords(age)}`,
    });
  }
  for (const text of jiraDrift(input.taskStatus, input.merged, input.issue, input.doneStatuses)) {
    reasons.push({ code: "jira-out-of-sync", text });
  }
  return reasons;
}

function nameList(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")}, and ${names.length - 3} more`;
}

function scoreOf(reasons: readonly AttentionReason[]): number {
  return reasons.reduce((best, reason) => Math.max(best, ATTENTION_WEIGHT[reason.code]), 0);
}

function issueFor(keys: readonly string[], issues: readonly JiraSnapshot[]): JiraSnapshot | null {
  for (const key of keys) {
    const found = issues.find((issue) => issue.key.toLowerCase() === key.toLowerCase());
    if (found) return found;
  }
  return null;
}

export function collectBridge(board: BridgeBoard, options: CollectOptions = {}): BridgeRow[] {
  const pattern = compileKeyPattern(options.pattern).source;
  const now = options.now ?? Date.now();
  const facts = options.facts ?? new Map<string, PullFacts>();
  const issues = options.issues ?? [];
  const doneStatuses = options.doneStatuses ?? DEFAULT_DONE_STATUSES;
  const reviewWaitMs = options.reviewWaitMs ?? REVIEW_WAIT_MS;
  const names = new Map(board.projects.map((project) => [project.id, project.name]));
  const assigned = assignPulls(board.tasks, board.pulls, facts, pattern);
  const rows: BridgeRow[] = [];
  for (const task of board.tasks) {
    if (task.status === "dropped") continue;
    const pull = assigned.get(task.id) ?? null;
    const fact = pull ? (facts.get(pullId(pull)) ?? emptyFacts()) : emptyFacts();
    const keys = jiraKeysFor(task, pull?.title ?? null, pattern);
    if (!isLive(task.status) && !(task.status === "done" && (pull || keys.length > 0))) continue;
    const issue = issueFor(keys, issues);
    const reasons = pull
      ? attentionFor({
          checks: pull.checks,
          failingChecks: fact.failingChecks,
          review: fact.review,
          draft: pull.draft,
          merged: fact.merged,
          updatedAt: pull.updatedAt,
          now,
          reviewWaitMs,
          taskStatus: task.status,
          issue,
          doneStatuses,
        })
      : attentionFor({
          checks: "none",
          failingChecks: [],
          review: { state: "unknown", who: [] },
          draft: false,
          merged: false,
          updatedAt: null,
          now,
          reviewWaitMs,
          taskStatus: task.status,
          issue,
          doneStatuses,
        });
    const updatedAt = pull?.updatedAt ? Date.parse(pull.updatedAt) : task.updatedAt;
    rows.push({
      taskId: task.id,
      cardId: task.waitingCardId?.trim() ? task.waitingCardId : null,
      key: task.key,
      title: task.title,
      projectName: names.get(task.projectId) ?? task.projectId,
      status: task.status,
      score: scoreOf(reasons),
      reasons,
      updatedAt: Number.isNaN(updatedAt) ? task.updatedAt : updatedAt,
      pull: pull
        ? {
            id: pullId(pull),
            number: pull.number,
            label: pull.label || `#${pull.number}`,
            url: pull.url,
            host: pull.host,
            project: pull.project,
            draft: pull.draft,
            checks: pull.checks,
            review: fact.review,
            mergeable: fact.mergeable,
            mergeableState: fact.mergeableState,
            failingChecks: fact.failingChecks,
            pendingChecks: fact.pendingChecks,
            merged: fact.merged,
          }
        : null,
      jira:
        keys.length === 0
          ? null
          : {
              keys,
              key: issue?.key ?? keys[0] ?? "",
              status: issue?.status ?? null,
              assignee: issue?.assignee ?? null,
              sprint: issue?.sprint ?? null,
              fixVersions: issue ? [...issue.fixVersions] : [],
              url: issue?.url ?? null,
              unread: issue === null,
            },
    });
  }
  rows.sort((a, b) => b.score - a.score || a.updatedAt - b.updatedAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return rows;
}

export function needsAttention(rows: readonly BridgeRow[]): BridgeRow[] {
  return rows.filter((row) => row.score > 0);
}

export function attentionSummary(count: number): { text: string; strong: boolean } {
  const text = count === 0 ? "None need you" : count === 1 ? "1 needs you" : `${count} need you`;
  if (text.length <= 32) return { text, strong: count > 0 };
  return { text: "Needs you", strong: true };
}

function reviewWords(review: ReviewView): string {
  const who = whoWords(review.who);
  if (review.state === "approved") return who ? `Approved by ${who}` : "Approved";
  if (review.state === "changes-requested") return who ? `Changes requested by ${who}` : "Changes requested";
  if (review.state === "review-requested") return who ? `Review requested from ${who}` : "Review requested";
  if (review.state === "none") return "No review holding it";
  return "Review unread";
}

function mergeWords(mergeable: boolean | null, state: string | null): string {
  if (mergeable === true) return "Mergeable";
  if (mergeable === false) return state ? `Not mergeable (${state})` : "Not mergeable";
  return "Mergeability unread";
}

function checkWords(pull: NonNullable<BridgeRow["pull"]>): string {
  if (pull.checks === "failed" || pull.failingChecks.length > 0) {
    const names = nameList(pull.failingChecks);
    return names ? `Checks failing: ${names}` : "Checks failing";
  }
  if (pull.checks === "pending" || pull.pendingChecks.length > 0) {
    const names = nameList(pull.pendingChecks);
    return names ? `Checks pending: ${names}` : "Checks pending";
  }
  if (pull.checks === "passed") return "Checks passed";
  return "No checks";
}

export function rowDetail(row: BridgeRow): string {
  const parts = [row.projectName];
  if (row.pull) {
    const draft = row.pull.draft ? "Draft. " : "";
    parts.push(
      `${draft}${row.pull.label}. ${reviewWords(row.pull.review)}. ${mergeWords(row.pull.mergeable, row.pull.mergeableState)}. ${checkWords(row.pull)}`,
    );
  } else {
    parts.push("No open pull request");
  }
  if (row.jira) {
    if (row.jira.unread) {
      parts.push(`${row.jira.key}. Jira status unread`);
    } else {
      const bits = [row.jira.key];
      if (row.jira.status) bits.push(row.jira.status);
      if (row.jira.assignee) bits.push(row.jira.assignee);
      if (row.jira.sprint) bits.push(row.jira.sprint);
      if (row.jira.fixVersions.length > 0) bits.push(row.jira.fixVersions.join(", "));
      parts.push(bits.join(". "));
    }
  }
  if (row.reasons.length > 0) parts.push(row.reasons.map((reason) => reason.text).join(". "));
  return parts.join(". ");
}

export function rowWord(row: BridgeRow): string | undefined {
  const code = row.reasons[0]?.code;
  if (code === "failing-ci") return "failing";
  if (code === "changes-requested") return "changes";
  if (code === "review-waiting") return "review";
  if (code === "jira-out-of-sync") return "jira";
  if (row.pull?.checks === "pending") return "pending";
  return undefined;
}

export function rowTone(row: BridgeRow): "danger" | "warn" | "captain" | "busy" | "ok" | "idle" {
  const code = row.reasons[0]?.code;
  if (code === "failing-ci") return "danger";
  if (code === "changes-requested" || code === "jira-out-of-sync") return "warn";
  if (code === "review-waiting") return "captain";
  if (row.pull?.checks === "pending") return "busy";
  if (row.pull?.checks === "passed") return "ok";
  return "idle";
}

/** How many GitHub reads one refresh may start. Each waits on the read's own rule. */
export const GITHUB_READ_CAP = 8;

export function pullsToRead(
  pulls: readonly BridgePull[],
  matched: ReadonlySet<string>,
  facts: ReadonlyMap<string, PullFacts>,
  cap = GITHUB_READ_CAP,
): BridgePull[] {
  const ranked = pulls.filter((pull) => githubReadsNeeded(pull, facts.get(pullId(pull))).length > 0);
  ranked.sort((a, b) => {
    const rank = (pull: BridgePull) => {
      const matchedBoost = matched.has(pullId(pull)) ? 0 : 2;
      const checkBoost = pull.checks === "failed" ? 0 : pull.checks === "pending" ? 1 : 2;
      return matchedBoost + checkBoost;
    };
    return rank(a) - rank(b) || a.number - b.number;
  });
  return ranked.slice(0, cap);
}

export function isOpenableHref(value: string): boolean {
  if (value.length === 0 || value.length > 2048) return false;
  if (/\s/.test(value)) return false;
  const scheme = "https:";
  return value.startsWith(scheme) && value.slice(scheme.length).startsWith("//");
}
