---
name: release
description: Release a milestone — the current one, or the one given by title; a milestone that lives in a git branch of its own is merged into the branch it is released from. Settle its open issues, run the project's release steps, commit, tag, draft the GitHub Release, push the branch and the tag (release.push), run the project's ship steps, publish once the tag is on GitHub and close the milestone. Without release.push re-run after your push to continue. Run by the user as /gh-tasks:release [auto] [vX.Y.Z]; needs milestones on in the gh-tasks config.
disable-model-invocation: true
argument-hint: "[auto] [vX.Y.Z]"
allowed-tools: >-
  Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config.mjs" *)
  Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/milestone.mjs" *)
  Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/release.mjs" *)
  PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/config.mjs" *)
  PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/milestone.mjs" *)
  PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/release.mjs" *)
  Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" *)
  PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" *)
  Bash(git status *) PowerShell(git status *)
  Bash(git diff *) PowerShell(git diff *)
  Bash(git log *) PowerShell(git log *)
  Bash(git tag *) PowerShell(git tag *)
  Bash(git symbolic-ref *) PowerShell(git symbolic-ref *)
  Bash(git branch *) PowerShell(git branch *)
  Bash(git merge *) PowerShell(git merge *)
---

# gh-tasks release

Arguments: `$ARGUMENTS` — any of `auto` and a milestone title (`vX.Y.Z`, `vX.Y` or `vX.Y.Z-<label>`), in any order. Anything else →
show the usage `release [auto] [vX.Y.Z]`, stop.

- A title: release that milestone; without one, the current milestone (step 2).
- `auto`: no gates. Without it the release waits for the user's «ok» before a merge (step 2) and at the gate
  (step 5). With `auto` the run goes from the state to the report on its own. `auto` still asks what only the
  user knows (what to do with an open issue, a value a project step needs), never deletes an issue, a tag or an
  unmerged branch, and pushes only with `release.push` (step 8), as the run without `auto` does.

Run the plugin scripts exactly as written, quotes included:
`node "${CLAUDE_PLUGIN_ROOT}/scripts/<name>.mjs" <command> --project "${CLAUDE_PROJECT_DIR}" …`. Every other GitHub
call goes through `node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" --project "${CLAUDE_PROJECT_DIR}"`, never plain `gh`.
Talk to the user in their language; everything written to GitHub is in `config.language`.

A release is resumable: every run reads where the release stands (step 2) and goes on from there. The tag reaches
GitHub by `release.push`, a `## Ship` step or the user's push; without the first two a run ends at «push, then run
`/gh-tasks:release <title>` again». Every «run again» of this skill names the title: once the release is under way,
another open milestone may be the current one.

A milestone branch and the release tag may share a name (`v1.4.0`). Every git command here that takes a ref is
written with the full name — `refs/heads/<title>`, `refs/tags/<tag>` — never the short one, which git reads as
ambiguous while both exist. `git tag -a <tag>`, `git tag --list <tag>` and `git branch -d <title>` take a name of
their own kind and stay as written.

## 1. Config and rules

`node "${CLAUDE_PLUGIN_ROOT}/scripts/config.mjs" check --project "${CLAUDE_PROJECT_DIR}"`. Non-zero exit → show the
errors, say «Run `/gh-tasks:setup` first», stop. `milestones: false` → «Milestones are off in this project — there
is no release to make», stop. Keep `repo`, `language`, `commit` and `release` (`tag`, `githubRelease`, `publishedBy`,
`push`).

Read `${CLAUDE_PROJECT_DIR}/.claude/gh-tasks/rules.md`, headings `## Release`, `## Release notes`, `## Ship` and
`## After release`. A missing file or heading is skipped silently. A rule there wins over the default of the step it
names — e.g. «open issues stay in the milestone» replaces the question of step 3.

## 2. State

### The milestone

- **A title** → that milestone, whichever branch it lives in and whether it is the current one or not: a hotfix
  milestone below an open one, a milestone that lives in a branch, a milestone above the current one. The title is
  matched exactly; the script's «no milestone <title>» → show it, stop (`milestone.mjs list` prints the titles).
