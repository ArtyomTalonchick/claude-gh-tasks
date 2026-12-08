# Changelog

## Unreleased

## 2.5.0 — 2026-12-08

- A milestone may be titled `vX.Y.Z-<label>` (semver label, e.g. `v0.5.0-plugin`): a pre-release of `vX.Y.Z`,
  planned, worked and released as any other milestone, so one version can ship in two steps. It sorts before its
  version, may exist next to it, and does not release it: `next-version` still proposes `vX.Y.Z` (`vX.Y` by
  `minor`). The manifest version and `{version}` of `release.tag` keep the label, and the GitHub Release is a
  pre-release. `version.command` may print a label too; `vX.Y-<label>` is not a milestone title.

## 2.4.0 — 2026-12-06

- Several release milestones can be open at once, and a milestone lives in a git branch of its own when a local
  branch is named as its title (`v1.4.0`). `milestone.mjs current` prints the current milestone — the open one bound
  to the current branch, else the lowest open one without a branch — and the other open ones; `release.mjs status`
  takes it by default. `next-version` counts from the highest closed milestone and skips versions that have a
  milestone; `previousTag` is the tag of the highest closed milestone below; `release.mjs push` and the tag lookups
  use full ref names, so a branch and a tag may share a name.
- `/gh-tasks:plan-version [auto] [vX.Y.Z] [branch]` plans any milestone: without a title the current one, or the next
  version when there is none; with a title that milestone, new or open, next to the other open ones, whose issues
  it leaves alone and shows as planned elsewhere. `branch` creates a local branch named as the milestone from HEAD
  and switches to it. Issues already closed without a milestone go only into the current milestone.
- `/gh-tasks:next-task` works in the current milestone: its description, its other issues, then the issues without
  a milestone; issues of other open milestones are never picked, their in-progress issues are not this run's
  unfinished work, and `#N` from another milestone is moved only on the user's word (`auto` stops). With every
  open milestone in another branch it says which are open and where. In a milestone branch it says when the base
  branch has commits the branch lacks, and `auto loop` closes the tasks without releasing: the report says how to
  release from the base branch.
- `/gh-tasks:release [auto] [vX.Y.Z]` releases the current milestone or the one given by title, so a hotfix
  milestone is released while a higher one stays open. A milestone that lives in a branch is released by its title
  from another branch: an unmerged branch is merged with `git merge --no-ff` after «ok» (`auto`: at once), a
  conflict aborts the merge and the run stops; in the milestone's own branch the run stops and names the branch to
  switch to. After the tag the merged local branch is deleted (`git branch -d`). With every open milestone in
  another branch a run without a title lists them instead of picking one. `release.mjs status` reports the
  current branch, the milestone's branch and `branchState`.
- `release.mjs` keeps the draft of a release after the tag push. GitHub renames the tag of a draft to
  `untagged-…` once the tag arrives; the draft is now found by its name, so `status` reports it, `publish`
  publishes it under the release tag, and a second `draft` rewrites it instead of creating another one.
- `release.mjs` works on a GitHub repository without commits: the 409 «Git Repository is empty» of the tag lookup
  reads as «the tag is not on GitHub», so `status` prints the state (with `emptyRepo: true`) and `push` ships the
  first release. `draft` says there that the push comes first, and `/gh-tasks:release` writes the draft after the
  push.

## 2.3.0 — 2026-11-08

- `release.mjs status` reports `previousTag`, the tag of the previous release milestone, and the default release
  notes of `/gh-tasks:release` end with the compare link from that tag (when it exists) and the milestone link.
- `/gh-tasks:release` reads a closed milestone with no tag, locally or on GitHub, as released (the project turned
  `release.tag` / `release.githubRelease` on after it) and points to `/gh-tasks:plan-version`, instead of matching
  no stage.
