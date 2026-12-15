/**
 * Attention ranking for PR Tracker.
 *
 * Grounded in Infinitary (infinitary-labs/infinitary-apps):
 * - A row is one open pull request from `forge.changes`. A task only ever
 *   shows beside the pull request it pairs with; a task with no open pull
 *   request is not a row.
 * - `tasks.board` lists open and underway work plus recently closed rows.
 *   Board statuses are `open`, `active`, `done`, and `dropped`
 *   (`PanelTaskRow`). Any of them but `dropped` may pair with a pull request.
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
 *
 * Which of those signals count, how long a review must wait, which
 * projects and repositories are in, whether drafts are in, and the rank
 * order all come from `TrackerSettings`.
 */

import {
  defaultSettings,
  projectCovered,
  repoCovered,
  reviewWaitMs,
  signalWeight,
  type Signal,
  type TrackerSettings,
} from "./settings.ts";

export type AttentionCode = Signal;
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
  waitingCardId: string | null;
};

/** `repoName` is the project's repository, `owner/name` or a short name, when it has one. */
export type BridgeProject = { id: string; name: string; repoName?: string | null };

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

export type AttentionReason = { code: AttentionCode; text: string };

/** The Infinitary task a row's pull request pairs with. */
export type RowTask = {
  id: string;
  key: string;
  title: string;
  cardId: string | null;
};

