import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assignPulls,
  attentionFor,
  attentionSummary,
  collectBridge,
  compileKeyPattern,
  DEFAULT_KEY_PATTERN,
  factsFromReads,
  findKeys,
  githubReadPath,
  githubReadsNeeded,
  isOpenableHref,
  jiraDrift,
  jiraKeysFor,
  parseCheckRuns,
  parseGatewayAnswer,
  parsePullBody,
  parseReviews,
  pullsToRead,
  readUnexposedPullFacts,
  REVIEW_WAIT_MS,
  rowDetail,
  rowTone,
  rowWord,
  summarizeReviews,
  type BridgePull,
  type BridgeTask,
  type PullFacts,
} from "./bridge.ts";

const NOW = Date.parse("2026-06-15T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

function task(overrides: Partial<BridgeTask> = {}): BridgeTask {
  return {
    id: "t1",
    key: "APP-4",
    projectId: "p1",
    title: "Ship the gate",
    status: "active",
    updatedAt: NOW - DAY,
    createdAt: NOW - 2 * DAY,
    branch: "app-4-gate",
    repoName: "meter",
    tags: [],
    waitingCardId: null,
    ...overrides,
  };
}

function pull(overrides: Partial<BridgePull> = {}): BridgePull {
  return {
    host: "github.com",
    project: "acme/meter",
    number: 12,
    label: "#12",
    title: "APP-4 Ship the gate",
    url: href("github.com/acme/meter/pull/12"),
    draft: false,
    checks: "passed",
    updatedAt: new Date(NOW - 2 * DAY).toISOString(),
    ...overrides,
  };
}

function href(path: string): string {
  return ["https", "://", path].join("");
}

describe("jira keys", () => {
  it("matches a key like ABC-123 and ignores the task's own key", () => {
    assert.deepEqual(findKeys("See PROJ-15 and proj-2.", DEFAULT_KEY_PATTERN), ["PROJ-15"]);
    assert.deepEqual(
      jiraKeysFor(
        task({ key: "APP-4", title: "APP-4 and PROJ-15", tags: ["APP-4", "QUE-8"], branch: "QUE-8-work" }),
        "APP-4 extra",
        DEFAULT_KEY_PATTERN,
      ),
      ["PROJ-15", "QUE-8"],
    );
  });

  it("uses a custom pattern and falls back when the pattern is unusable", () => {
    assert.equal(compileKeyPattern("PROJ-\\d+").source, "PROJ-\\d+");
    assert.equal(compileKeyPattern("PROJ-\\d+").usedDefault, false);
    assert.deepEqual(findKeys("PROJ-3 and ABC-3", "PROJ-\\d+"), ["PROJ-3"]);
    assert.equal(compileKeyPattern("[").usedDefault, true);
    assert.equal(compileKeyPattern("(a+)+").usedDefault, true);
    assert.equal(compileKeyPattern("   ").source, DEFAULT_KEY_PATTERN);
  });
});

describe("matching", () => {
  it("prefers the branch, then keeps one pull request for one task", () => {
    const tasks = [
      task({ id: "a", key: "APP-4", branch: "app-4-gate" }),
      task({ id: "b", key: "APP-9", title: "Other", branch: "elsewhere" }),
    ];
    const pulls = [
      pull({ number: 12, title: "APP-4 Ship the gate" }),
      pull({ number: 13, label: "#13", title: "Unrelated", project: "acme/meter" }),
    ];
    const facts = new Map<string, PullFacts>([
      [
        "github.com/acme/meter#13",
        {
          headBranch: "elsewhere",
          headSha: null,
          mergeable: null,
          mergeableState: null,
          merged: false,
          review: { state: "unknown", who: [] },
          failingChecks: [],
          pendingChecks: [],
          checksNamed: false,
          reviewNamed: false,
          pullNamed: true,
        },
      ],
    ]);
    const assigned = assignPulls(tasks, pulls, facts, DEFAULT_KEY_PATTERN);
    assert.equal(assigned.get("a")?.number, 12);
    assert.equal(assigned.get("b")?.number, 13);
  });

  it("does not match a pull request in another repository", () => {
    const assigned = assignPulls(
      [task({ repoName: "meter" })],
      [pull({ project: "acme/other", title: "APP-4 Ship the gate" })],
      new Map(),
      DEFAULT_KEY_PATTERN,
    );
    assert.equal(assigned.size, 0);
  });
});

describe("github reads", () => {
  it("parses the gateway envelope, the pull, reviews, and failing check names", () => {
    const envelope = parseGatewayAnswer(
      JSON.stringify({
        status: 200,
        ok: true,
        body: { mergeable: false, mergeable_state: "dirty", head: { ref: "app-4-gate", sha: "abc1234" } },
        nextPath: null,
      }),
    );
    assert.equal(envelope?.ok, true);
    assert.equal(parsePullBody(envelope?.body)?.mergeable, false);
    assert.equal(parsePullBody(envelope?.body)?.headBranch, "app-4-gate");
    const reviews = parseReviews([
      { state: "COMMENTED", user: { login: "ada" }, submitted_at: "2026-06-01T00:00:00Z" },
      { state: "APPROVED", user: { login: "ada" }, submitted_at: "2026-06-02T00:00:00Z" },
      { state: "CHANGES_REQUESTED", user: { login: "bea" }, submitted_at: "2026-06-03T00:00:00Z" },
    ]);
    assert.deepEqual(summarizeReviews(reviews ?? [], []), {
      state: "changes-requested",
      who: ["bea"],
    });
    assert.deepEqual(summarizeReviews([], [{ name: "cy" }]), {
      state: "review-requested",
      who: ["cy"],
    });
    assert.deepEqual(
      parseCheckRuns({
        check_runs: [
          { name: "lint", status: "completed", conclusion: "failure" },
          { name: "build", status: "in_progress", conclusion: null },
          { name: "docs", status: "completed", conclusion: "success" },
        ],
      }),
      { failing: ["lint"], pending: ["build"] },
    );
  });

  it("asks GitHub only for what the host row does not already carry", () => {
    const open = pull({ checks: "failed" });
    assert.deepEqual(githubReadsNeeded(open, undefined), ["pull", "reviews", "checks"]);
    assert.deepEqual(
      githubReadsNeeded(pull({ checks: "passed" }), {
        headBranch: "app-4-gate",
        headSha: "abc1234",
        mergeable: true,
        mergeableState: "clean",
        merged: false,
        review: { state: "approved", who: ["ada"] },
        failingChecks: [],
        pendingChecks: [],
        checksNamed: true,
        reviewNamed: true,
        pullNamed: true,
      }),
      [],
    );
    assert.equal(githubReadPath(open, "reviews", null), "/repos/acme/meter/pulls/12/reviews?per_page=100");
    assert.equal(githubReadPath(pull({ host: "gitlab.com" }), "pull", null), null);
    assert.equal(githubReadPath(open, "checks", "abc1234"), "/repos/acme/meter/commits/abc1234/check-runs?per_page=100");
    const host = readUnexposedPullFacts({
      review: { state: "changes-requested", changesBy: [{ name: "ada" }] },
      mergeable: false,
      checkItems: [{ name: "lint", state: "failure" }],
    });
    assert.equal(host?.review?.state, "changes-requested");
    assert.equal(host?.reviewNamed, true);
    assert.deepEqual(host?.failingChecks, ["lint"]);
    const facts = factsFromReads({
      host,
      pullBody: { mergeable: false, head: { ref: "app-4-gate", sha: "abc1234" }, merged: false },
    });
    assert.equal(facts.review.state, "changes-requested");
    assert.equal(facts.headBranch, "app-4-gate");
    assert.deepEqual(githubReadsNeeded(open, facts), []);
  });

  it("caps reads and prefers a matched failing pull request", () => {
    const pulls = [
      pull({ number: 1, checks: "passed" }),
      pull({ number: 2, checks: "failed" }),
      pull({ number: 3, checks: "pending" }),
    ];
    const picked = pullsToRead(pulls, new Set(["github.com/acme/meter#3"]), new Map(), 2);
    assert.deepEqual(
      picked.map((item) => item.number),
      [3, 2],
    );
  });
});

describe("attention", () => {
  const issue = {
    key: "PROJ-15",
    status: "In Progress",
    assignee: "ada",
    sprint: "Sprint 4",
    fixVersions: ["1.2"],
    url: null,
  };

  it("orders failing checks, then changes, then a long review, then Jira drift", () => {
    const failing = attentionFor({
      checks: "failed",
      failingChecks: ["lint"],
      review: { state: "approved", who: ["ada"] },
      draft: false,
      merged: false,
      updatedAt: new Date(NOW).toISOString(),
      now: NOW,
      reviewWaitMs: REVIEW_WAIT_MS,
      taskStatus: "active",
      issue: null,
      doneStatuses: ["done"],
    });
    const changes = attentionFor({
      checks: "passed",
      failingChecks: [],
      review: { state: "changes-requested", who: ["bea"] },
      draft: false,
      merged: false,
      updatedAt: new Date(NOW).toISOString(),
      now: NOW,
      reviewWaitMs: REVIEW_WAIT_MS,
      taskStatus: "active",
      issue: null,
      doneStatuses: ["done"],
    });
    const waiting = attentionFor({
      checks: "passed",
      failingChecks: [],
      review: { state: "review-requested", who: ["cy"] },
      draft: false,
      merged: false,
      updatedAt: new Date(NOW - 2 * DAY).toISOString(),
      now: NOW,
      reviewWaitMs: REVIEW_WAIT_MS,
      taskStatus: "active",
      issue: null,
      doneStatuses: ["done"],
    });
    const fresh = attentionFor({
      ...waiting[0] ? {
        checks: "passed" as const,
        failingChecks: [],
        review: { state: "review-requested" as const, who: ["cy"] },
        draft: false,
        merged: false,
        updatedAt: new Date(NOW - 60 * 60 * 1000).toISOString(),
        now: NOW,
        reviewWaitMs: REVIEW_WAIT_MS,
        taskStatus: "active",
        issue: null,
        doneStatuses: ["done"],
      } : {
        checks: "passed" as const,
        failingChecks: [],
        review: { state: "review-requested" as const, who: ["cy"] },
        draft: false,
        merged: false,
        updatedAt: new Date(NOW - 60 * 60 * 1000).toISOString(),
        now: NOW,
        reviewWaitMs: REVIEW_WAIT_MS,
        taskStatus: "active",
        issue: null,
        doneStatuses: ["done"],
      },
    });
    assert.equal(fresh.length, 0);
    const drift = jiraDrift("done", true, issue, ["done", "closed"]);
    assert.deepEqual(drift, [
      "Task is done and PROJ-15 is still In Progress",
      "Pull request is merged and PROJ-15 is still In Progress",
    ]);
    assert.equal(jiraDrift("done", true, { ...issue, status: "Done" }, ["done"]).length, 0);
    assert.equal(failing[0]?.code, "failing-ci");
    assert.equal(changes[0]?.code, "changes-requested");
    assert.match(waiting[0]?.text ?? "", /for 2 days/);

    const rows = collectBridge(
      {
        projects: [{ id: "p1", name: "Meter" }],
        tasks: [
          task({ id: "quiet", key: "APP-1", title: "Quiet", branch: "quiet", status: "active" }),
          task({
            id: "jira",
            key: "APP-2",
            title: "PROJ-15 close the books",
            status: "done",
            branch: null,
            updatedAt: NOW - 3 * DAY,
          }),
          task({ id: "review", key: "APP-3", title: "Wait", branch: "wait", status: "open" }),
          task({ id: "changes", key: "APP-5", title: "Rework", branch: "rework", status: "active" }),
          task({ id: "fail", key: "APP-4", title: "Ship the gate", branch: "app-4-gate", status: "active" }),
        ],
        pulls: [
          pull({ number: 12, title: "APP-4 Ship the gate", checks: "failed", updatedAt: new Date(NOW - DAY).toISOString() }),
          pull({
            number: 20,
            label: "#20",
            title: "APP-5 Rework",
            checks: "passed",
            updatedAt: new Date(NOW - DAY).toISOString(),
          }),
          pull({
            number: 30,
            label: "#30",
            title: "APP-3 Wait",
            checks: "passed",
            updatedAt: new Date(NOW - 3 * DAY).toISOString(),
          }),
        ],
      },
      {
        now: NOW,
        issues: [issue],
        facts: new Map([
          [
            "github.com/acme/meter#12",
            factsFromReads({
              checksBody: { check_runs: [{ name: "lint", status: "completed", conclusion: "failure" }] },
              reviewsBody: [{ state: "APPROVED", user: { login: "ada" }, submitted_at: "2026-06-01T00:00:00Z" }],
              pullBody: { mergeable: false, mergeable_state: "dirty", head: { ref: "app-4-gate", sha: "abc1234" } },
            }),
          ],
          [
            "github.com/acme/meter#20",
            factsFromReads({
              reviewsBody: [
                { state: "CHANGES_REQUESTED", user: { login: "bea" }, submitted_at: "2026-06-02T00:00:00Z" },
              ],
              pullBody: { mergeable: true, head: { ref: "rework", sha: "abc1234" } },
            }),
          ],
          [
            "github.com/acme/meter#30",
            factsFromReads({
              pullBody: {
                mergeable: true,
                head: { ref: "wait", sha: "abc1234" },
                requested_reviewers: [{ login: "cy" }],
              },
              reviewsBody: [],
            }),
          ],
        ]),
      },
    );
    assert.deepEqual(
      rows.map((row) => row.key),
      ["APP-4", "APP-5", "APP-3", "APP-2", "APP-1"],
    );
    assert.equal(rows[0]?.reasons[0]?.code, "failing-ci");
    assert.equal(rows[1]?.reasons[0]?.code, "changes-requested");
    assert.equal(rows[2]?.reasons[0]?.code, "review-waiting");
    assert.equal(rows[3]?.reasons[0]?.code, "jira-out-of-sync");
    assert.equal(rows[3]?.jira?.assignee, "ada");
    assert.equal(rows[3]?.jira?.sprint, "Sprint 4");
    assert.deepEqual(rows[3]?.jira?.fixVersions, ["1.2"]);
    assert.equal(rows[4]?.score, 0);
    assert.equal(rows[4]?.jira, null);
    assert.equal(rowWord(rows[0]!), "failing");
    assert.equal(rowTone(rows[0]!), "danger");
    assert.match(rowDetail(rows[0]!), /Checks failing: lint/);
    assert.match(rowDetail(rows[0]!), /Not mergeable \(dirty\)/);
    assert.equal(rowTone(rows[2]!), "captain");
    const summary = attentionSummary(rows.filter((row) => row.score > 0).length);
    assert.deepEqual(summary, { text: "4 need you", strong: true });
    assert.deepEqual(attentionSummary(0), { text: "None need you", strong: false });
    assert.deepEqual(attentionSummary(1), { text: "1 needs you", strong: true });
  });

  it("does not treat a draft or an unread Jira key as out of sync", () => {
    const rows = collectBridge(
      {
        projects: [{ id: "p1", name: "Meter" }],
        tasks: [task({ title: "PROJ-15 draft", branch: "app-4-gate" })],
        pulls: [pull({ draft: true, checks: "pending", title: "APP-4 draft", updatedAt: new Date(NOW - 5 * DAY).toISOString() })],
      },
      {
        now: NOW,
        facts: new Map([
          [
            "github.com/acme/meter#12",
            factsFromReads({
              pullBody: {
                mergeable: null,
                head: { ref: "app-4-gate", sha: "abc1234" },
                requested_reviewers: [{ login: "cy" }],
              },
              reviewsBody: [],
            }),
          ],
        ]),
      },
    );
    assert.equal(rows[0]?.score, 0);
    assert.equal(rows[0]?.jira?.unread, true);
    assert.equal(rows[0]?.jira?.status, null);
    assert.equal(rowWord(rows[0]!), "pending");
  });

  it("opens only an https address the frame may carry", () => {
    assert.equal(isOpenableHref(href("github.com/acme/meter/pull/12")), true);
    assert.equal(isOpenableHref("javascript:alert(1)"), false);
    assert.equal(isOpenableHref(["http", "://", "github.com/acme"].join("")), false);
  });
});