- `/gh-tasks:release` uses one text for the changelog and the GitHub Release: the default notes are the
  `CHANGELOG.md` section of the version, followed by the compare and milestone links, and the gate shows that text
  once. `/gh-tasks:setup` proposes `release.githubRelease: true` (and a tag) for a project with `CHANGELOG.md`.
- One-off release steps live in the issue that needs them, under `<!-- gh-tasks:release-steps -->`, instead of
  `rules.md → ## Ship`: `/gh-tasks:next-task` writes them there, and `/gh-tasks:release` shows them at the gate,
  runs them after `## Ship` (or in its place when a step says so) and ticks each one, so a re-run skips it.

## 2.2.1 — 2026-10-31

- Every commit of a task now ends with ` (#N)`, not only the last one, so the history shows which task each commit
  belongs to. Closing is unchanged: the workflow closes the issue after the last commit.

## 2.2.0 — 2026-10-24

- `release.push`: `/gh-tasks:release` pushes the current branch and the release tag itself, over HTTPS as the
  project's gh account (`origin` may stay SSH), plain refs only and never force; a rejected push stops the release.
  The `## Ship` steps run after it, so a release goes from the gate to the published GitHub Release in one run.
  `setup` asks for it and proposes `true`; a config without it keeps `false`.

## 2.1.0 — 2026-10-23

- `/gh-tasks:next-task auto loop` closes and releases the whole open milestone on its own: each task runs in a
  subagent, open questions are decided and written into the issue instead of skipping it (only secrets, accounts,
  payments and access still skip), and once every issue of the milestone is closed the run goes on as
  `release auto`. `auto` alone and `loop` alone work as before.

## 2.0.0 — 2026-10-23

- **Breaking:** `/gh-tasks:release [auto]` replaces `/gh-tasks:close-version`. It settles the open issues, runs
  the `rules.md → ## Release` steps, commits, tags by the new `release.tag` and, with `release.githubRelease`,
  drafts a GitHub Release with notes (`## Release notes` sets their format). The release leaves the machine by the
  new `## Ship` steps or by your push; a second run publishes the draft once the tag is on GitHub and closes the
  milestone, or leaves both to the CI with `release.publishedBy: "ci"`. `## After release` steps follow, and the
  report lists the open «After release» checklists of the release's issues. `auto` skips the gate.
- `scripts/release.mjs` is the only door to the releases API (`status`, `draft`, `publish`); `setup` allows it.
- `setup` asks about the release tag and GitHub Releases, renames `## Close version` to `## Release`, adds the new
  headings, and proposes to remove tag steps that `release.tag` now does.
- `milestone.mjs show` says why a closed issue was not completed (`[closed: not planned]`).

## 1.0.3 — 2026-10-15

## 1.0.2 — 2026-10-15

- README: how to update the plugin to a new release.
- Milestones may be titled `vX.Y` as well as `vX.Y.Z`, with any scheme; `v1.3` is version `1.3.0`, and `create`
  refuses a version that already has a milestone in the other form.
- Version scheme `minor`: a milestone is a minor release titled `vX.Y` (`v1.2` → `v1.3`). With it, `setup` proposes the
  `rules.md` steps that bump the `package.json` patch with every commit and set the version and tag at release.
- `/gh-tasks:close-version` closes the open release milestone: it settles the issues left open, runs the release
  steps of the new `rules.md → ## Close version` heading (version bump, changelog), commits them after one gate and
  closes the milestone. `setup` writes the new heading.
- `next-task #N auto` takes the issue even when it has open questions: they are asked in chat, and the rest of the
  run stays without gates.

## 1.0.1 — 2026-10-14

- `setup` checks the gh accounts first: when the account in use cannot see the repository, it names the cause and
  proposes a logged-in account that can, instead of failing with «Could not resolve to a Repository».
- Absorbing a project `commit` skill in `setup` keeps its non-format steps: they move to `rules.md → ## Commit`,
  and each step is shown with where it goes before the skill is deleted.
- `rules.md → ## Commit` steps that change files run before the commit gate (under `next-task`, before the diff is
  shown), so the approved file list is the committed one.