- **No title** → `node "${CLAUDE_PLUGIN_ROOT}/scripts/milestone.mjs" current --project "${CLAUDE_PROJECT_DIR}"`
  prints JSON: `branch` (the current branch, null on a detached HEAD), `milestone` (the current milestone or null)
  and `others` (the other open release milestones); a milestone is
  `{ title, number, url, openIssues, closedIssues, branch }`, `branch` being the local branch named as its title —
  the milestone lives there — or null. The **current milestone** is the open milestone of the current branch, else
  the lowest open one without a branch.
  - There is one → its title is the title of this run; the other open milestones stay open.
  - None → `release.mjs status` without `--title` (below) takes the highest closed milestone: a release that may
    not be finished. Its stage is Ship or Publish → go on with it. Otherwise — it is done, or the script says «no
    release milestone» — and `others` is not empty: every open milestone lives in another branch. One line per
    milestone: its title, its branch, its open issues; then «None of them is released without its title: run
    `/gh-tasks:release <title>` in the branch the release is made from», stop. `others` empty → the Done message
    below, or «No release milestone — plan one with `/gh-tasks:plan-version`», stop.

### Where the release stands

`node "${CLAUDE_PLUGIN_ROOT}/scripts/release.mjs" status --project "${CLAUDE_PROJECT_DIR}" --title <title>` prints
JSON: `branch` (the current branch, null on a detached HEAD), `version`, `prerelease`, the milestone with its
`state` and its `branch` (the local branch named as its title, or null), `branchState` (below), `tag` (null: the
config has no tag), `previousTag` (the tag of the previous release: the highest closed release milestone below
this one — an open one below is not released yet; null for the first release or without a tag — derived from the
title, so it may not exist in git), `localTag`, `tagAtHead`, `remoteTag` (the tag on GitHub), `remoteTagIsLocal`, `emptyRepo` (true: the
repository has no commits on GitHub yet, so `remoteTag` is null and `release.state` is `none`), and `release.state`
(`none`, `draft` or `published`; `release` is null without GitHub Releases). `version` is the milestone title
without the leading `v`, always `X.Y.Z`: `v1.3` is `1.3.0`; a title with a label keeps it: `v0.5.0-plugin` is
`0.5.0-plugin`, its tag `v0.5.0-plugin` by `v{version}`. Such a milestone is a pre-release of `X.Y.Z` (`prerelease`
true): it is released as any other, before the version itself, and its GitHub Release is a pre-release. Pick the
stage:

- **Done** — the milestone is closed, and with `githubRelease` the release is published (or `publishedBy: "ci"`) →
  «vX.Y.Z is released» with the links, «nothing to do — plan the next one with `/gh-tasks:plan-version`», stop.
  The milestone is closed and the tag is in neither place (`localTag` and `remoteTag` null): the version was released
  before the tag or the GitHub Release was on → «vX.Y.Z was released before tags were on», «plan the next one with
  `/gh-tasks:plan-version`», stop.
- **Prepare** — the milestone is open and the tag is not made yet (`localTag` and `remoteTag` null), or the config
  has no tag → the branch of the milestone (below), then step 3.
- **Ship** — the tag exists locally and is not on GitHub (`remoteTag` null) → step 8.
- **Publish** — the tag is on GitHub → step 9; an unticked release step of the issues (step 3) left by an earlier
  run → step 8.3 first. `remoteTagIsLocal: false` → «The tag on GitHub is not the local
  one», show both, stop: only the user decides which one is the release. With `publishedBy: "ci"` and the
  milestone still open, the CI may still be at work: say so before step 10.

A local tag that is not at HEAD (`tagAtHead: false`) is not moved: say how many commits came after it
(`git log --oneline refs/tags/<tag>..HEAD`) — they are not in this release — and go on from the tag.

Before the prepare stage: `branch` is null → «HEAD is not on a branch: check out the branch the release is made
from», stop. `git status --short` is not empty → show it, «Commit or stash these changes first: the release commit
holds only the release steps», stop.

