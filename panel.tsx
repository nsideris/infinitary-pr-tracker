import type { PanelForgeChange, PanelProps, PanelTaskBoard, PanelTaskRow } from "@infinitary/contracts";
import { Button, Empty, IconButton, Input, MicroLabel, Row, Switch } from "@infinitary/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  collectBridge,
  factsFromReads,
  githubReadPath,
  githubReadsNeeded,
  needsAttention,
  attentionSummary,
  parseGatewayAnswer,
  pullsInScope,
  pullsToRead,
  readUnexposedPullFacts,
  rowDetail,
  rowPress,
  rowTone,
  rowWord,
  type BridgePull,
  type BridgeRow,
  type BridgeTask,
  type PullFacts,
} from "./bridge.ts";
import {
  SIGNAL_LABEL,
  SETTINGS_KEY,
  coversAll,
  defaultSettings,
  moveSignal,
  parseSettings,
  scopeOn,
  setCoverAll,
  setIncludeDrafts,
  setReviewWaitHours,
  setSignal,
  settingsChanged,
  toggleScope,
  toStore,
  type ScopeChoice,
  type TrackerSettings,
} from "./settings.ts";

/**
 * A tap opens the row's task the way a Tasks row does. A waiting card comes
 * forward first (`point.showCard`); otherwise `point.openTask`. A row with no
 * task has nothing in the app to open: a tap copies its address (`rowPress`).
 */
async function openRow(point: PanelProps["point"], row: BridgeRow): Promise<void> {
  const task = row.task;
  if (!task) return;
  if (task.cardId) {
    const shown = await point.showCard(task.cardId);
    if (shown) return;
  }
  await point.openTask(task.id);
}

/** The row "Open next" opens: the first that needs you and has a task, else the first with a task. */
function nextToOpen(rows: readonly BridgeRow[], attention: readonly BridgeRow[]): BridgeRow | undefined {
  return attention.find((row) => row.task) ?? rows.find((row) => row.task);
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
  if (tone === "warn") return "Changes requested";
  if (tone === "captain") return "Waiting on review";
  if (tone === "busy") return "Checks pending";
  if (tone === "ok") return "Checks passed";
  return "Nothing waiting";
}

/**
 * Puts an address on the clipboard, from the captain's own press. The app
 * lets only its own window write the clipboard through `navigator.clipboard`,
 * so this copies as the app's frame bridge does, with `execCommand("copy")`,
 * which needs the press's user activation. The `copy` listener puts the
 * address in place of a selection.
 */
function copyAddress(address: string): boolean {
  let carried = false;
  const carry = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", address);
    event.preventDefault();
    carried = true;
  };
  document.addEventListener("copy", carry, true);
  try {
    return document.execCommand("copy") && carried;
  } catch {
    return false;
  } finally {
    document.removeEventListener("copy", carry, true);
  }
}

/** How long a row says it copied its address, in milliseconds. */
const COPIED_SHOWN_MS = 4000;

const PRESS_TO_COPY = "Press to copy its address";

function Gear() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
    </svg>
  );
}

function scopeChoices(board: PanelTaskBoard, changes: PanelForgeChange[]): ScopeChoice[] {
  const projects: ScopeChoice[] = board.projects.map((project) => ({
    kind: "project",
    id: project.id,
    label: project.repo?.name ? `${project.name} (${project.repo.name})` : project.name,
  }));
  const repos: ScopeChoice[] = [];
  const seen = new Set<string>();
  const addRepo = (id: string) => {
    const key = id.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    repos.push({ kind: "repo", id, label: id });
  };
  for (const task of board.tasks) {
    if (task.repo?.name) addRepo(task.repo.name);
  }
  for (const change of changes) addRepo(change.project);
  return [...projects, ...repos];
}

