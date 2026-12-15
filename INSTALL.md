# Install PR Tracker

This is an Infinitary panel, installed the way Daydream and Decision Queue are installed. The files Infinitary reads are `manifest.json` and `panel.tsx` at the root of the repository.

Connect GitHub in Infinitary first.

## Connect GitHub

1. In Infinitary, open Settings, then Integrations.
2. Sign in to GitHub. That sign-in is the forge's github.com sign-in. It is also the GitHub connection a panel calls.
3. On that connection, Read from GitHub may stay at Asks you. The first time this panel reads a review, Infinitary raises its approval card, with the manifest's why as the panel's reason. Always allow runs later reads without a card. The panel does not declare the write action.

GitLab, GitHub Enterprise, and Bitbucket are separate connections. This panel declares the connection named `github` only. Open pull requests on those other hosts still show from `forge.changes`, without a second read.

## Add the panel

1. In Infinitary, ask to add the panel from this git address:

   > Add the panel from https://github.com/nsideris/infinitary-pr-tracker

2. Infinitary fetches the tree with hooks off, checks the manifest, the imports, and the lint, compiles `panel.tsx`, and puts up one card describing the `tasks.board` read, the `forge.changes` read, the panel store, and the GitHub `read` action with its why.
3. Choose Add it. Don't add declines and removes the staged files. Putting the card aside leaves the offer pending.
4. The panel lands at the top of the left rail (`placement` in `manifest.json`). Its id is the repository name, `infinitary-pr-tracker`.

To pin a commit or a tag, add it after a hash, as Daydream does:

> Add the panel from https://github.com/nsideris/infinitary-pr-tracker#v1.2.0

The manifest version is `1.2.0`. A tag of that name is not published by this repository until you create one.

A folder on your computer and an npm package are the other sources the installer accepts. The git address is the shareable one.

## Update

Ask Infinitary to add the panel again from the same address. The same permissions replace it immediately. A new read, action, event, or store cap asks you again, because the consent block changed. This panel declares `tasks.board`, `forge.changes`, a store of 65536 bytes, and GitHub's `read`. It does not declare moves, settings actions, SQL, events, or a write.

## Remove

Ask Infinitary to remove it by id:

> remove my panel infinitary-pr-tracker

You can also remove it from Settings, on its row under Your panels. The app's own panels are only hidden. This one is an added panel, so Remove deletes it.

## Why there is no runbook.json

A tree with a top-level `runbook.json` takes guidance admission instead of panel compilation. Adding a root `runbook.json` would stop Infinitary from compiling this tree as a panel.

## What the panel is allowed to do

The consent card names two reads, the store, and one integration action.

From `tasks.board` the panel reads your tasks, to show each pull request's task beside it. A task with no open pull request is not listed. The window's project focus is not applied. A tap on a row with a task uses `point.showCard` when the task has a waiting card, then `point.openTask`. A row with no task is an `a[href]` to its pull request, so a tap opens the page.

From `forge.changes` the panel lists your open pull requests, one row each: number, link, draft, and the checks rollup the host already read. The link is an address on that row. A click is the frame's link gesture, which opens it in the browser.

GitHub `read` fills what that row does not carry: review, mergeability, the head branch when the title was not enough to join the pull request, and the names of checks the rollup already marks failing or pending. It is a GET of one REST path. It never writes.

The gear in the panel opens its settings. Those are kept in the panel's own store: which signals count, how many hours a review must wait, which projects and repositories are in, the rank order, and whether drafts are included. Reset to defaults puts back the values in the README.