### The branch of the milestone

A milestone that lives in a branch of its own is released from another branch — the one the run is in — and its
branch is taken in there first. `branchState`:

- `none` — the milestone has no branch: it is released from the current branch as it is.
- `current` — the milestone lives in the current branch: a release is never made there, in any stage but Done. Say
  «`<title>` lives in this branch: switch to the branch you release from (`git switch <base>`) and run
  `/gh-tasks:release <title>`», stop; no base branch found → without the `git switch` hint.
- `merged` — the branch is an ancestor of HEAD, so everything in it is in the current branch already; a branch
  with no commits of its own counts too. Nothing to merge; the branch is deleted in step 6.4. A run that starts at
  the ship or the publish stage does step 6.4 first.
- `unmerged` — the branch has commits the current branch lacks. Prepare stage → merge it (below). Ship or publish
  stage → those commits came after the release was made and are not in it: leave the branch and say so in the
  report.

The **base branch** — the one a milestone branch is cut from and released from — is found with local git only,
never a command that reaches the remote. Candidates in order: the repository's default branch
(`git symbolic-ref --short refs/remotes/origin/HEAD` prints `origin/<name>`; a failure means it is not known),
`main`, `master`. The base branch is the first candidate that `git branch --list <name>` prints — a local branch —
and that is not the current branch.

**Merge**, with a clean tree only (above):

1. Show the commits that come in (`git log --oneline HEAD..refs/heads/<title>`), the branch they go into and the
   merge commit message. Wait for the user's «ok»; anything else → nothing is merged, stop. `auto` → no wait: the
   show becomes part of the report.
2. `git merge --no-ff -m "<message>" refs/heads/<title>`. The message follows `config.commit` as every commit of
   the project does: one line in its format, a type of its list that fits housekeeping, the subject saying that
   `<title>` is merged — `chore: merge v1.4.0` in the default format. `commit.trailers: false` → exactly one `-m`,
   no trailers, no AI mentions.
3. The merge stops on conflicts → `git merge --abort`, then «`<title>` does not merge cleanly into `<branch>`:
   merge the base branch into the milestone branch and resolve there — `git switch <title>`, `git merge <branch>`
   — then switch back and run `/gh-tasks:release <title>` again», stop. Never resolve a conflict here, and never
   pass a strategy option to get the merge through. Any other failure → show git's message, stop: there is no
   merge to abort.

A run after an interrupted one finds the branch `merged` and goes on from there.

## 3. Open issues

`node "${CLAUDE_PLUGIN_ROOT}/scripts/milestone.mjs" show --project "${CLAUDE_PROJECT_DIR}" --title <title>` lists the
milestone's issues; a closed issue not completed shows its reason (`[closed: not planned]`).

- An open issue with `status:in-progress` → «#N is still in progress — finish it with `/gh-tasks:next-task`
  first», stop.
- Other open issues → show them, one line each, and ask what to do with each, `auto` included: remove it from the
  milestone (it becomes free and `plan-version` takes it next time) or close it with the reason the user gives
  (`completed` or `not planned`). Nothing is done without the user's word for that issue; an issue the user keeps in
  the release → «Finish #N first», stop.
  - Remove: `node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" --project "${CLAUDE_PROJECT_DIR}" issue edit N --remove-milestone`.
  - Close: `node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" --project "${CLAUDE_PROJECT_DIR}" issue close N --reason completed`,
    or `--reason "not planned"`.

The issues of the release are the milestone's issues closed as completed.

**Release steps of the issues.** For each issue of the release, read the `<!-- gh-tasks:release-steps -->` section
of its body (`gh.mjs … issue view N --json body`): a «Release steps» checklist of steps this release needs that are
not part of every release. Keep each item with its issue. A ticked item has run already and is not run again. By
default they run after the `## Ship` steps (step 8.3); an item that says it replaces or reorders `## Ship` steps wins,
for this release only, ticked or not. A run that starts at the ship or the publish stage reads them too.

## 4. Release steps and notes

