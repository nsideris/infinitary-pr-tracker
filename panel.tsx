import type { PanelForgeChange, PanelProps, PanelTaskBoard, PanelTaskRow } from "@infinitary/contracts";
import { Button, Disclosure, Empty, Input, MicroLabel, Row } from "@infinitary/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  collectBridge,
  compileKeyPattern,
  DEFAULT_KEY_PATTERN,
  factsFromReads,
  githubReadPath,
  githubReadsNeeded,
  isOpenableHref,
  needsAttention,
  attentionSummary,
  parseGatewayAnswer,
  pullsToRead,
  readUnexposedPullFacts,
  rowDetail,
  rowTone,
  rowWord,
  type BridgePull,
  type BridgeRow,
  type BridgeTask,
  type PullFacts,
} from "./bridge";

const PATTERN_KEY = "keyPattern";

/**
 * A tap opens the task the way a Tasks row does. A waiting card comes
 * forward first (`point.showCard`); otherwise `point.openTask`.
 */
async function openRow(point: PanelProps["point"], row: BridgeRow): Promise<void> {
  if (row.cardId) {
    const shown = await point.showCard(row.cardId);
    if (shown) return;
  }
  await point.openTask(row.taskId);
}

function adaptTask(task: PanelTaskRow): BridgeTask {
  return {
    id: task.id,
    key: task.key,
    projectId: task.projectId,
    title: task.title,
    status: task.status,
    updatedAt: task.updatedAt,
    createdAt: task.createdAt,
    branch: task.repo?.branch ?? null,
    repoName: task.repo?.name ?? null,
    tags: (task.tags ?? []).map((tag) => tag.name),
    waitingCardId: task.waitingCardId,
  };
}

function adaptPull(change: PanelForgeChange): { pull: BridgePull; hostFacts: Partial<PullFacts> | null } {
  const pull: BridgePull = {
    host: change.host,
    project: change.project,
    number: change.number,
    label: change.label?.trim() || `#${change.number}`,
    title: change.title,
    url: change.url,
    draft: change.draft,
    checks: change.checks,
    updatedAt: change.updatedAt,
  };
  return { pull, hostFacts: readUnexposedPullFacts(change) };
}

function shaOf(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const sha = (body as { head?: { sha?: unknown } }).head?.sha;
  return typeof sha === "string" ? sha : null;
}

function toneLabel(row: BridgeRow): string {
  const tone = rowTone(row);
  if (tone === "danger") return "Checks failing";
  if (tone === "warn") return row.reasons[0]?.code === "jira-out-of-sync" ? "Jira out of sync" : "Changes requested";
  if (tone === "captain") return "Waiting on review";
  if (tone === "busy") return "Checks pending";
  if (tone === "ok") return "Checks passed";
  return "Nothing waiting";
}

function LinkText({ href, label }: { href: string; label: string }) {
  if (!isOpenableHref(href)) return <span>{label}</span>;
  return (
    <a
      href={href}
      style={{
        fontFamily: "var(--font-mono)",
        fontSize: "var(--text-xs)",
        color: "var(--fg-2)",
      }}
    >
      {label}
    </a>
  );
}

