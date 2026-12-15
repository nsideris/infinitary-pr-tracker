# GitHub & Jira Bridge

Live tasks from every project, in one list, with the pull request and the checks that need a person, and the Jira key written on the task. Failing checks come first, then a review that asked for changes, then a review that has been waiting, then a Jira status that disagrees with the task when that status is already in hand.

This repository is a panel in the same shape as [Decision Queue](https://github.com/nsideris/infinitary-decision-queue) and [Daydream](https://github.com/albertc71/daydream-panel): `manifest.json`, `panel.tsx`, and the files beside them. Infinitary compiles it. There is no stylesheet of its own. The list is `MicroLabel`, `Row`, `Empty`, `Button`, `Input`, and `Disclosure` from `@infinitary/ui`.

## Add it to Infinitary

Connect GitHub in Infinitary before you add the panel, so `forge.changes` has your open pull requests and the panel's read can run. Jira cannot be connected: the integrations catalog has no Jira kind. The panel still matches Jira keys. It does not read an issue's status. See [INSTALL.md](INSTALL.md).

Ask Infinitary to add the panel from this repository's git address:

> Add the panel from https://github.com/nsideris/infinitary-github-jira-bridge

Infinitary fetches the files, checks them, and asks you once before it adds the panel. To pin a release, add its tag to the address, such as `#v1.0.0`.

The panel id is the repository name, `infinitary-github-jira-bridge`. The manifest's `name` is the maker shown under the title.

A root `runbook.json` is not in this repository. Infinitary treats a tree that has one as guidance rather than as a panel, so the files here would not be compiled as a panel.

## Update it

Ask Infinitary to add the panel again from the same address, with the newer tag if you pin one. A version that asks for the same permissions as the one you have replaces it straight away. One whose permissions differ shows you what changed and waits for your yes.

## Remove it

Ask Infinitary to remove the panel by its id: "remove my panel infinitary-github-jira-bridge".

## What it does

- **One list, every project.** Every live task (`open` or `active`) is a row. A `done` task is a row only when it has a matched open pull request or a Jira key, so a finished task can still show a Jira drift. `dropped` stays out. The board is `tasks.board` with no project focus: the window's project pill is not applied. Closed rows the board leaves out stay out; recently closed rows the board includes are considered.
- **The host's pull request, not a second copy.** `forge.changes` is the captain's open pull requests: number, label, title, page, draft, and the checks rollup (`passed`, `failed`, `pending`, `none`). That rollup is the same kind of reading the task card's checks cell summarizes. The panel joins a pull request to a task. It does not list pull requests again from GitHub.
- **What the task card does not give you across tasks.** The task card already shows one task's pull request number, as a link, and the checks that failed, on the fact strip beside the model (`docs/forge.md`, the fact strip). This panel is the cross-task attention list: which rows are failing, waiting on review, or out of step with Jira, from every project, with a count while the panel is collapsed.
- **Review, mergeability, and check names.** `PanelForgeChange` does not carry those. The host's review fact (`PullReview`) is read inside the forge with GraphQL, and a panel's GitHub integration cannot call GraphQL. For a github.com pull request, the panel calls the GitHub integration's `read` action: the pull request (head branch, mergeable), its reviews, and, only when the host rollup is `failed` or `pending`, the check runs' names. If the row already carries a review, mergeable, or check names, those reads are skipped.
- **A Jira key, not a Jira issue.** Keys are read from the task title, its tags, its branch, and the pull request title. The task's own key is not a Jira key. Status, assignee, sprint, and fix version render when a caller passes an issue snapshot into `collectBridge`. The panel has no snapshot to pass.
- **A count while collapsed.** The header says `1 needs you`, `4 need you`, or `None need you`. The count is strong when it is not zero. Until the board and the pull requests have both arrived, the header says nothing, because an unknown count is not zero.
- **Open the task.** A tap calls `point.showCard` when the row has a `waitingCardId`, then `point.openTask`, the same path Decision Queue uses. The pull request's label is an `a[href]` beside the row. A frame opens that address through the host (`docs/ui-plugins.md`, "A frame's links"). The panel never calls the network itself.

The panel never writes to GitHub or anywhere else. The manifest names GitHub's `read` action only.

## What you see

No screenshot is included. The panel is drawn by Infinitary, and this repository was not opened inside the app.

Collapsed, the host header keeps the title and replaces the quiet summary with the attention count. Expanded, the body is a `Needs you` label with that count, then one row per task: a dot, the task title, one word when there is something to notice (`failing`, `changes`, `review`, `jira`, or `pending`), and the task key in mono. Resting on a row reads the project, the pull request, the review, mergeability, the check names, and the Jira key. The pull request label under the row is the link. A Jira key with no page is text. An empty board is one line, "No live task".

When GitHub is not signed in, one line says so and the pull requests stay empty. That is `forge.changes` with `signedIn: false`, not a failure. When a host could not be read, one line says the rows are empty until it can.

When any row has a Jira key, one line says the key is matched here and the status is not read, because Infinitary has no Jira connection.

Under the list, `Key pattern` is closed until you open it. The field is the regular expression, and Use pattern stores it. `Open next` opens the first row that needs you, or the first row if none does. The same command is in command search.

## Ranking

A row needs you when any of these hold. The first match outranks the later ones. The score is the weight of the strongest reason, not a sum.

```
failing checks         400
changes requested      300
review waiting         200
Jira out of sync       100
```

Equal scores break by the pull request's `updatedAt` ascending, then by task key. Older first. A row with no pull request uses the task's `updatedAt`.

- **Failing checks.** The host rollup is `failed`, or a check-run name was read as failed, and the rollup is not `passed`. Pending checks are shown (`pending`) and do not by themselves need you.
- **Changes requested.** The newest opinionated REST review for a person is `CHANGES_REQUESTED`. A draft still counts. A merged pull request does not.
- **Review waiting.** Someone is still in `requested_reviewers` or `requested_teams`, the pull request is not a draft and not merged, and `updatedAt` is at least 24 hours ago. Twenty-four hours is this panel's meaning of "for long". It is not a host threshold. A review requested an hour ago is shown and does not need you yet.
- **Jira out of sync.** Only when an issue snapshot was supplied, and its status is not in the done list (`done`, `closed`, `resolved`, `complete`, compared without case). The task is `done` and the issue is not, or the pull request is merged and the issue is not. An unread key is not out of sync. The running panel supplies no snapshot, so this reason stays off until something passes issues into `collectBridge`.

`bridge.ts` is that function. `bridge.test.ts` locks it.

## How a pull request is chosen

A task keeps at most one open pull request, and a pull request is used once. The higher score wins. Ties break by pull request number, then task id.

The task's repository must be the pull request's project, or the project's last segment, when the task has a repository. Then:

```
same head branch as the task's branch     100
task key in the pull request title         80
Jira key from the task in that title       70
pull request number or label in the title  60
```

The head branch comes from the host row when the row carries it, otherwise from the GitHub pull request read. Until that read lands, a match can still come from the title or the number.

GitLab and other hosts in `forge.changes` are shown from the host rollup only. The GitHub `read` action speaks GitHub REST, so it is not called for them.

## What GitHub is asked to read

At most eight pull requests per refresh (`GITHUB_READ_CAP`). A matched pull request with failing checks comes before a pending one, and those come before an unmatched pull request whose head branch might join it to a task. Each one may be three reads: the pull request, its reviews, and its check runs. Check runs are asked only when the host rollup is `failed` or `pending` and the row did not already name the checks.

The answer is the gateway envelope `{ status, ok, body, nextPath }`. This panel does not follow `nextPath`; one page of 100 reviews or check runs is the page it reads.

GitHub's `read` starts at Asks you until you choose Always allow, like every other read (`docs/integrations.md`). While that card is up, later reads wait on it, and the panel says so, with Read GitHub again. The panel does not declare `write`.

The REST summary is not the host's `reviewDecision`. GraphQL is how the forge reads that, and the integration refuses GraphQL. `approved` here means a person's newest opinionated review is `APPROVED` and nobody is still requested. `changes requested` means a newest opinion is `CHANGES_REQUESTED`. `review requested` means the pull request still names reviewers. That can differ from a branch rule that requires a review from no named person.

## Jira keys

The default pattern is `[A-Z][A-Z0-9]+-\d+`, so `PROJ-15` matches and `proj-15` does not. A key stuck to a letter or digit on either side does not match. The task's own key is removed, because an Infinitary key has the same shape. Another task's key in a title is not removed: the board does not say which keys are Jira. Narrow the pattern when your project keys would be caught, for example `PROJ-\d+`.

An unusable pattern (it does not compile, it is longer than 80 characters, or it nests a repeat) is ignored and the default stays. The pattern is kept in the panel's store under `keyPattern`.

## Checks

Infinitary compiles `panel.tsx` and the files it imports. This repository checks the pure functions and the same refusals the panel lint makes:

```
npm run check
```

That runs the lint, then `bridge.test.ts`.

## Files

`panel.tsx` is the entry. `bridge.ts` matches keys, joins pull requests, and ranks rows. `manifest.json` names the panel, its maker, its version, the `tasks.board` and `forge.changes` reads, the GitHub `read` action and why, and one command. There is no `server.ts`. An added panel is not allowed to run one. `package.json` sets `"license": "MIT"`. The panel manifest does not: Infinitary's manifest schema is strict and has no license field, so a license key there would refuse the panel.

## License

[MIT](LICENSE). Copyright 2026 Nikos Sideris.

## What this was built from

`docs/panels.md` is not the document this panel follows. It follows `docs/personal-panels.md`, `docs/ui-plugins.md` (a panel's cards, pointing, the collapsed header, and a frame's links), `docs/integrations.md` ("How a panel reaches them"), `primitives/live-reads.md`, `docs/task-record.md`, and `docs/forge.md` (the change record, the checks cell, and the task card fact strip). The integration kinds are the catalog in `src/shared/integrations.ts`. Daydream supplied the repository shape. Decision Queue supplied the list, the header count, and `point.showCard` then `point.openTask`.

### Grounded

- `tasks.board` and `forge.changes` are panel reads (`PANEL_READ_NAMES`).
- `PanelForgeChange` is the open pull request the panel may render: host, project, number, label, title, url, draft, checks rollup, `updatedAt`.
- `PanelTaskRow` carries the title, tags, branch, repository name, status, and `waitingCardId`.
- GitHub's integration id is `github`. Its panel actions are `read` and `write`. This panel declares `read` only. The input is `{ path, method?: "GET" | "HEAD" }`.
- A frame link is an `a[href]` the host opens. `https` is allowed (`isSafeCardHref`).
- Kinds a connection can be: GitHub, GitLab, GitHub Enterprise, Bitbucket, Google, an MCP server, Infinitary Inbox, and the development stand-in.

### Assumed, and marked as such

- Twenty-four hours is "waiting on review for long".
- The done statuses are `done`, `closed`, `resolved`, and `complete`.
- REST reviews stand in for the host's GraphQL `reviewDecision`, which a panel cannot call.
- Check-run names stand in for the check snapshot the task card uses, because that snapshot is not on `PanelForgeChange`. Names the row already carries are used instead and GitHub is not asked.
- A merged pull request is not in `forge.changes` (open pull requests only). "Pull request is merged and the issue is still open" is ranked when a caller sets `merged` on the facts. The running panel does not infer a merge from a missing open pull request.
- Jira status, assignee, sprint, fix version, and a Jira page are not read. There is no Jira action to declare. The key match and the drift rule are tested so a later snapshot can fill them without inventing an API.