1. Follow `## Release`. Its checks run first; a failed check stops the release with its reason. Its steps that
   change files (bump the version, move «Unreleased» in the changelog under the version) run now. A step that
   needs a value only the user knows (a release date other than today, a version other than the milestone's) is
   asked, not guessed. No steps that change files → there is no release commit.
2. With `githubRelease`, write the notes in `config.language` to a file in the scratchpad (`release-<tag>.md`),
   following `## Release notes`. Without it, the default:
   - the changelog section of the version, when `CHANGELOG.md` in the project root has one: the first `## `
     heading that holds the version, label included (`## 1.3.0 — 2026-11-08`, `## [1.3.0] - 2026-11-08`, `## v1.3.0`) —
     the `## Release` steps of 4.1 wrote it — and every line after it up to the next `## ` heading or the end of the
     file. The notes take its lines as they are, without the heading: the section and the notes are one text. A
     section with no lines counts as none;
   - no such section → one sentence: what the release brings; then the issues of the release grouped by type — new
     features, fixes, everything else — one line each: the result for the user, not the implementation, ending
     with ` (#N)`; an empty group is left out;
   - the compare link `https://github.com/<repo>/compare/<previousTag>...<tag>` — left out when `previousTag` is
     null or `git tag --list <previousTag>` prints nothing (the previous release was never tagged);
   - the link to the milestone.

   Never put secrets, internal addresses or people's names in the notes. Notes taken from the changelog section
   follow the rule in both places: take such a line out of the section too, so the two stay one text.

## 5. Gate

One message with:

- the version (with «pre-release» when it has a label), the tag (or «no tag») and the milestone link; a milestone that has a branch: the merge made in
  step 2, or «already merged». A lower open milestone without a branch → name it: it stays open, and what is
  committed for it in this branch ships with this release;
- the issues of the release, one line each, and what step 3 did with the others;
- the files (`git status --short`) and a short summary of the diff, or «no release commit»;
- the commit message, following `config.commit` and `## Release`;
- the notes, in full, with `githubRelease`. Notes taken from the changelog section are shown once, headed with
  where the text goes — «`CHANGELOG.md`, section X.Y.Z, and the GitHub Release notes» — and the changelog section
  is not shown again in the diff summary; the links that follow it go to the notes only;
- what follows: the tag, the local branch of the milestone deleted (step 6.4), the draft, the push (`release.push`: the branch and the tag, to the repository), the
  `## Ship` steps or «push is yours», the release steps of the issues (step 3), each with its issue and with what
  it changes in `## Ship`, who publishes and closes the milestone.

Wait for the user's «ok». Anything else is feedback: apply it and show the gate again; feedback on a text shared
with the changelog changes the section in `CHANGELOG.md` and the notes file alike. Write nothing more before
the «ok». `auto` → no wait: the message becomes part of the report.

## 6. Commit and tag

1. A release commit → run the `gh-tasks:commit` skill without `#N`; the «ok» of step 5 is its approval (under
   `auto`, the run of the release is).
2. A tag in the config → `git tag -a <tag> -m "<tag>"` on HEAD.
3. The `## Release` steps that need the commit.
4. The milestone has a branch and it is merged (`branchState: "merged"`, or merged in step 2) →
   `git branch -d <title>`: from here on the name belongs to the tag alone. Never `-D`. Git refuses — a branch
   with an upstream is kept until its commits are on the remote branch → show its message and go on: the
   branch stays, the user deletes it, and the report says so. A remote branch is the user's: never deleted, never
   pushed.

## 7. Draft

With `githubRelease`:
`node "${CLAUDE_PLUGIN_ROOT}/scripts/release.mjs" draft --project "${CLAUDE_PROJECT_DIR}" --title <title> --file <notes>`.
It creates the draft, or rewrites the notes of an existing one — a pre-release when the title has a label, and
`publish` keeps it one; a draft needs no tag on GitHub. The draft is named
by the tag, and the script finds it by that name after the tag push, when GitHub shows it as `untagged-…`: never
create a second draft or rename one by hand.

`emptyRepo: true` → skip the draft here and keep the notes file: GitHub holds no release in a repository without
commits, and `release.mjs draft` refuses there with «push the release first». The draft is written once the tag is
on GitHub: at the end of step 8, or in step 9 of a later run.

## 8. Ship

1. `release.push` →
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/release.mjs" push --project "${CLAUDE_PROJECT_DIR}" --title <title>`. It pushes
   the current branch and the tag over HTTPS as the project's gh account, plain refs only. It refuses while HEAD is
   not on a branch, or the tag is missing, already on GitHub or not at HEAD: show its reason and stop. A rejected push
   (GitHub has commits the branch lacks) goes to the user: never force, pull or rebase to get it through.
2. Follow `## Ship`: the project's steps that take the release out of the machine (a push over its own channel, a
   deploy trigger), as the release steps of the issues change them for this release. Its failure → show it, stop:
   the next run continues from the state.
