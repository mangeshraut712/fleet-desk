# Fleet Desk

[Open the sample board](https://mangeshraut712.github.io/fleet-desk/)

Fleet Desk is a small local board for reviewing open pull requests authored by
`mangeshraut712`. It starts with checked-in fixture data, so every filter and
dry-run action works without GitHub credentials or network access.

Filter for failed checks, inspect an item and mark it checked locally. The public board reads sample records and never writes to GitHub.

To check search on the sample board, paste `facebook/react #41209`,
`facebook/react#41209` (the format used in copy notifications), `#41209`,
or `https://github.com/facebook/react/pull/41209/files`. All four should show
the same request. A copied label with multiple spaces or a nonbreaking space
before `#41209` should also match. Pasting `https://github.com/microsoft/vscode/pull/41209`
should show no matches because the repository differs. Select **Failing checks**
and search for `https://github.com/microsoft/vscode/pull/78142`. That request should appear only after
you switch back to **All**.

At 200% text size and 812 pixels wide, select the sample request titled
“docs: clarify the battery storage degradation example”. Check that the
full title wraps inside the inspection panel without clipping “degradation”.

To check keyboard navigation on the sample board, use a
window up to 780 pixels wide. Select a request with Enter or Space. Focus
moves to its title above the list. Press Tab to reach **Mark checked locally**.
In wider windows, focus stays on the selected row so you can continue down
the list. Check that the focus outline remains visible on the active filter,
on the last row, and before and after pressing **Mark checked locally**.
If your browser skips buttons with Tab, use Option+Tab on macOS.

[Sample requests](public/fixtures/prs.json) · [Filters](src/pr-helpers.ts) · [Collection policy](src/config.ts)

## Run it

```sh
npm install
npm run dev
```

For a production check:

```sh
npm run build
```

In the fixture board’s accessibility tree, check the PR links and action
buttons. Each name should start with its visible label and end with the
repository and PR number, even when titles repeat across repositories.

The default build uses relative asset and snapshot URLs so you can serve
`dist/` at the site root or under a directory such as `/fleet-desk/`.
To check a nested build locally, run `npm run build -- --base=/fleet-desk/`
and `npm run preview -- --base=/fleet-desk/`. Open the printed address
with the `/fleet-desk/` path and confirm that Fixture mode shows PR cards.

To check the queue filters, set text size to 200% at 414 and 901 pixels
wide. Each count should stay inside its button, including when the label
wraps. Select **CONFLICTING / DIRTY** and check that the count remains
readable against its badge. At 320 pixels wide with the same text size,
check that **Update branch** and **Close as dupe** wrap within each card
without making the page scroll sideways.

In Fixture mode, tab through the source selector, filters, PR links and
action buttons. Check the focus outline against the surrounding surface
(at least 3:1 contrast). Check the board status text and neutral review
badges against their own backgrounds (at least 4.5:1).

To check the narrow layout, open the fixture board at 320 pixels wide with
a long repository name and a title containing a long identifier. Check that
the card fits the page and the review dialog wraps the entire target. Only
the command preview should need horizontal scrolling inside the dialog.
Tab to the preview and use the arrow keys to read the end of the command.
On macOS, use Option+Tab if Safari skips controls. Confirm a fixture dry
run, then check that the same keys can scroll its action log entry.
Widen the window until the entry fits and check that Tab skips it.

## Data modes

**Fixture** is the default. It reads `public/fixtures/prs.json`, which is part
of the repository and is intended for predictable offline use.

**Live** reads `public/fixtures/live-prs.json`. Generate or refresh that file
locally with an authenticated GitHub CLI session:

```sh
gh auth login
npm run fetch:live
```

`GITHUB_TOKEN` also works when `gh` is installed. The exporter makes read-only
GraphQL requests, one per page of search results (`--page-size`, default 25),
plus a separate request for each additional page of labels when a PR has
more than 30 labels. It reads all labels before applying exclusions. An
incomplete label page stops the refresh and preserves the previous snapshot.

The exporter writes and flushes the new snapshot in the destination directory
before replacing the previous file. If a write fails, the board can still read
the last successful refresh. The snapshot directory must allow staging and
renaming files. If `--output` is a symlink, that means the target’s directory.
The link stays in place even when the first refresh creates its target.
If the destination changes while a refresh is collecting or staging data,
the exporter checks for that change before replacement and asks you to retry.
During the final check and replacement, the exporter reserves a directory
beside the destination (for example, `live.json.fleet-lock`). Names over
244 bytes share `.long-name.fleet-lock` in that directory. If a refresh
is interrupted and the directory remains, confirm no exporter is running
and remove only the empty lock directory before retrying. Other programs
writing to the snapshot do not participate in this lock.

Run the exporter and the board under the same account. The exporter should
own the snapshot. Replacement creates a new file and does not copy ownership
or custom access control lists (ACLs). New files start with private permissions
on POSIX systems. Refreshes preserve existing permission bits where supported.
On mounts that reject mode changes, the exporter accepts the staging file’s
permissions only if the owner can read and write it and no new permission
bits are set. This fallback can remove group or other access. The exporter
warns after a successful refresh if that happens. Other mode errors leave
the previous snapshot in place.

The exporter imports `src/config.ts` directly,
so it needs a Node release that strips TypeScript types by default (22.18+ or
23.6+; CI uses 24). It discovers
open PRs matching `author:mangeshraut712` that the current GitHub credential can
see. Use a different author or output file if needed:

```sh
node scripts/fetch-live-prs.mjs --author octocat --output /tmp/octocat-prs.json
```

Use each of `--author`, `--output` and `--page-size` at most once. Quote
paths containing spaces. The exporter rejects unknown flags, repeated
options and stray arguments before fetching or writing a snapshot.

If no live-data file has been generated, Live mode explains how to create one
and leaves the checked-in fixture unchanged. The board’s “loaded in this tab”
time records when the browser read the file, not when GitHub data was collected.
Run `npm run fetch:live` again to refresh the live snapshot. If a search page
lacks its results or pagination flag, a pull request is missing its repository
or number, or the board cannot load the collected rows, the exporter stops
before replacing the previous snapshot. A complete search with zero matches
still writes an empty list.

When the exporter sees a pending rollup or unfinished job, the card shows
**Checks pending** and stays out of CLEAN / APPROVED. A failed check on that
same card still appears in CI-red. Refresh older snapshots to include pending
status.

If GitHub reports a failed check rollup but omits the failing job’s name or details, the exporter shows the rollup in CI-red. An explicitly failed check without a name still appears in CI-red even if the overall status is pending or successful. A response confirming zero checks still leaves the check list empty.

The board names the author only when all loaded cards share a known login. Filtering the board does not change that attribution. If GitHub omits a login, the exporter keeps the card and leaves its author blank. The `--author` option only filters the search.

Each repository and PR number must appear only once in a snapshot. When GitHub search pages overlap, the exporter keeps one copy of identical cards. If the copies disagree, it stops before replacing the previous snapshot, even if a label would exclude one copy. Retry the refresh to fetch a consistent view.

The exporter compares GitHub’s reported search total with the number of
distinct PRs before label exclusions. A changing total or a mismatch leaves
the existing snapshot in place. Retry after the queue settles. GitHub
[limits a search to 1,000 results](https://docs.github.com/en/graphql/reference/search),
so a larger queue cannot be refreshed in full with this single search.

For each PR, the live exporter checks that GitHub’s label total stays constant
and matches the distinct labels read. Retry if labels changed during collection.

## Actions

The board presents update-branch and close-as-duplicate as **dry runs** by
default. Selecting an action records the exact `npm run pr:action` command
it would use; that bridge is what calls `gh`. It has the same dry-run default
and an explicit `--execute` gate:

```sh
npm run pr:action -- update-branch https://github.com/OWNER/REPO/pull/123
npm run pr:action -- close-as-dupe https://github.com/OWNER/REPO/pull/123 https://github.com/OWNER/REPO/pull/456
```

In Live mode with Dry run off, **Confirm & copy** copies the reviewed command
for manual use. While the clipboard request is pending, Back and confirmation
are disabled to prevent duplicate log entries. Focus moves to **Dismiss**.
Press it or use Escape to close the dialog without cancelling the requested
copy. If copying fails, use the action log.
A delayed result names the original repository and PR. If you confirm another
action first, its notification takes priority and both actions remain logged.

In Fixture mode, choose **Close as dupe** and paste the same card’s PR link.
The field should explain that a different PR is required. Paste an issue link
to see the expected format, then enter a different PR link. The error should
clear and **Review command** should become available. Press Escape to cancel.

Review the printed commands first. Add `--execute` to the selected command only
when you intend to mutate GitHub and have the necessary permission. A duplicate
action comments with the winning PR URL before it closes the duplicate. The
bridge rejects a PR used as its own duplicate and URLs with percent-encoded
owner or repository names. It never force-pushes or deletes a branch.

With **Update branch** near the bottom of the window, confirm a fixture
dry run using the keyboard. The notice should appear above the board controls
and leave the focused button visible. Scroll the button near the top and
check that the notice moves to the bottom without taking focus.

To check simultaneous completions in a local browser test, stub clipboard writes
with pending promises. Confirm two different copies, dismissing each dialog
with Escape. Resolve both promises together, then confirm a third command.
The log should show exactly three entries, one for each confirmation.

Confirm a second fixture dry run just before the first notice disappears.
The second confirmation should keep the notice visible for another four
seconds, even when both messages are identical.

To check log clearing, confirm a dry run in Fixture mode. While the notice is
visible, focus **Clear log** and press Enter. The notice and entries should
disappear together, with focus on **Action log**.

Check both action dialogs in Fixture mode at 320 CSS pixels wide with
200% text, 0.12em letter spacing and 0.16em word spacing. The title and
**Review command** button should wrap within the panel. The command
preview should still scroll horizontally when needed.

To check keyboard confirmation in Fixture mode, hold Enter on **Review
command**. The command preview should stay open without a new log entry.
Release Enter and press it again on **Confirm dry run** to log one entry.

To preview opening a PR in the browser, run
`npm run pr:action -- browse https://github.com/OWNER/REPO/pull/123`.
The `web` alias works identically. Appending `--execute` opens the page via
`gh pr view --web` without modifying the PR.

Run the offline action-bridge regression tests with `node --test scripts/pr-action.test.mjs`.

## Configuration

`src/config.ts` contains the author, the organization allowlist, and two
guardrails: skip OpenAI `CreatePR` work that is collaborator-blocked, and skip
Pyrefly fixture-stub vanity PRs. The live exporter carries the same organization
slugs. When loading a saved snapshot, the board derives each organization
badge from the repository name and its current configuration. Changes to
the list take effect after rebuilding the board, even for older snapshots.

[Repository guide](REPOSITORY_GUIDE.md) · [Contributing](CONTRIBUTING.md) · [Agent instructions](AGENTS.md)

With a long PR title and a short viewport (for example, 800 by 250),
use the keyboard to open **Update branch** and activate **Review command**.
The focused confirmation button should stay visible when the preview
appears. Go back and check that **Cancel** is visible and focused.