- `setup` runs each proposed check once and shows its time and result, so a broken check (e.g. missing
  dependencies) shows up before the first task; heavy checks are flagged with cheaper variants.
- `setup` merges the permissions before it applies the labels, so `setup auto` is not blocked on its first write
  to GitHub.
- `setup` offers allow rules for the commands the `rules.md` steps run (a version bump, a tag), so they stop asking
  for permission on every commit; `setup auto` only lists them.
- Parallel `next-task` sessions: `rules.md → ## Pick` can say which in-progress issues are this session's and how a
  task is claimed (a lock before the label), so `next-task auto loop` in parallel slots no longer stops on a
  neighbour's task.

## 1.0.0 — 2026-10-14

- README: requirements, install, the cycle of skills with their flags, the config fields, `rules.md` and the
  permissions `setup` adds.
- gh account per project: with several gh accounts logged in, `setup` asks which one the project uses and keeps it
  in the git-ignored `.claude/gh-tasks/config.local.json`; every GitHub call goes through `scripts/gh.mjs`, which
  acts as that account without switching the active one.
- Every `gh.mjs` call runs against `config.repo`: a `repo` that differs from `origin` is honoured, and a project with
  two GitHub remotes no longer stops on «unable to determine base repository».
- README states the minimum GitHub CLI version, 2.70.
- CI runs the tests, lint and strict plugin validation on every push to `main` and pull request.
- `gh.mjs` refuses `gh label delete`: labels are deleted only by `labels.mjs apply --delete`.
- An issue created from chat goes through `gh.mjs` and is written as the project's gh account: the `CLAUDE.md`
  paragraph of `setup` says so, and `setup` replaces an older paragraph instead of adding a second one.
- `setup` adds a missing permission rule right after its neighbour from the block, so the existing order of
  `.claude/settings.json` is kept.

## 0.1.2 — 2026-10-13

- `commit` skill: commits only after the user approved this exact commit, in the `config.commit` format, staging
  the task's files by explicit paths; no trailers unless the config allows them.
- `next-task` skill: takes the next issue in the milestone order or by priority, type and age, through plan, code,
  checks, commit and close. By default only the final diff waits for «ok»; `plan` also waits for the plan; `auto`
  runs without gates once checks are configured and skips `type:ops`; `loop` goes on to the next task.
- `milestone.mjs list` and `show`: an open milestone says «in progress», «waiting for a release» or «empty»; a
  closed one shows its release time in the local time zone, and `plan-version` searches from that exact time.

## 0.1.1 — 2026-10-13

- `triage` skill: rewrites untriaged issues by the body template, sets type, priority and size, closes duplicates
  and pointless issues after confirmation; `auto` writes without the gate.
- `plan-version` skill: picks and orders the open issues into one milestone by the description template, triaging
  untriaged candidates first; `auto` writes without the gate.
- `setup auto`: takes the proposed values without questions, applies labels and permissions, lists foreign labels
  instead of deleting them.
- `docs/extension-points.md`: the contract of the `rules.md` headings, with an example for each.
- `milestone.mjs list` and `show` print the release date of a closed milestone.

## 0.1.0 — 2026-10-12

- `setup` skill: config questions, labels, `rules.md` skeleton, `CLAUDE.md` note, permissions, first milestone.
- `scripts/config.mjs`: config schema with defaults and validation; `check --project <dir>` prints the effective
  config.
- `scripts/labels.mjs`: the fixed label set; `apply` with `--dry-run`, safe renames from older schemes,
  case-insensitive matching, deletion only of foreign labels named with `--delete`.
- `scripts/milestone.mjs`: `list`, `show`, `create`, `describe`, `close`, `next-version` (`patch` from milestone
  titles, or the project's `command`); the only door to `gh api`, limited to `repos/<repo>/milestones`.
- Requirements settled (`docs/requirements.md`, decisions Q1–Q37).