function SettingsView({
  settings,
  visible,
  onChange,
  onClose,
}: {
  settings: TrackerSettings;
  visible: ScopeChoice[];
  onChange: (next: TrackerSettings) => void;
  onClose: () => void;
}) {
  const projects = visible.filter((choice) => choice.kind === "project");
  const repos = visible.filter((choice) => choice.kind === "repo");
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <MicroLabel>Settings</MicroLabel>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
      <MicroLabel>Needs you</MicroLabel>
      {settings.rank.map((signal) => (
        <Switch
          key={signal}
          label={SIGNAL_LABEL[signal]}
          checked={settings.signals[signal]}
          onChange={(on) => onChange(setSignal(settings, signal, on))}
        />
      ))}
      <MicroLabel>Review wait, hours</MicroLabel>
      <Input
        mono
        type="number"
        aria-label="Review wait in hours"
        value={String(settings.reviewWaitHours)}
        onChange={(event) => {
          const hours = Number(event.target.value);
          if (Number.isFinite(hours)) onChange(setReviewWaitHours(settings, hours));
        }}
      />
      <MicroLabel>Rank</MicroLabel>
      {settings.rank.map((signal, index) => (
        <div key={signal} style={{ display: "flex", alignItems: "center", gap: 8, padding: "2px 6px" }}>
          <span style={{ flex: 1, fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>{SIGNAL_LABEL[signal]}</span>
          <Button
            variant="ghost"
            size="sm"
            off={index === 0}
            note={index === 0 ? "Already first" : "Move up"}
            onClick={() => onChange(moveSignal(settings, signal, -1))}
          >
            Up
          </Button>
          <Button
            variant="ghost"
            size="sm"
            off={index === settings.rank.length - 1}
            note={index === settings.rank.length - 1 ? "Already last" : "Move down"}
            onClick={() => onChange(moveSignal(settings, signal, 1))}
          >
            Down
          </Button>
        </div>
      ))}
      <MicroLabel>Coverage</MicroLabel>
      <Switch
        label="All projects and repositories"
        checked={coversAll(settings)}
        onChange={(on) => onChange(setCoverAll(settings, on, visible))}
      />
      {coversAll(settings) ? null : (
        <div>
          {projects.map((choice) => (
            <Switch
              key={`project-${choice.id}`}
              label={choice.label}
              checked={scopeOn(settings, choice)}
              onChange={(on) => onChange(toggleScope(settings, choice, on, visible))}
            />
          ))}
          {repos.map((choice) => (
            <Switch
              key={`repo-${choice.id}`}
              label={choice.label}
              checked={scopeOn(settings, choice)}
              onChange={(on) => onChange(toggleScope(settings, choice, on, visible))}
            />
          ))}
          {visible.length === 0 ? <Empty>No project is on the board yet</Empty> : null}
        </div>
      )}
      <Switch
        label="Include draft pull requests"
        checked={settings.includeDrafts}
        onChange={(on) => onChange(setIncludeDrafts(settings, on))}
      />
      <Button variant="secondary" size="sm" onClick={() => onChange(defaultSettings())}>
        Reset to defaults
      </Button>
    </div>
  );
}

export default function Panel({ reads, rail, point, asks, view, store, integrations }: PanelProps) {
  const [board, setBoard] = useState<PanelTaskBoard | null>(null);
  const [changes, setChanges] = useState<PanelForgeChange[] | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [reachable, setReachable] = useState(true);
  const [settings, setSettings] = useState<TrackerSettings>(defaultSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pieces, setPieces] = useState<
    Record<string, { pullBody?: unknown; reviewsBody?: unknown; checksBody?: unknown }>
  >({});
  const [githubNote, setGithubNote] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [copied, setCopied] = useState<{ id: string; ok: boolean } | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showCopied = (id: string, ok: boolean) => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    setCopied({ id, ok });
    copiedTimer.current = setTimeout(() => setCopied(null), COPIED_SHOWN_MS);
  };
  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );
  const integrationsRef = useRef(integrations);
  integrationsRef.current = integrations;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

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
    void store.get(SETTINGS_KEY).then((value) => {
      if (gone) return;
      const parsed = parseSettings(value);
      setSettings(parsed);
      if (settingsChanged(value, parsed)) void store.set(SETTINGS_KEY, toStore(parsed));
    });
    return () => {
      gone = true;
    };
  }, [store]);

  const save = (next: TrackerSettings) => {
    const parsed = parseSettings(next);
    setSettings(parsed);
    void store.set(SETTINGS_KEY, toStore(parsed));
  };

  const adapted = useMemo(() => {
    if (!board || !changes) return null;
    const host = new Map<string, Partial<PullFacts> | null>();
    const pulls = changes.map((change) => {
      const adaptedPull = adaptPull(change);
      host.set(
        `${adaptedPull.pull.host.toLowerCase()}/${adaptedPull.pull.project}#${adaptedPull.pull.number}`,
        adaptedPull.hostFacts,
      );
      return adaptedPull.pull;
    });
    return {
      projects: board.projects.map((project) => ({
        id: project.id,
        name: project.name,
        repoName: project.repo?.name ?? null,
      })),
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
      map.set(id, factsFromReads({ host: adapted.host.get(id) ?? null, ...pieces[id] }));
    }
    return map;
  }, [adapted, pieces]);

  const rows = useMemo(
    () => (adapted ? collectBridge(adapted, { settings, facts }) : null),
    [adapted, settings, facts],
  );
  const attention = useMemo(() => (rows ? needsAttention(rows) : []), [rows]);
  const visible = useMemo(
    () => (board && changes ? scopeChoices(board, changes) : []),
    [board, changes],
  );

  useEffect(() => {
    if (!rail) return;
    if (!rows) {
      rail.summarize(null);
      rail.refuse("open-next", "The board has not arrived");
      return;
    }
    const summary = attentionSummary(attention.length);
    rail.summarize([{ text: summary.text, strong: summary.strong }]);
    rail.refuse(
      "open-next",
      rows.length === 0
        ? "No pull request in view"
        : nextToOpen(rows, attention)
          ? null
          : "No pull request in view has a task to open",
    );
  }, [rail, rows, attention]);

  useEffect(() => asks.subscribe((button) => {
    if (!rows) return;
    const next = nextToOpen(rows, attention);
    if (button === "open-next" && next) void openRow(point, next);
  }), [asks, point, rows, attention]);

  const readKey = useMemo(() => {
    if (!adapted) return "";
    const pulls = pullsInScope(adapted.pulls, settings);
    return pulls
      .map((pull) => `${pull.host}/${pull.project}#${pull.number}@${pull.updatedAt ?? ""}:${pull.checks}:${pull.draft}`)
      .join("|");
  }, [adapted, settings]);

  useEffect(() => {
    if (!adapted) return;
    const currentSettings = settingsRef.current;
    const pulls = pullsInScope(adapted.pulls, currentSettings);
    const shown = new Set((rows ?? []).map((row) => row.id));
    const wanted = pullsToRead(pulls, shown, facts);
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
  }, [readKey, retry, adapted, facts, rows]);

  if (!rows || !adapted || !board || !changes) return <Empty>Reading the board</Empty>;

  if (settingsOpen) {
    return <SettingsView settings={settings} visible={visible} onChange={save} onClose={() => setSettingsOpen(false)} />;
  }

  const openNext = nextToOpen(rows, attention);

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <MicroLabel count={attention.length}>Needs you</MicroLabel>
        <IconButton label="Settings" onClick={() => setSettingsOpen(true)}>
          <Gear />
        </IconButton>
      </div>
      {signedIn === false ? <Empty>No GitHub sign-in. Open pull requests stay empty until you sign in.</Empty> : null}
      {signedIn !== false && !reachable ? (
        <Empty>A host could not be read. Open pull requests stay empty until it can.</Empty>
      ) : null}
      {githubNote ? <Empty>{githubNote}</Empty> : null}
      {rows.length === 0 ? (
        <Empty>No pull request in view</Empty>
      ) : (
        rows.map((row) => {
          const press = rowPress(row);
          const detail = press.kind === "copy-address" ? `${rowDetail(row)}. ${PRESS_TO_COPY}` : rowDetail(row);
          const copy = copied?.id === row.id ? copied : null;
          return (
            <div key={row.id}>
              <Row
                title={row.title}
                tone={rowTone(row)}
                toneLabel={toneLabel(row)}
                word={rowWord(row)}
                trailing={row.task ? row.task.key : copy ? (copy.ok ? "Copied" : "Not copied") : undefined}
                selected={row.task ? view.shownTaskId === row.task.id : false}
                rest={detail}
                ariaLabel={`${row.pull.label}. ${row.title}. ${detail}`}
                onClick={
                  press.kind === "open-task"
                    ? () => {
                        void openRow(point, row);
                      }
                    : press.kind === "copy-address"
                      ? () => showCopied(row.id, copyAddress(press.address))
                      : undefined
                }
              />
              <div style={{ display: "flex", gap: 12, padding: "0 6px 4px 20px" }}>
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: "var(--text-xs)",
                    color: "var(--fg-2)",
                    overflowWrap: "anywhere",
                    userSelect: "text",
                  }}
                >
                  {copy && !copy.ok ? row.pull.url : row.pull.label}
                </span>
              </div>
            </div>
          );
        })
      )}
      {githubNote ? (
        <Button variant="secondary" size="sm" onClick={() => setRetry((value) => value + 1)}>
          Read GitHub again
        </Button>
      ) : null}
      {openNext ? (
        <Button variant="ghost" size="sm" onClick={() => void openRow(point, openNext)}>
          Open next
        </Button>
      ) : null}
    </div>
  );
}
