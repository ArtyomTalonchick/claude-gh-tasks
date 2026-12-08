---
name: plan-version
description: Plan a release as a GitHub milestone — pick and order the open issues, write the milestone description, assign the issues. Plans the current milestone or the next version, or the milestone given by title next to other open ones; `branch` puts it into a git branch of its own. Run as /gh-tasks:plan-version [auto] [vX.Y.Z] [branch]; needs milestones on in the gh-tasks config.
argument-hint: "[auto] [vX.Y.Z] [branch]"
allowed-tools: >-
  Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config.mjs" *)
  Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/milestone.mjs" *)
  PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/config.mjs" *)
  PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/milestone.mjs" *)
  Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" *)
  PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" *)
  Bash(git status *) PowerShell(git status *)
  Bash(git branch *) PowerShell(git branch *)
  Bash(git switch *) PowerShell(git switch *)
---

# gh-tasks plan-version

Arguments: `$ARGUMENTS` — any of `auto`, a milestone title (`vX.Y.Z`, `vX.Y` or `vX.Y.Z-<label>`) and the word
`branch`, in any order. Anything else → show the usage `plan-version [auto] [vX.Y.Z] [branch]`, stop.

- `auto`: no gate (step 6).
- A title: plan that milestone; without one, the current milestone or a new one (step 2).
- `branch`: the planned milestone gets a git branch of its own, named as its title, and the run ends in it
  (step 7).

Run the plugin scripts exactly as written, quotes included:
`node "${CLAUDE_PLUGIN_ROOT}/scripts/milestone.mjs" <command> --project "${CLAUDE_PROJECT_DIR}" …`. Talk to the user in
their language; the milestone description, titles and comments are in `config.language`.

Every other GitHub call goes through `node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" --project "${CLAUDE_PROJECT_DIR}"`,
written exactly as below, never plain `gh`: the wrapper runs as the project's gh account.

## 1. Config

`node "${CLAUDE_PLUGIN_ROOT}/scripts/config.mjs" check --project "${CLAUDE_PROJECT_DIR}"`. Non-zero exit → show the
errors, say «Run `/gh-tasks:setup` first», stop. `milestones: false` → «Milestones are off in this project — use
`/gh-tasks:next-task`», stop.

Read the `## Plan version` section of `${CLAUDE_PROJECT_DIR}/.claude/gh-tasks/rules.md` and follow it while choosing
the scope. A missing file or heading is skipped silently.

## 2. Target

`milestone.mjs current` prints JSON: `branch` (the current branch, null on a detached HEAD), `milestone` (the current
milestone or null) and `others` (the other open release milestones). A milestone is
`{ title, number, url, openIssues, closedIssues, branch }`; `branch` is the local branch named as its title — the
milestone lives there — or null.

The **target** is the milestone this run plans:

- No title → the current milestone: **replan** it. None → a **new** one: the version is the first stdout line of
  `milestone.mjs next-version`, also when other milestones are open in branches of their own. Exit code 2 → no
  release milestone exists yet: ask the user for the first version, also under `auto`.
- A title → it must match `vX.Y`, `vX.Y.Z` or `vX.Y.Z-<label>` (a pre-release of `vX.Y.Z`, the label in semver
  form: letters, digits, dots, hyphens; `vX.Y-<label>` is refused), else stop. An open milestone of that version
  (`v1.2` is `v1.2.0`; `v1.2.0-rc` is another version), current or not → **replan** it under its own title. A closed one (`milestone.mjs list`) → «`<title>` is released
  and is not replanned», stop, also under `auto`. No milestone of that version → a **new** one with this title.

Replan: `milestone.mjs show --title <it>` gives its description and issues; the version stays. A new milestone: the
user may change the version at the gate; it must match one of these forms and not exist yet in either form.
`next-version` never proposes a label: a pre-release is planned by its title (`plan-version v0.5.0-plugin`).

The branch of the target: for a replan the `branch` field; for a new milestone `git branch --list <version>`, which
prints the name when a local branch is named so.

The target **is the current milestone** when `milestone.mjs current` would name it once this run ends:

- `branch` is given and the run can switch to it (below): the run ends in the branch of the target;
- else the target has a branch: only when it is the current branch;
- else, without a branch: when the current milestone is not bound to the current branch and no open milestone
  without a branch has a lower version — a replan of the current milestone, or a new one below it or with none.

With `branch`, settle before the gate what step 7 does:

- no local branch named as the target → it is created from HEAD; uncommitted changes go along;
- that branch is the current one → nothing to do;
- it exists and is not the current one → the run switches to it. With uncommitted changes
  (`git status --porcelain`) → not switched: say so; the target is then current only by the rules without
  `branch`.

