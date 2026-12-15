# PR Tracker

Live tasks from every project, in one list, next to the open pull request Infinitary already tracks. Failing checks, a review that asked for changes, and a review that has been waiting come first. The collapsed header counts how many need you, using the signals and the coverage you set in the panel.

This repository is a panel in the same shape as [Decision Queue](https://github.com/nsideris/infinitary-decision-queue) and [Daydream](https://github.com/albertc71/daydream-panel): `manifest.json`, `panel.tsx`, and the files beside them. Infinitary compiles it. There is no stylesheet of its own. The list is `MicroLabel`, `Row`, `Empty`, `Button`, `Switch`, `Input`, and `IconButton` from `@infinitary/ui`.

The panel id is the repository name, `infinitary-pr-tracker`. Infinitary's manifest schema is strict and has no id or description field, so those are not in `manifest.json`. The title it shows is `PR Tracker`. The manifest's `name` is the maker shown under the title.

## Add it to Infinitary

Connect GitHub in Infinitary before you add the panel, so `forge.changes` has your open pull requests and the panel's read can run. See [INSTALL.md](INSTALL.md).

Ask Infinitary to add the panel from this repository's git address:

> Add the panel from https://github.com/nsideris/infinitary-pr-tracker

Infinitary fetches the files, checks them, and asks you once before it adds the panel. To pin a release, add its tag to the address, such as `#v1.1.0`.

A root `runbook.json` is not in this repository. Infinitary treats a tree that has one as guidance rather than as a panel, so the files here would not be compiled as a panel.

## Update it

Ask Infinitary to add the panel again from the same address, with the newer tag if you pin one. A version that asks for the same permissions as the one you have replaces it straight away. One whose permissions differ shows you what changed and waits for your yes.

## Remove it

Ask Infinitary to remove the panel by its id: "remove my panel infinitary-pr-tracker".

## What it does

- **One list, every project.** Every live task (`open` or `active`) is a row, unless settings limit the projects or repositories. A `done` task is a row only when it has a matched open pull request. `dropped` stays out. The board is `tasks.board`. The window's project focus is not applied. Recently closed rows the board includes are considered.
- **The host's pull request.** `forge.changes` is the captain's open pull requests: number, label, title, page, draft, and the checks rollup (`passed`, `failed`, `pending`, `none`). The task card already shows one task's pull request and its failed checks on the fact strip. This panel is the cross-task list, not a second copy of that strip. It does not list pull requests again from GitHub.
- **Review, mergeability, and check names.** `PanelForgeChange` does not carry those. For a github.com pull request the panel calls GitHub's `read` action: the pull request, its reviews, and, only when the host rollup is `failed` or `pending`, the check runs' names. If the row already carries a review, mergeable, or check names, those reads are skipped. At most eight pull requests per refresh. Drafts are skipped while Include draft pull requests is off.
- **A count while collapsed.** The header says `1 needs you`, `4 need you`, or `None need you`, counting only the signals that are on, only inside the projects and repositories you kept, and only after the review-wait threshold. Until the board and the pull requests have both arrived, the header says nothing.
- **Open the task.** A tap calls `point.showCard` when the row has a `waitingCardId`, then `point.openTask`. The pull request label is an `a[href]` beside the row. A frame opens that address through the host.

The panel never writes to GitHub. The manifest names GitHub's `read` action only.

## What you see

No screenshot is included. The panel is drawn by Infinitary, and this repository was not opened inside the app.

Collapsed, the host header keeps the title and replaces the quiet summary with the attention count. Expanded, a gear at the top opens Settings. The list is a `Needs you` label with that count, then one row per task: a dot, the task title, one word when a signal is on (`failing`, `changes`, `review`, or `pending`), and the task key. Resting on a row reads the project, the pull request, the review, mergeability, and the check names. The pull request label under the row is the link. An empty list is one line, "No pull request in view".

## Settings

The gear opens the settings screen in the panel. Reset to defaults restores the values below. They are kept in the panel store (`storage.kv`, key `settings`). A stored value from an older shape is migrated: unknown fields are dropped, a partial rank is completed, and a wait outside 1 to 720 hours is clamped.

| Setting | Default |
| --- | --- |
| Failing checks count as needs you | on |
| Changes requested counts | on |
| Review waiting counts | on |
| Review wait | 24 hours |
| Projects and repositories | all the panel can see |
| Rank | failing checks, then changes requested, then review waiting |
| Include draft pull requests | off |

Rank is the order of the weights. The first signal weighs 300, the next 200, the last 100. A row's score is its strongest enabled signal. Equal scores break by the pull request's `updatedAt` ascending, then by task key. Turning a signal off removes it from the score and from the header count. The row can still describe that fact when you rest on it.

All projects and repositories leaves both lists unset, so a project that appears later is included. Turning that off selects every project and repository visible now. Uncheck the ones to leave out. An empty selection shows no rows. Checking every box again returns to all.

Drafts stay out of the list's pull requests until Include draft pull requests is on. A draft still does not count as review waiting: it is not waiting on a review yet. Failing checks and changes requested do count when that signal is on.

## How a pull request is chosen

A task keeps at most one open pull request, and a pull request is used once. The higher score wins. Ties break by pull request number, then task id.

The task's repository must be the pull request's project, or the project's last segment, when the task has a repository. Then:

```
same head branch as the task's branch     100
task key in the pull request title         80
pull request number or label in the title  60
```

The head branch comes from the host row when the row carries it, otherwise from the GitHub pull request read.

GitLab and other hosts in `forge.changes` are shown from the host rollup only. The GitHub `read` action is not called for them.

The REST summary is not the host's `reviewDecision`. GraphQL is how the forge reads that, and the integration refuses GraphQL.

## Checks

```
npm run check
```

That runs the lint, `bridge.test.ts` and `settings.test.ts`, then `tsc --noEmit`.

## Files

`panel.tsx` is the entry. `bridge.ts` joins pull requests and ranks rows. `settings.ts` validates and migrates the stored settings. `manifest.json` names the panel, its maker, its version, the two reads, the store, the GitHub `read` action and why, and one command. There is no `server.ts`.

## Roadmap

Jira linking may come back once Infinitary supports it, for example through an MCP-server connection.

## License

[MIT](LICENSE). Copyright 2026 Nikos Sideris.

## What this was built from

The panel follows `docs/personal-panels.md`, `docs/ui-plugins.md`, `docs/integrations.md` ("How a panel reaches them"), `primitives/live-reads.md`, `docs/task-record.md`, and `docs/forge.md`. Daydream supplied the repository shape. Decision Queue supplied the list, the header count, and `point.showCard` then `point.openTask`.
