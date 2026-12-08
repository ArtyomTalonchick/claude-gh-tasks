# gh-tasks

A Claude Code plugin that runs a project's task tracker in GitHub Issues:
triage incoming issues → plan a release as a milestone → take the next task through to a commit → close it →
release the milestone.

Skills: `/gh-tasks:setup`, `/gh-tasks:triage`, `/gh-tasks:plan-version`, `/gh-tasks:next-task`, `/gh-tasks:commit`,
`/gh-tasks:release`.

Released versions and their changes: [`CHANGELOG.md`](CHANGELOG.md).

## Requirements

- [GitHub CLI](https://cli.github.com) 2.70 or newer, logged in (`gh auth login`).
- Node.js 20 or newer.
- A git repository whose `origin` points to GitHub (or `repo` set in the config).

## Install

```
/plugin marketplace add ArtyomTalonchick/claude-gh-tasks
/plugin install gh-tasks@gh-tasks      # choose the project scope
/gh-tasks:setup
```

The project scope writes the plugin into the project `.claude/settings.json`, so everyone who clones the
repository gets it. `/gh-tasks:setup` asks its questions in one message, each with a proposed answer — reply «ok»
or change single items. It then:

- writes `.claude/gh-tasks/config.json` and creates `.claude/gh-tasks/rules.md` with empty headings;
- with several gh accounts logged in, asks which one this project uses — proposing one that can see the
  repository when the active one cannot — and writes it to the git-ignored `.claude/gh-tasks/config.local.json`;
- merges the permissions below into `.claude/settings.json`, before its first write to GitHub;
- creates the labels `status:*`, `type:*`, `prio:*`, `size:*` and lists the labels it does not own; it deletes
  only the ones you name;
- adds a short gh-tasks note to the project `CLAUDE.md`;
- with milestones on, offers to create the first milestone.

`/gh-tasks:setup auto` takes every proposed value without questions and deletes nothing. Run `setup` again at any
time: it only adds or updates.

## Update

```
claude plugin marketplace update gh-tasks
claude plugin update gh-tasks@gh-tasks --scope project
```

The first command refreshes the marketplace from GitHub, the second updates the plugin in the project; restart
Claude Code to apply it. An update arrives only when the release's `version` is higher than the installed one —
`claude plugin list` shows the installed version, [`CHANGELOG.md`](CHANGELOG.md) what changed.

## The cycle

1. **Create issues** — on GitHub by hand, or ask Claude in chat; an issue created from chat gets `status:inbox`.
   Claude creates it through the plugin's `scripts/gh.mjs`, so it is written as the project's gh account.
   An open issue with `status:inbox`, or without a type, priority or size label, is untriaged.
2. **`/gh-tasks:triage [auto] [#N]`** — rewrites each untriaged issue by the body template (What, Where, Done
   when, Notes; the original text is kept in a collapsed block), sets type, priority and size, and proposes to
   close duplicates and pointless issues. It shows a table and waits for «ok»; `auto` writes the triaged issues
   without waiting. Closing always waits for your word. `prio:backlog` is set only by you.
3. **`/gh-tasks:plan-version [auto] [vX.Y.Z] [branch]`** — milestones only. Picks the open issues for a release,
   orders them, writes the milestone description and assigns the issues after your «ok»; `auto` writes without
   waiting. Untriaged candidates are triaged first. Without a title it replans the current milestone, or plans the
   next version when there is none. With a title it plans that milestone — a new one, or an open one — next to the
   other open milestones, whose issues it leaves alone: a roadmap of several versions, a hotfix beside a big
   release. `branch` creates a local git branch named as the milestone (`v1.4.0`) from HEAD and switches to it:
   the milestone lives in that branch, and the current milestone is the one of the branch you are on, else the
   lowest open one without a branch. A milestone is titled `vX.Y.Z`, `vX.Y` (= `vX.Y.0`) or `vX.Y.Z-<label>`:
   a pre-release of `vX.Y.Z` (label in semver form, e.g. `v0.5.0-plugin`), so one version can ship in two steps.
   It comes before its version and does not release it: after `v0.5.0-plugin` the next version is still `v0.5.0`.
4. **`/gh-tasks:next-task [plan] [auto] [loop] [#N | bug | feature | ops | wish]`** — takes the next issue: the
   first open one in the description of the current milestone — the one of the branch you are on, else the lowest
   open one without a branch — then that milestone's other issues, then the issues without a milestone by
   priority, type and age. Issues of other open milestones are left alone, so a big milestone in its branch and
   hotfixes in `main` go in parallel; `#N` from another milestone is moved only on your word. In a milestone branch
   it tells you when the base branch has commits the branch lacks. It marks the issue
   `status:in-progress`, plans, writes the change, runs the `checks`, shows the diff and the commit message and
   waits for «ok», then commits through `gh-tasks:commit` and closes the issue.
   - `plan` — also waits for «ok» on the plan (by default the plan is shown only when there are questions).
   - `auto` — no gates: commits once the checks pass. It needs `checks` in the config, stops on a dirty tree or a
     task left `status:in-progress`, skips `type:ops` tasks and tasks with open questions, and writes new
     questions into the issue instead of asking. An issue given as `#N` is taken anyway: its questions are asked
     in chat. `plan auto` keeps the plan gate only.
   - `loop` — goes on to the next task after each commit, until no task is left or you answer «ok, stop».
   - `auto loop` — closes the whole current milestone, deciding open questions itself, each task in a subagent,
     then releases it as `/gh-tasks:release auto` does. A milestone that lives in a branch is not released from
     there: the report says how to release it from the base branch.
   - Checks still failing after 3 fix attempts → it stops and leaves the change uncommitted.
5. **`/gh-tasks:commit [#N]`** — commits the current change in the project's format, staging the task's files by
   explicit paths, only after you approve this exact commit. `next-task` commits only through it.
6. **`/gh-tasks:release [auto] [vX.Y.Z]`** — milestones only, run by you. Releases the current milestone, or the
   one given by title: a hotfix milestone in `main` is released while a higher one stays open. A milestone that
   lives in a branch is released by its title from the branch you release from (`/gh-tasks:release v1.4.0` in
   `main`; in its own branch the run stops and says so): a branch not merged yet is merged with
   `git merge --no-ff` after your «ok» — a conflict aborts the merge, and you resolve it in the milestone branch —
   and the merged local branch is deleted once the tag exists, so the tag name is unambiguous; a remote branch is
   yours. An issue still in progress stops the release; each other open issue is removed from the milestone or closed, as you say. It runs the
   release steps of `rules.md → ## Release` (checks, version bump, changelog), writes the GitHub Release notes
   (by default the `CHANGELOG.md` section of the version, so the changelog and the release say the same, else the
   issues by type; then the compare and milestone links), shows the version, the issues, the diff, the commit message and the notes, and after your «ok» commits, tags
   (`release.tag`) and creates a draft GitHub Release (`release.githubRelease`) — a pre-release for a title with a
   label, whose version and tag keep it (`0.5.0-plugin`, `v0.5.0-plugin`). Then the release leaves the
   machine: with `release.push` it pushes the branch and the tag over HTTPS as the project's gh account, then the
   `## Ship` steps run (a deploy); without it the `## Ship` steps push, or you push the commit and the tag and run
   `/gh-tasks:release <title>` again. Steps only this release needs come from its issues — the «Release steps» section
   (`<!-- gh-tasks:release-steps -->`) that `next-task` writes — and run after `## Ship`, or in its place when they
   say so; each is ticked in the issue once it ran. Once
   the tag is on GitHub it publishes the draft and closes the milestone — unless `publishedBy` is `ci`, then your
   CI does both. Last, the `## After release` steps and the open «After release» checklists of the release's
   issues. `auto` skips the gate; questions only you can answer are still asked.

The plugin's own commands never pull or fetch, and push only the release with `release.push`: plain refs, never
force — a rejected push goes back to you. Without `release.push` the remote is yours, or the `## Ship` steps you
write.

## Configuration

`.claude/gh-tasks/config.json` holds what a field can express:

| Field | Meaning | Default |
|---|---|---|
| `repo` | `owner/name` of the GitHub repository | parsed from `git remote get-url origin` |
| `language` | language of issues, milestones and comments; chat follows you | `en` |
| `milestones` | plan releases as milestones; `false` turns off `plan-version` and `next-task` orders by labels | `true` |
| `version` | `{ "scheme": "patch" }` (highest release milestone + 1 on patch, titled `vX.Y.Z`), `{ "scheme": "minor" }` (+ 1 on minor, titled `vX.Y`) or `{ "scheme": "command", "command": "…" }` that prints the next version on its first stdout line | `patch` |
| `checks` | commands run before a change is shown, e.g. `["npm run lint", "npm test"]` | `[]` |
| `commit` | `format`, `example`, `types` and `trailers` of commit messages | `type(scope): subject`, no trailers |
| `issueTemplate.extraLines` | extra lines of the issue body template, e.g. «Who is affected» | `[]` |
| `release.tag` | the release tag, `{version}` being `X.Y.Z`, or `X.Y.Z-<label>` for a pre-release; `false` — no tag | `v{version}` |
| `release.githubRelease` | draft a GitHub Release with notes and publish it once the tag is on GitHub | `false` |
| `release.publishedBy` | `skill`, or `ci` when the project's CI publishes the release and closes the milestone | `skill` |
| `release.push` | `release` pushes the current branch and the tag over HTTPS as the project's gh account, never force | `false` |

`.claude/gh-tasks/config.local.json` is per user and git-ignored: `{ "account": "<login>" }` is the gh account the
plugin acts as in this project. Every GitHub call of the plugin goes through `scripts/gh.mjs`, which runs `gh` with
that account's stored token for its own process only — the active gh account stays as it is, so sessions in
different projects do not get in each other's way. No file or no `account` → the active account is used. Every
`gh.mjs` call runs against `config.repo`, so a project with several remotes works without `gh repo set-default`.

`.claude/gh-tasks/rules.md` holds what a field cannot express: prose rules under fixed headings (`## Pick`,
`## Plan`, `## Implement`, `## Verify`, `## Commit`, `## After commit`, `## Close`, `## Triage`,
`## Plan version`, `## Release`, `## Release notes`, `## Ship`, `## After release`), each read by a skill at a fixed moment, in any language. An empty heading is skipped. The
contract and an example for each heading: [`docs/extension-points.md`](docs/extension-points.md).

## Permissions

`setup` adds to the project `.claude/settings.json` (the `PowerShell(...)` twins only on Windows):

- **allow** — `gh issue *`, `gh label *`, `gh search issues *` and the plugin scripts `config.mjs`, `labels.mjs`,
  `milestone.mjs`, `release.mjs`, `gh.mjs`, so the cycle runs without a prompt on every call;
- **deny** — `gh api *`, `gh repo *`, `gh pr *`, `gh workflow *`, `gh secret *`, `gh variable *`, `gh auth *`.

`gh api` is denied because its token can do anything and a permission rule cannot narrow it to one endpoint.
Milestones go through `scripts/milestone.mjs` instead, which only reaches `repos/<repo>/milestones`, and releases
through `scripts/release.mjs`, which only reaches `repos/<repo>/releases` and reads the tag refs; it publishes a
draft only when its tag is on GitHub and is the local one. `gh.mjs` runs
only `gh issue` (except `delete` and `transfer`), `gh label` (except `delete`: labels are deleted only by
`labels.mjs apply --delete`) and `gh search issues`.

Commands your `rules.md` steps run (`npm version`, a ship script, …) would ask for permission on every call. `setup`
lists an allow rule for each one and adds the ones you confirm; `setup auto` only lists them.

## Development

`claude plugin marketplace add ./claude-gh-tasks` from the parent folder loads the plugin in place;
`/reload-plugins` picks up edits, with no update or version bump. Run `npm test`, `npm run lint` and
`claude plugin validate .` after a change. CI (`.github/workflows/ci.yml`) runs the same checks, with `--strict`
validation, on every push to `main` and pull request.