3. Run the unticked release steps of the issues (step 3) in order, `auto` included: they were written into the
   tasks on purpose. They need the release out of the machine: with neither `release.push` nor `## Ship` steps they
   wait for the run after the user's push (the publish stage). A step that needs a value only the user knows is asked. Each step that succeeds → tick its item
   in the issue body (`gh.mjs … issue edit N --body-file <file>`, the rest of the body unchanged), so no later run
   repeats it. A failure → show it with its issue, stop: the next run continues from the state and runs the
   unticked ones.

Neither `release.push` nor `## Ship` steps → the push is the user's. Without a tag, go on to step 9. With a tag:
say «Push the release commit and the tag (`<tag>`), then run `/gh-tasks:release <title>` again», and stop here with a short
report (the commit, the tag, the draft link, or «the draft follows the push» when step 7 skipped it). Never push in
any other way than `release.mjs push`.

After the push and `## Ship`, with a tag, run `release.mjs status` again: the tag on GitHub → the draft that step 7
skipped (`release.mjs draft` with the notes file), then step 9; not yet → say what the ship steps reported and stop.

## 9. Publish and close

- `publishedBy: "ci"` → the project's CI publishes the release and closes the milestone: do neither; say so and
  go on to step 10.
- With `githubRelease`:
  `node "${CLAUDE_PLUGIN_ROOT}/scripts/release.mjs" publish --project "${CLAUDE_PROJECT_DIR}" --title <title>`. It
  refuses while the tag is missing on GitHub or is not the local one; show its reason and stop. A missing draft
  (the release was prepared before GitHub Releases were turned on, or while the repository was empty) → write the notes as in step 4.2 — the
  changelog section of the version is in the release commit by then, so the default takes it — run
  `release.mjs draft`, then `publish`.
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/milestone.mjs" close --project "${CLAUDE_PROJECT_DIR}" --title <title>`, unless
  it is closed already. It refuses while the milestone has open issues: GitHub lists issues by milestone with a delay
  of a few seconds, so after step 3 run it once more before reporting the failure.

The notes were approved at the gate of the prepare stage; a later run publishes without a new gate.

## 10. After release

Follow `## After release`. Then collect the open checklists the release left: for each issue of the release, the
`<!-- gh-tasks:after-release -->` section of its body (`gh.mjs … issue view N --json body`) with unchecked items.

## 11. Report

- The version, the release commit (`git log --oneline -1`) or «no release commit», the tag, the release link and
  its state, the milestone link and its state.
- A milestone that had a branch: the merge commit or «already merged», and the local branch — deleted, or kept
  with git's reason; its remote branch, if there is one, is the user's to delete.
- The push (`release.push`), the `## Ship` steps, the release steps of the issues (by issue) and the
  `## After release` steps run, with their results; a release step left unticked, with its issue.
- The open after-release checklists, by issue: they are checked after the deploy.
- What is left to the user: the push (without `release.push` and ship steps, when the run stopped there),
  anything a project step left. End with the next command: `/gh-tasks:release <title>` when the run stopped before publishing;
  otherwise `/gh-tasks:next-task` when another milestone is open and is the current one here, else
  `/gh-tasks:plan-version`.