## 3. Candidates

`node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" --project "${CLAUDE_PROJECT_DIR}" issue list --state open --limit 200 --json number,title,labels,milestone,body`.
Candidates: open issues with no milestone, plus the issues of the target. Issues of the other open milestones are
not candidates: they are never moved or triaged here, and the gate lists them as planned elsewhere.

- Untriaged candidates (`status:inbox`, or missing a `type:*`, `prio:*` or `size:*` label) go through steps 2–5 of
  `${CLAUDE_PLUGIN_ROOT}/skills/triage/SKILL.md` first. Without `auto` nothing is written yet: their triage table is
  part of the gate in step 6. With `auto` they are triaged as `triage auto` does.
- Only when the target is the current milestone: issues closed as completed with no milestone since the previous
  milestone was closed ship in this release: assign them too and list them in the gate under «Already done». Find
  them with
  `node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" --project "${CLAUDE_PROJECT_DIR}" issue list --state closed --search "no:milestone reason:completed closed:>=<its release time>"`,
  the time as `milestone.mjs list` prints it. For another target they stay without a milestone.
- Always in when the target is the current milestone: `status:in-progress`, `prio:critical`. For another target
  they are candidates like any other, and one left out is named in the gate with the reason.
- Always out: `prio:backlog`, issues whose triage outcome is «duplicate» or «not doing».

## 4. Carry-over

The most recently closed release milestone: `milestone.mjs show --title <it>`. Its sections «Deliberately not in
this release», «Next, by themes» and «Hard dependencies» are input for the theme and the order. Issues named there
and still open are candidates like any other.

## 5. Scope and order

- One coherent theme, plus small items close to it in code. A release the user can finish; `## Plan version` may
  set the size.
- Batch issues that touch the same code next to each other.
- Dependencies are explicit: a task goes below everything it depends on, and each pair is listed under «Hard
  dependencies».
- Groups, top-down: **Core** (the theme), **Quick** (small items near it), **If time remains**, **Waits for the
  user** (needs an action or an answer only the user can give) last.
- Every candidate left out goes under «Deliberately not in this release» with the reason; themes for later go under
  «Next, by themes».

## 6. Gate

Without `auto`: one message with

- version, new or replanned, theme in one sentence, the agreed date if the user gave one;
- the branch: where the milestone lives, and with `branch` what step 7 does; when the target is not the current
  milestone, which one is;
- the groups in order, one line per issue: what and why here;
- what is left out and why;
- planned elsewhere: one line per other open milestone — title, its branch if any, its open issues;
- the triage table of step 3 (#, new title, labels, outcome), if any;
- open questions, one line each.

Write nothing until the user says «yes». The user may change single items; show only what changed and ask again.

With `auto`: no gate; go to step 7. Closing issues proposed by triage is never automatic: ask about them in the
report.

## 7. Write

1. Triaged issues of step 3: write them as step 7 of the triage skill.
2. The description: fill `${CLAUDE_PLUGIN_ROOT}/skills/plan-version/templates/milestone.md`, headings and fixed
   lines translated to `config.language`; drop empty groups and sections. Write it to a temporary file outside the
   project (the session scratch directory or the OS temp directory) with the Write tool, not a shell heredoc.
3. New milestone: `milestone.mjs create --title <version> --file <file>`, plus `--due <YYYY-MM-DD>` with an agreed
   date. Replan: `milestone.mjs describe --title <version> --file <file>`.
4. Delete the temporary file.
5. Each issue in the groups:
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" --project "${CLAUDE_PROJECT_DIR}" issue edit N --milestone <version>`.
   Each issue of the target now left out:
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/gh.mjs" --project "${CLAUDE_PROJECT_DIR}" issue edit N --remove-milestone`.
6. Verify: `milestone.mjs show --title <version>` lists exactly the issues of the description. GitHub lists issues
   by milestone with a delay of a few seconds: on a mismatch run `show` once more, and only then fix it, not report
   it.
7. With `branch`, as settled in step 2: `git switch -c <version>` creates the branch from HEAD and switches to it;
   an existing one: `git switch <version>`. Never `--force`, `--discard-changes` or a stash: when git refuses, show
   its message — the milestone is written, the branch is the user's to settle.

## 8. Report

The milestone link, the number of issues per group, what was left out; with `branch`, the branch the milestone
lives in and the branch the run ends in. Under `auto` also the version, the theme and every issue with its group, so
the user can correct any choice; then the proposed closings, if any, as one question.

End with the next command: `/gh-tasks:next-task` when the planned milestone is the current one. Otherwise say which
milestone `/gh-tasks:next-task` takes here, and for a planned milestone that lives in another branch:
`git switch <version>` first.