export default function Panel({ reads, rail, point, asks, view, store, integrations }: PanelProps) {
  const [board, setBoard] = useState<PanelTaskBoard | null>(null);
  const [changes, setChanges] = useState<PanelForgeChange[] | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [reachable, setReachable] = useState(true);
  const [pattern, setPattern] = useState(DEFAULT_KEY_PATTERN);
  const [draftPattern, setDraftPattern] = useState(DEFAULT_KEY_PATTERN);
  const [patternNote, setPatternNote] = useState<string | null>(null);
  const [pieces, setPieces] = useState<
    Record<string, { pullBody?: unknown; reviewsBody?: unknown; checksBody?: unknown }>
  >({});
  const [githubNote, setGithubNote] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const integrationsRef = useRef(integrations);
  integrationsRef.current = integrations;

  useEffect(() => reads.subscribe("tasks.board", (next) => {
    setBoard(next);
  }), [reads]);

  useEffect(() => reads.subscribe("forge.changes", (next) => {
    setChanges(next.changes);
    setSignedIn(next.signedIn);
    setReachable(next.reachable);
  }), [reads]);

  useEffect(() => {
    let gone = false;
    void store.get(PATTERN_KEY).then((value) => {
      if (gone || typeof value !== "string") return;
      const compiled = compileKeyPattern(value);
      setPattern(compiled.source);
      setDraftPattern(value.trim() || compiled.source);
      setPatternNote(compiled.usedDefault ? "That pattern was unusable. The ABC-123 pattern is in use." : null);
    });
    return () => {
      gone = true;
    };
  }, [store]);

  const adapted = useMemo(() => {
    if (!board || !changes) return null;
    const host = new Map<string, Partial<PullFacts> | null>();
    const pulls = changes.map((change) => {
      const adaptedPull = adaptPull(change);
      host.set(`${adaptedPull.pull.host.toLowerCase()}/${adaptedPull.pull.project}#${adaptedPull.pull.number}`, adaptedPull.hostFacts);
      return adaptedPull.pull;
    });
    return {
      projects: board.projects.map((project) => ({ id: project.id, name: project.name })),
      tasks: board.tasks.map(adaptTask),
      pulls,
      host,
    };
  }, [board, changes]);

  const facts = useMemo(() => {
    const map = new Map<string, PullFacts>();
    if (!adapted) return map;
    for (const pull of adapted.pulls) {
      const id = `${pull.host.toLowerCase()}/${pull.project}#${pull.number}`;
      map.set(
        id,
        factsFromReads({
          host: adapted.host.get(id) ?? null,
          ...pieces[id],
        }),
      );
    }
    return map;
  }, [adapted, pieces]);

  const rows = useMemo(
    () => (adapted ? collectBridge(adapted, { pattern, facts }) : null),
    [adapted, pattern, facts],
  );
  const attention = useMemo(() => (rows ? needsAttention(rows) : []), [rows]);

  useEffect(() => {
    if (!rail) return;
    if (!rows) {
      rail.summarize(null);
      rail.refuse("open-next", "The board has not arrived");
      return;
    }
    const summary = attentionSummary(attention.length);
    rail.summarize([{ text: summary.text, strong: summary.strong }]);
    rail.refuse("open-next", rows.length === 0 ? "No live task" : null);
  }, [rail, rows, attention.length]);

  useEffect(() => asks.subscribe((button) => {
    if (!rows) return;
    const next = attention[0] ?? rows[0];
    if (button === "open-next" && next) void openRow(point, next);
  }), [asks, point, rows, attention]);

  const readKey = useMemo(() => {
    if (!adapted) return "";
    return adapted.pulls
      .map((pull) => `${pull.host}/${pull.project}#${pull.number}@${pull.updatedAt ?? ""}:${pull.checks}`)
      .join("|");
  }, [adapted]);

  useEffect(() => {
    if (!adapted) return;
    const matched = new Set(
      (rows ?? []).flatMap((row) => (row.pull ? [row.pull.id] : [])),
    );
    const wanted = pullsToRead(adapted.pulls, matched, facts);
    if (wanted.length === 0) return;
    let gone = false;
    void (async () => {
      for (const pull of wanted) {
        if (gone) return;
        const id = `${pull.host.toLowerCase()}/${pull.project}#${pull.number}`;
        const current = facts.get(id);
        const readsNeeded = githubReadsNeeded(pull, current);
        const bodies: { pullBody?: unknown; reviewsBody?: unknown; checksBody?: unknown } = {};
        let sha = current?.headSha ?? null;
        let blocked = false;
        try {
          for (const read of readsNeeded) {
            const path = githubReadPath(pull, read, sha);
            if (!path) continue;
            const answer = await integrationsRef.current.call("github", "read", { path });
            if (gone) return;
            if (answer.refused) {
              blocked = true;
              break;
            }
            const parsed = parseGatewayAnswer(answer.text);
            if (!parsed?.ok) continue;
            if (read === "pull") {
              bodies.pullBody = parsed.body;
              sha = shaOf(parsed.body) ?? sha;
            } else if (read === "reviews") bodies.reviewsBody = parsed.body;
            else bodies.checksBody = parsed.body;
          }
        } catch {
          if (!gone) setGithubNote("Review and check names wait on the GitHub read.");
          return;
        }
        if (blocked) {
          if (bodies.pullBody !== undefined || bodies.reviewsBody !== undefined || bodies.checksBody !== undefined) {
            setPieces((prev) => ({ ...prev, [id]: { ...prev[id], ...bodies } }));
          }
          setGithubNote("Review and check names wait on the GitHub read.");
          return;
        }
        if (bodies.pullBody !== undefined || bodies.reviewsBody !== undefined || bodies.checksBody !== undefined) {
          setPieces((prev) => ({ ...prev, [id]: { ...prev[id], ...bodies } }));
          setGithubNote(null);
        }
      }
    })();
    return () => {
      gone = true;
    };
    // The facts map is derived from pieces. Retry and the pull list start a pass.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readKey, retry]);

  const savePattern = () => {
    const compiled = compileKeyPattern(draftPattern);
    setPattern(compiled.source);
    setPatternNote(
      compiled.usedDefault
        ? "That pattern was unusable. The ABC-123 pattern is in use."
        : compiled.source === DEFAULT_KEY_PATTERN
          ? null
          : "Using your pattern.",
    );
    void store.set(PATTERN_KEY, compiled.usedDefault ? DEFAULT_KEY_PATTERN : compiled.source);
  };

  if (!rows || !adapted) return <Empty>Reading the board</Empty>;

  const openNext = attention[0] ?? rows[0];

  return (
    <div>
      <MicroLabel count={attention.length}>Needs you</MicroLabel>
      {signedIn === false ? <Empty>No GitHub sign-in. Open pull requests stay empty until you sign in.</Empty> : null}
      {signedIn !== false && !reachable ? (
        <Empty>A host could not be read. Open pull requests stay empty until it can.</Empty>
      ) : null}
      {rows.some((row) => row.jira) ? (
        <Empty>Jira keys are matched here. Status, assignee, and sprint are not read: Infinitary has no Jira connection.</Empty>
      ) : null}
      {githubNote ? <Empty>{githubNote}</Empty> : null}
      {rows.length === 0 ? (
        <Empty>No live task</Empty>
      ) : (
        rows.map((row) => (
          <div key={row.taskId}>
            <Row
              title={row.title}
              tone={rowTone(row)}
              toneLabel={toneLabel(row)}
              word={rowWord(row)}
              trailing={row.key}
              selected={view.shownTaskId === row.taskId}
              rest={rowDetail(row)}
              ariaLabel={`${row.key}. ${row.title}. ${rowDetail(row)}`}
              onClick={() => {
                void openRow(point, row);
              }}
            />
            {row.pull || row.jira ? (
              <div style={{ display: "flex", gap: 12, padding: "0 6px 4px 20px" }}>
                {row.pull ? <LinkText href={row.pull.url} label={row.pull.label} /> : null}
                {row.jira?.url ? <LinkText href={row.jira.url} label={row.jira.key} /> : null}
                {row.jira && !row.jira.url ? (
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--fg-3)" }}>
                    {row.jira.key}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        ))
      )}
      {githubNote ? (
        <Button variant="secondary" size="sm" onClick={() => setRetry((value) => value + 1)}>
          Read GitHub again
        </Button>
      ) : null}
      <Disclosure label="Key pattern">
        <Input
          mono
          size="md"
          value={draftPattern}
          aria-label="Jira key pattern"
          onChange={(event) => setDraftPattern(event.target.value)}
          onSend={savePattern}
        />
        <Button variant="secondary" size="sm" onClick={savePattern}>
          Use pattern
        </Button>
        {patternNote ? <Empty>{patternNote}</Empty> : null}
      </Disclosure>
      {openNext ? (
        <Button variant="ghost" size="sm" onClick={() => void openRow(point, openNext)}>
          Open next
        </Button>
      ) : null}
    </div>
  );
}
