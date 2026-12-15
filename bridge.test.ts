import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assignPulls,
  attentionSummary,
  collectBridge,
  factsFromReads,
  githubReadPath,
  githubReadsNeeded,
  isOpenableHref,
  parseCheckRuns,
  parseGatewayAnswer,
  parsePullBody,
  parseReviews,
  pullsToRead,
  readUnexposedPullFacts,
  rowDetail,
  rowPress,
  rowTone,
  rowWord,
  summarizeReviews,
  type BridgePull,
  type BridgeTask,
  type PullFacts,
} from "./bridge.ts";
import { defaultSettings, setIncludeDrafts, setReviewWaitHours, setSignal, type TrackerSettings } from "./settings.ts";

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

function facts(partial: Partial<PullFacts>): PullFacts {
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
    ...partial,
  };
}

describe("matching", () => {
  it("prefers the branch, then keeps one pull request for one task", () => {
    const tasks = [
      task({ id: "a", key: "APP-4", branch: "app-4-gate" }),
      task({ id: "b", key: "APP-9", title: "Other", branch: "elsewhere" }),
    ];
    const pulls = [
      pull({ number: 12, title: "APP-4 Ship the gate" }),
      pull({ number: 13, label: "#13", title: "Unrelated" }),
    ];
    const known = new Map<string, PullFacts>([
      ["github.com/acme/meter#13", facts({ headBranch: "elsewhere", pullNamed: true })],
    ]);
    const assigned = assignPulls(tasks, pulls, known);
    assert.equal(assigned.get("a")?.number, 12);
    assert.equal(assigned.get("b")?.number, 13);
  });

  it("does not match a pull request in another repository", () => {
    const assigned = assignPulls(
      [task({ repoName: "meter" })],
      [pull({ project: "acme/other", title: "APP-4 Ship the gate" })],
      new Map(),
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
    const host = readUnexposedPullFacts({
      review: { state: "changes-requested", changesBy: [{ name: "ada" }] },
      mergeable: false,
      checkItems: [{ name: "lint", state: "failure" }],
    });
    const read = factsFromReads({
      host,
      pullBody: { mergeable: false, head: { ref: "app-4-gate", sha: "abc1234" }, merged: false },
    });
    assert.equal(read.review.state, "changes-requested");
    assert.deepEqual(githubReadsNeeded(open, read), []);
    assert.equal(githubReadPath(pull({ host: "gitlab.com" }), "pull", null), null);
  });

  it("caps reads and prefers a shown failing pull request", () => {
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

describe("ranking", () => {
  function board() {
    return {
      projects: [
        { id: "p1", name: "Meter", repoName: "meter" },
        { id: "p2", name: "Other" },
      ],
      tasks: [
        task({ id: "quiet", key: "APP-1", title: "Quiet", branch: "quiet", projectId: "p1" }),
        task({ id: "review", key: "APP-3", title: "Wait", branch: "wait", projectId: "p1" }),
        task({ id: "changes", key: "APP-5", title: "Rework", branch: "rework", projectId: "p1" }),
        task({ id: "fail", key: "APP-4", title: "Ship the gate", branch: "app-4-gate", projectId: "p1" }),
        task({ id: "other", key: "APP-8", title: "Elsewhere", branch: "else", projectId: "p2", repoName: "other" }),
        task({ id: "draft", key: "APP-7", title: "Draft work", branch: "draft-branch", projectId: "p1" }),
      ],
      pulls: [
        pull({ number: 12, title: "APP-4 Ship the gate", checks: "failed", updatedAt: new Date(NOW - DAY).toISOString() }),
        pull({ number: 20, label: "#20", title: "APP-5 Rework", checks: "passed", updatedAt: new Date(NOW - DAY).toISOString() }),
        pull({
          number: 30,
          label: "#30",
          title: "APP-3 Wait",
          checks: "passed",
          updatedAt: new Date(NOW - 3 * DAY).toISOString(),
        }),
        pull({
          number: 40,
          label: "#40",
          title: "APP-7 Draft work",
          project: "acme/meter",
          draft: true,
          checks: "failed",
          updatedAt: new Date(NOW - DAY).toISOString(),
        }),
        pull({
          number: 50,
          label: "#50",
          title: "APP-8 Elsewhere",
          project: "acme/other",
          checks: "failed",
          updatedAt: new Date(NOW - DAY).toISOString(),
        }),
        pull({
          number: 60,
          label: "#60",
          title: "Update the README",
          checks: "passed",
          updatedAt: new Date(NOW - 2 * DAY).toISOString(),
        }),
      ],
    };
  }

  function known(): Map<string, PullFacts> {
    return new Map([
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
          reviewsBody: [{ state: "CHANGES_REQUESTED", user: { login: "bea" }, submitted_at: "2026-06-02T00:00:00Z" }],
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
      [
        "github.com/acme/other#50",
        factsFromReads({
          pullBody: { mergeable: false, head: { ref: "else", sha: "abc1234" } },
          checksBody: { check_runs: [{ name: "test", status: "completed", conclusion: "failure" }] },
        }),
      ],
    ]);
  }

  function collect(settings: TrackerSettings = defaultSettings()) {
    return collectBridge(board(), { now: NOW, facts: known(), settings });
  }

  it("orders failing checks, then changes, then a long review", () => {
    const rows = collect();
    assert.deepEqual(
      rows.map((row) => row.pull.number),
      [12, 50, 20, 30, 60],
    );
    assert.equal(rows[0]?.reasons[0]?.code, "failing-ci");
    assert.equal(rows[2]?.reasons[0]?.code, "changes-requested");
    assert.equal(rows[3]?.reasons[0]?.code, "review-waiting");
    assert.equal(rows[4]?.score, 0);
    assert.match(rowDetail(rows[0]!), /Checks failing: lint/);
    assert.equal(rowWord(rows[0]!), "failing");
    assert.equal(rowTone(rows[0]!), "danger");
    assert.equal(rowTone(rows[3]!), "captain");
    assert.deepEqual(attentionSummary(rows.filter((row) => row.score > 0).length), {
      text: "4 need you",
      strong: true,
    });
  });

  it("follows a reversed rank and a disabled signal", () => {
    const reversed = collect({
      ...defaultSettings(),
      rank: ["review-waiting", "changes-requested", "failing-ci"],
    });
    assert.equal(reversed[0]?.pull.number, 30);
    assert.ok((reversed[0]?.score ?? 0) > (reversed.find((row) => row.pull.number === 12)?.score ?? 0));

    const quiet = collect(setSignal(defaultSettings(), "failing-ci", false));
    assert.equal(quiet.find((row) => row.pull.number === 12)?.score, 0);
    assert.equal(quiet.filter((row) => row.score > 0).length, 2);
  });

  it("uses the wait threshold and leaves drafts out until asked", () => {
    const fresh = collect(setReviewWaitHours(defaultSettings(), 24 * 7));
    assert.equal(fresh.find((row) => row.pull.number === 30)?.score, 0);

    const soon = collect(setReviewWaitHours(defaultSettings(), 1));
    assert.equal(soon.find((row) => row.pull.number === 30)?.reasons[0]?.code, "review-waiting");

    assert.equal(collect().some((row) => row.pull.number === 40), false);
    const attached = collectBridge(board(), {
      now: NOW,
      settings: setIncludeDrafts(defaultSettings(), true),
      facts: new Map([
        ...known(),
        [
          "github.com/acme/meter#40",
          facts({
            headBranch: "draft-branch",
            review: { state: "review-requested", who: ["ada"] },
            reviewNamed: true,
            pullNamed: true,
            checksNamed: true,
            failingChecks: ["lint"],
          }),
        ],
      ]),
    });
    const drafted = attached.find((row) => row.pull.number === 40);
    assert.equal(drafted?.task?.key, "APP-7");
    assert.equal(drafted?.reasons.some((reason) => reason.code === "review-waiting"), false);
    assert.equal(drafted?.reasons[0]?.code, "failing-ci");
  });

  it("limits the list to the selected project or repository", () => {
    const oneProject = collect({ ...defaultSettings(), projects: ["p2"], repos: null });
    assert.deepEqual(
      oneProject.map((row) => row.pull.number),
      [50],
    );
    const oneRepo = collect({ ...defaultSettings(), projects: null, repos: ["acme/other"] });
    assert.deepEqual(
      oneRepo.map((row) => row.pull.number),
      [50],
    );
  });

  // Since 1.2.0 a row is an open pull request: the list never shows a task
  // that has no open pull request, and shows a pull request that pairs with no task.
  it("lists each open pull request beside its task, and never a task on its own", () => {
    const rows = collect();
    const byNumber = new Map(rows.map((row) => [row.pull.number, row]));
    assert.equal(byNumber.get(12)?.title, "APP-4 Ship the gate");
    assert.equal(byNumber.get(12)?.task?.key, "APP-4");
    assert.match(rowDetail(byNumber.get(12)!), /Task APP-4: Ship the gate/);
    assert.equal(byNumber.get(60)?.task, null);
    assert.equal(byNumber.get(60)?.projectName, "Meter");
    assert.match(rowDetail(byNumber.get(60)!), /No task/);
    assert.equal(rows.some((row) => row.task?.key === "APP-1"), false);
  });

  // Pressing #203, a pull request with no task under Needs you, opened
  // nothing: Infinitary opens no web address from a panel. Since 1.2.1 that
  // press copies the pull request's address, and a row with a task still opens the task.
  it("copies the address of a pull request with no task, and opens the task of one that has it", () => {
    const address = href("github.com/acme/meter/pull/203");
    const rows = collectBridge(
      {
        projects: board().projects,
        tasks: [task()],
        pulls: [
          pull(),
          pull({ number: 203, label: "#203", title: "Upgrade to .NET 10.0 and update NuGet packages", url: address, checks: "failed" }),
          pull({ number: 204, label: "#204", title: "Bump the lint rules", url: "javascript:alert(1)" }),
        ],
      },
      { now: NOW },
    );
    const byNumber = new Map(rows.map((row) => [row.pull.number, row]));
    assert.deepEqual(rowPress(byNumber.get(203)!), { kind: "copy-address", address });
    assert.deepEqual(rowPress(byNumber.get(12)!), {
      kind: "open-task",
      task: { id: "t1", key: "APP-4", title: "Ship the gate", cardId: null },
    });
    assert.deepEqual(rowPress(byNumber.get(204)!), { kind: "none" });
  });

  it("keeps a pull request in its task's project, else in the project whose repository it is", () => {
    const meter = collect({ ...defaultSettings(), projects: ["p1"], repos: null });
    assert.deepEqual(
      meter.map((row) => row.pull.number),
      [12, 20, 30, 60],
    );
    const other = collect({ ...defaultSettings(), projects: ["p2"], repos: null });
    assert.equal(other.some((row) => row.pull.number === 60), false);
  });

  it("lets only the repository switches leave out a pull request no project claims", () => {
    const loose = {
      projects: board().projects,
      tasks: [],
      pulls: [pull({ number: 70, label: "#70", project: "acme/docs", title: "Fix a typo in the guide" })],
    };
    const otherProject = collectBridge(loose, { now: NOW, settings: { ...defaultSettings(), projects: ["p2"] } });
    assert.deepEqual(
      otherProject.map((row) => row.projectName),
      ["acme/docs"],
    );
    const meterRepo = collectBridge(loose, { now: NOW, settings: { ...defaultSettings(), repos: ["acme/meter"] } });
    assert.equal(meterRepo.length, 0);
  });

  it("opens only an https address the frame may carry", () => {
    assert.equal(isOpenableHref(href("github.com/acme/meter/pull/12")), true);
    assert.equal(isOpenableHref("javascript:alert(1)"), false);
  });
});