/** One open pull request, with the task it pairs with when there is one. */
export type BridgeRow = {
  /** The pull request's id, `pullId`. */
  id: string;
  /** The pull request's title. */
  title: string;
  /** The paired task's project, else the project whose repository it is, else the repository. */
  projectName: string;
  score: number;
  reasons: AttentionReason[];
  updatedAt: number;
  task: RowTask | null;
  pull: {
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
};

export type BridgeBoard = {
  projects: readonly BridgeProject[];
  tasks: readonly BridgeTask[];
  pulls: readonly BridgePull[];
};

export type CollectOptions = {
  now?: number;
  facts?: ReadonlyMap<string, PullFacts>;
  settings?: TrackerSettings;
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

export function reposAlign(task: Pick<BridgeTask, "repoName">, pull: Pick<BridgePull, "project">): boolean {
  const name = task.repoName?.trim().toLowerCase() ?? "";
  if (!name) return true;
  const project = pull.project.trim().toLowerCase();
  return project === name || project.endsWith(`/${name}`);
}

export function matchScore(task: BridgeTask, pull: BridgePull, headBranch: string | null): number {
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
  return score;
}

type Assignment = { taskId: string; pull: BridgePull; score: number };

export function assignPulls(
  tasks: readonly BridgeTask[],
  pulls: readonly BridgePull[],
  facts: ReadonlyMap<string, PullFacts>,
): Map<string, BridgePull> {
  const ranked: Assignment[] = [];
  for (const task of tasks) {
    for (const pull of pulls) {
      const head = facts.get(pullId(pull))?.headBranch ?? null;
      const score = matchScore(task, pull, head);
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
  settings: TrackerSettings;
}): AttentionReason[] {
  const reasons: AttentionReason[] = [];
  const enabled = input.settings.signals;
  const failing = input.checks === "failed" || input.failingChecks.length > 0;
  if (enabled["failing-ci"] && failing && input.checks !== "passed") {
    const names = nameList(input.failingChecks);
    reasons.push({
      code: "failing-ci",
      text: names ? `Checks are failing: ${names}` : "Checks are failing",
    });
  }
  if (enabled["changes-requested"] && !input.merged && input.review.state === "changes-requested") {
    const who = whoWords(input.review.who);
    reasons.push({
      code: "changes-requested",
      text: who ? `Changes requested by ${who}` : "Changes requested",
    });
  }
  const age = ageMs(input.updatedAt, input.now);
  if (
    enabled["review-waiting"] &&
    !input.merged &&
    !input.draft &&
    input.review.state === "review-requested" &&
    age !== null &&
    age >= reviewWaitMs(input.settings)
  ) {
    const who = whoWords(input.review.who);
    reasons.push({
      code: "review-waiting",
      text: who
        ? `Review requested from ${who}, for ${ageWords(age)}`
        : `Review requested for ${ageWords(age)}`,
    });
  }
  return reasons.sort(
    (a, b) => signalWeight(input.settings.rank, b.code) - signalWeight(input.settings.rank, a.code),
  );
}

function nameList(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")}, and ${names.length - 3} more`;
}

function scoreOf(reasons: readonly AttentionReason[], rank: readonly Signal[]): number {
  return reasons.reduce((best, reason) => Math.max(best, signalWeight(rank, reason.code)), 0);
}

/** The paired task's project, else every project whose repository the pull request is in. */
function projectIdsOf(pull: BridgePull, task: BridgeTask | null, projects: readonly BridgeProject[]): string[] {
  if (task) return [task.projectId];
  return projects
    .filter((project) => {
      const name = project.repoName?.trim() ?? "";
      return name.length > 0 && reposAlign({ repoName: name }, pull);
    })
    .map((project) => project.id);
}

/**
 * The project switches speak for a pull request only through a project that
 * claims it. One that no project claims follows the repository switches alone.
 */
function projectsInScope(ids: readonly string[], settings: TrackerSettings): boolean {
  if (settings.projects === null || ids.length === 0) return true;
  return ids.some((id) => projectCovered(id, settings.projects));
}

export function pullsInScope(pulls: readonly BridgePull[], settings: TrackerSettings): BridgePull[] {
  return pulls.filter((pull) => {
    if (!settings.includeDrafts && pull.draft) return false;
    return settings.repos === null || repoCovered(pull.project, settings.repos);
  });
}

export function collectBridge(board: BridgeBoard, options: CollectOptions = {}): BridgeRow[] {
  const settings = options.settings ?? defaultSettings();
  const now = options.now ?? Date.now();
  const facts = options.facts ?? new Map<string, PullFacts>();
  const names = new Map(board.projects.map((project) => [project.id, project.name]));
  // Pairing sees every pull request and every task but a dropped one, so a
  // project, repository or draft the settings leave out never hands a pull
  // request to a different task.
  const tasks = board.tasks.filter((task) => task.status !== "dropped");
  const assigned = assignPulls(tasks, board.pulls, facts);
  const taskOf = new Map<string, BridgeTask>();
  for (const task of tasks) {
    const pull = assigned.get(task.id);
    if (pull) taskOf.set(pullId(pull), task);
  }
  const rows: BridgeRow[] = [];
  for (const pull of pullsInScope(board.pulls, settings)) {
    const id = pullId(pull);
    const task = taskOf.get(id) ?? null;
    const projectIds = projectIdsOf(pull, task, board.projects);
    if (!projectsInScope(projectIds, settings)) continue;
    const fact = facts.get(id) ?? emptyFacts();
    const reasons = attentionFor({
      checks: pull.checks,
      failingChecks: fact.failingChecks,
      review: fact.review,
      draft: pull.draft,
      merged: fact.merged,
      updatedAt: pull.updatedAt,
      now,
      settings,
    });
    const updatedAt = pull.updatedAt ? Date.parse(pull.updatedAt) : Number.NaN;
    const project = projectIds[0];
    rows.push({
      id,
      title: pull.title,
      projectName: project ? (names.get(project) ?? project) : pull.project,
      score: scoreOf(reasons, settings.rank),
      reasons,
      updatedAt: Number.isNaN(updatedAt) ? (task?.updatedAt ?? now) : updatedAt,
      task: task
        ? {
            id: task.id,
            key: task.key,
            title: task.title,
            cardId: task.waitingCardId?.trim() ? task.waitingCardId : null,
          }
        : null,
      pull: {
        id,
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
      },
    });
  }
  rows.sort((a, b) => b.score - a.score || a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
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

function checkWords(pull: BridgeRow["pull"]): string {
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
  const draft = row.pull.draft ? "Draft. " : "";
  parts.push(
    `${draft}${row.pull.label}. ${reviewWords(row.pull.review)}. ${mergeWords(row.pull.mergeable, row.pull.mergeableState)}. ${checkWords(row.pull)}`,
  );
  parts.push(row.task ? `Task ${row.task.key}: ${row.task.title}` : "No task");
  if (row.reasons.length > 0) parts.push(row.reasons.map((reason) => reason.text).join(". "));
  return parts.join(". ");
}

export function rowWord(row: BridgeRow): string | undefined {
  const code = row.reasons[0]?.code;
  if (code === "failing-ci") return "failing";
  if (code === "changes-requested") return "changes";
  if (code === "review-waiting") return "review";
  if (row.pull.checks === "pending") return "pending";
  return undefined;
}

export function rowTone(row: BridgeRow): "danger" | "warn" | "captain" | "busy" | "ok" | "idle" {
  const code = row.reasons[0]?.code;
  if (code === "failing-ci") return "danger";
  if (code === "changes-requested") return "warn";
  if (code === "review-waiting") return "captain";
  if (row.pull.checks === "pending") return "busy";
  if (row.pull.checks === "passed") return "ok";
  return "idle";
}

/** How many GitHub reads one refresh may start. Each waits on the read's own rule. */
export const GITHUB_READ_CAP = 8;

export function pullsToRead(
  pulls: readonly BridgePull[],
  shown: ReadonlySet<string>,
  facts: ReadonlyMap<string, PullFacts>,
  cap = GITHUB_READ_CAP,
): BridgePull[] {
  const ranked = pulls.filter((pull) => githubReadsNeeded(pull, facts.get(pullId(pull))).length > 0);
  ranked.sort((a, b) => {
    const rank = (pull: BridgePull) => {
      const shownBoost = shown.has(pullId(pull)) ? 0 : 2;
      const checkBoost = pull.checks === "failed" ? 0 : pull.checks === "pending" ? 1 : 2;
      return shownBoost + checkBoost;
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

/**
 * What a press on a row does. A row with a task opens the task. A row with
 * no task copies its pull request's address: Infinitary opens no web address
 * from a panel, because the frame turns a press on a link into a `link`
 * message and a panel's host has no handler for it.
 */
export type RowPress =
  | { kind: "open-task"; task: RowTask }
  | { kind: "copy-address"; address: string }
  | { kind: "none" };

export function rowPress(row: BridgeRow): RowPress {
  if (row.task) return { kind: "open-task", task: row.task };
  if (isOpenableHref(row.pull.url)) return { kind: "copy-address", address: row.pull.url };
  return { kind: "none" };
}
