# Install GitHub & Jira Bridge

This is an Infinitary panel, installed the way Daydream and Decision Queue are installed. The files Infinitary reads are `manifest.json` and `panel.tsx` at the root of the repository.

Connect GitHub in Infinitary first. Jira has nothing to connect: the integrations catalog has no Jira kind. The panel matches Jira keys on the task. It does not read an issue.

## Connect GitHub

1. In Infinitary, open Settings, then Integrations.
2. Sign in to GitHub. That sign-in is the forge's github.com sign-in. It is also the GitHub connection a panel calls (`docs/integrations.md`, "GitHub").
3. On that connection, Read from GitHub may stay at Asks you. The first time this panel reads a review, Infinitary raises its approval card, with the manifest's why as the panel's reason. Always allow runs later reads without a card. The panel does not declare the write action.

GitLab, GitHub Enterprise, and Bitbucket are separate connections in the same catalog. This panel declares the connection named `github` only. Open pull requests on those other hosts still show from `forge.changes`, without a second read.

There is no Jira row to add. The kinds are GitHub, GitLab, GitHub Enterprise, Bitbucket, Google, an MCP server, Infinitary Inbox, and a development stand-in. An MCP server's tools are whatever that server lists. This panel does not declare one, and it does not invent a Jira action.

## Add the panel

1. In Infinitary, ask to add the panel from this git address:

   > Add the panel from https://github.com/nsideris/infinitary-github-jira-bridge

2. Infinitary fetches the tree with hooks off, checks the manifest, the imports, and the lint, compiles `panel.tsx`, and puts up one card describing the `tasks.board` read, the `forge.changes` read, and the GitHub `read` action with its why.
3. Choose Add it. Don't add declines and removes the staged files. Putting the card aside leaves the offer pending.
4. The panel lands at the top of the left rail (`placement` in `manifest.json`). Its id is the repository name, `infinitary-github-jira-bridge`.

To pin a commit or a tag, add it after a hash, as Daydream does:

> Add the panel from https://github.com/nsideris/infinitary-github-jira-bridge#v1.0.0

The manifest version is `1.0.0`. A tag of that name is not published by this repository until you create one.

A folder on your computer and an npm package are the other sources the installer accepts. The git address is the shareable one.

## Update

Ask Infinitary to add the panel again from the same address. The same permissions replace it immediately. A new read, action, or event asks you again, because the consent block changed. This panel declares `tasks.board`, `forge.changes`, and GitHub's `read`. It does not declare moves, settings, SQL, events, or a write.

## Remove

Ask Infinitary to remove it by id:

> remove my panel infinitary-github-jira-bridge

You can also remove it from Settings, on its row under Your panels. The app's own panels are only hidden. This one is an added panel, so Remove deletes it.

## Why there is no runbook.json

A tree with a top-level `runbook.json` takes guidance admission instead of panel compilation. A runbook may list panel folders, and those panels run in a frame, but the install sentence is "add the runbook", the consent card is the runbook's, and the panel id becomes `<runbook>-<folder>`.

Daydream has no `runbook.json`. Its manifest is `manifest.json`, and the install sentence is "Add the panel from" the git address. This repository matches that. Adding a root `runbook.json` would stop Infinitary from compiling this tree as a panel.

## What the panel is allowed to do

The consent card names two reads and one integration action.

From `tasks.board` the panel lists live tasks across projects. The window's project focus is not applied. A tap uses `point.showCard` when the row has a waiting card, then `point.openTask`.

From `forge.changes` the panel shows each task's open pull request: number, link, draft, and the checks rollup the host already read. The link is an address on that row. A click is the frame's link gesture, which opens it in the browser. The panel does not fetch the pull request list again.

GitHub `read` fills what that row does not carry: review, mergeability, the head branch when the title was not enough to join the pull request, and the names of checks the rollup already marks failing or pending. It is a GET of one REST path. It never writes.

Jira keys are taken from the title, tags, branch, and pull request title. The pattern is configurable in the panel. Status, assignee, sprint, and fix version stay unread, because no connection can supply them.
