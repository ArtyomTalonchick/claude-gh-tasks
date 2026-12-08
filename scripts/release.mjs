/*
 * The GitHub side of a release: where it stands, the draft and its publication.
 *
 *   node scripts/release.mjs status  --project <dir> [--title v1.3.9]
 *   node scripts/release.mjs draft   --project <dir> --title v1.3.9 --file notes.md
 *   node scripts/release.mjs publish --project <dir> --title v1.3.9
 *   node scripts/release.mjs push    --project <dir> --title v1.3.9
 *
 * status prints JSON: the milestone of the release (the given title; else the current milestone — the open one bound
 * to the current branch, else the lowest open one without a branch — else the highest closed one), its `version`
 * (the title without `v`: X.Y.Z, X.Y.Z-<label> for vX.Y.Z-<label>), `prerelease` (the title has a label), its tag
 * (`release.tag` of the config), the local tag and whether it is at HEAD, the tag on GitHub, the GitHub Release
 * (none / draft / published), and the tag of the highest closed release milestone below it (releaseCore
 * getPreviousTag). The tags and the release are null when the config has no tag or no GitHub Releases. It also
 * prints `branch` (the current branch, null when detached), `milestone.branch` (the local branch named as the
 * title, or null) and `branchState`: "none", "current" (the milestone lives in the current branch), "merged" (its
 * branch is an ancestor of HEAD) or "unmerged" (releaseCore getBranchState). `emptyRepo` is true when GitHub answers
 * the tag lookup or the release list with 409 «Git Repository is empty» (releaseCore isEmptyRepoError): the
 * repository has no commits, so the tag on GitHub and the release read as missing.
 *
 * draft creates the draft release of the tag with the notes from the file, or rewrites the notes of the existing
 * draft; a milestone with a label makes a pre-release, and publish keeps it one. A draft needs no tag on GitHub, but
 * the repository needs a commit: on an empty one it refuses until the push (releaseCore getDraftRefusal). publish
 * turns the draft into a release only when its tag is on GitHub and is the local tag (releaseCore getPublishRefusal).
 * GitHub renames the tag of a draft to `untagged-…` once the tag is pushed: the draft is then found by its name, which
 * is the tag (releaseCore findRelease), and both draft and publish write `tag_name` back.
 *
 * push sends the current branch and the release tag to GitHub over HTTPS as the project's gh account
 * (`release.push`): the token goes to that one git call through an inline credential helper and the environment, git
 * config stays as it is, and `origin` may stay SSH. Never force, and full ref names only (`refs/heads/<branch>`,
 * `refs/tags/<tag>`): a branch and a tag may share a name (releaseCore buildPushArgs). It refuses while the tag is
 * missing, on GitHub already or not at HEAD (getPushRefusal). After the push it moves `origin/<branch>` when
 * `origin` is the same repository, so `git status` shows the branch up to date.
 *
 * Why a wrapper: as in milestone.mjs, `gh api` stays denied and only releaseCore builds the API paths.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { run, runIfMain } from "./cli.mjs";
import { loadConfig, parseRepoFromRemote } from "./config.mjs";
import { ghEnv } from "./gh.mjs";
import { readBranches } from "./milestone.mjs";
import {
    buildApiArgs, findMilestone, getMilestoneBranch, getVersionString, isMilestoneTitle, MILESTONE_TITLE_FORMS,
    PAGE_SIZE as MILESTONE_PAGE_SIZE,
} from "./milestoneCore.mjs";
import {
    buildPushArgs, buildReleaseApiArgs, explainPushFailure, findRelease, findRemoteTag, getBranchState,
    getDraftPayload, getDraftRefusal, getPreviousTag, getPublishPayload, getPublishRefusal, getPushRefusal,
    getReleaseState, getTagName, isEmptyRepoError, isPrerelease, PAGE_SIZE, pickReleaseMilestone, PUSH_TOKEN_VARIABLE,
} from "./releaseCore.mjs";

// what a read gives instead of its data when the repository has no commits on GitHub
const EMPTY_REPO = Symbol("empty repository");

const createContext = (args) => {
    const projectDir = path.resolve(args.project);
    const { config, errors, warnings } = loadConfig(projectDir);
    warnings.forEach((warning) => console.error(`warning: ${warning}`));
    if (errors.length) throw new Error(`${errors.join("\n")}\nRun /gh-tasks:setup to create or fix the config.`);
    if (!config.milestones) throw new Error("milestones are off in .claude/gh-tasks/config.json (\"milestones\": false)");
    const { repo } = config;
    const env = ghEnv(projectDir);
    const gh = (ghArgs, payload) => JSON.parse(run("gh", ghArgs, {
        input: payload === undefined ? undefined : JSON.stringify(payload),
        env,
    }));
    const git = (gitArgs) => run("git", ["-C", projectDir, ...gitArgs]).trim();

    const getAllPages = (buildArgs, pageSize) => {
        const items = [];
        for (let page = 1; ; page += 1) {
            const batch = gh(buildArgs(page));
            items.push(...batch);
            if (batch.length < pageSize) return items;
        }
    };

    const getMilestone = () => {
        const milestones = getAllPages((page) => buildApiArgs("GET", repo, { page }), MILESTONE_PAGE_SIZE);
        if (args.title !== undefined) {
            if (!isMilestoneTitle(args.title)) {
                throw new Error(`a milestone is named ${MILESTONE_TITLE_FORMS}, got ${args.title}`);
            }
            const milestone = findMilestone(milestones, args.title);
            if (!milestone) throw new Error(`no milestone ${args.title}`);
            return { milestone, milestones };
        }
        const milestone = pickReleaseMilestone(milestones, readBranches(projectDir));
        if (!milestone) throw new Error("no release milestone: plan one with /gh-tasks:plan-version");
        return { milestone, milestones };
    };

    const getRelease = (tag) => findRelease(
        getAllPages((page) => buildReleaseApiArgs("list", repo, { page }), PAGE_SIZE),
        tag,
    );

    // the object the local tag ref points to: the tag object of an annotated tag, as GitHub reports it too
    const getLocalTag = (tag) => {
        try {
            return git(["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`]);
        } catch {
            return null;
        }
    };

    // a repository without commits answers 409 to both reads: it holds no tag and no release. Any other failure stops
    const readUnlessEmpty = (read) => {
        try {
            return read();
        } catch (error) {
            if (isEmptyRepoError(error.message)) return EMPTY_REPO;
            throw error;
        }
    };

    const getState = () => {
        const { milestone, milestones } = getMilestone();
        const tag = getTagName(config.release.tag, milestone.title);
        const previousTag = getPreviousTag(config.release.tag, milestones, milestone.title);
        const localTag = tag && getLocalTag(tag);
        const tagAtHead = localTag ? git(["rev-parse", `refs/tags/${tag}^{commit}`]) === git(["rev-parse", "HEAD"]) : null;
        const refs = tag ? readUnlessEmpty(() => gh(buildReleaseApiArgs("tag", repo, { tag }))) : [];
        const hasReleases = Boolean(tag && config.release.githubRelease && refs !== EMPTY_REPO);
        const release = hasReleases ? readUnlessEmpty(() => getRelease(tag)) : null;
        const emptyRepo = refs === EMPTY_REPO || release === EMPTY_REPO;
        return {
            milestone,
            tag,
            previousTag,
            localTag,
            tagAtHead,
            remoteTag: tag && refs !== EMPTY_REPO ? findRemoteTag(refs, tag) : null,
            release: release === EMPTY_REPO ? null : release,
            emptyRepo,
        };
    };

    // the branch of the milestone — the local branch named as its title — and where it stands against HEAD
    const getBranch = (milestone) => {
        const { branch, branches } = readBranches(projectDir);
        const milestoneBranch = getMilestoneBranch(milestone, branches);
        let isMerged = false;
        if (milestoneBranch && milestoneBranch !== branch) {
            try {
                git(["merge-base", "--is-ancestor", `refs/heads/${milestoneBranch}`, "HEAD"]);
                isMerged = true;
            } catch {
                // exit 1: the branch has commits HEAD lacks
            }
        }
        return { branch, milestoneBranch, branchState: getBranchState({ milestoneBranch, branch, isMerged }) };
    };

    return { config, repo, env, gh, git, projectDir, getState, getBranch };
};

const readNotes = (file) => {
    if (file === undefined) throw new Error("--file <notes file> is required");
    const text = fs.readFileSync(path.resolve(file), "utf8");
    const notes = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trim();
    if (!notes) throw new Error(`the notes file ${file} is empty`);
    return notes;
};

const requireGithubRelease = (config) => {
    if (!config.release.githubRelease) {
        throw new Error("GitHub Releases are off in .claude/gh-tasks/config.json (\"release.githubRelease\": false)");
    }
};

const isOriginRepo = (git, repo) => {
    try {
        return parseRepoFromRemote(git(["remote", "get-url", "origin"])) === repo;
    } catch {
        return false;
    }
};

const commands = {
    status: ({ config, getState, getBranch }) => {
        const { milestone, tag, previousTag, localTag, tagAtHead, remoteTag, release, emptyRepo } = getState();
        const { branch, milestoneBranch, branchState } = getBranch(milestone);
        console.log(JSON.stringify({
            branch,
            version: getVersionString(milestone.title),
            prerelease: isPrerelease(milestone.title),
            milestone: {
                title: milestone.title,
                state: milestone.state,
                url: milestone.html_url,
                openIssues: milestone.open_issues,
                closedIssues: milestone.closed_issues,
                branch: milestoneBranch,
            },
            branchState,
            tag,
            previousTag,
            localTag,
            tagAtHead,
            remoteTag,
            remoteTagIsLocal: remoteTag && localTag ? remoteTag === localTag : null,
            emptyRepo,
            githubRelease: config.release.githubRelease,
            publishedBy: config.release.publishedBy,
            release: config.release.githubRelease
                ? { state: getReleaseState(release), url: release?.html_url ?? null }
                : null,
        }, null, 2));
    },

    draft: ({ config, repo, gh, getState }, args) => {
        requireGithubRelease(config);
        if (args.title === undefined) throw new Error("--title vX.Y.Z is required");
        const notes = readNotes(args.file);
        const { milestone, tag, release, emptyRepo } = getState();
        const refusal = getDraftRefusal({ tag, release, emptyRepo });
        if (refusal) throw new Error(refusal);
        const apiArgs = release
            ? buildReleaseApiArgs("update", repo, { id: release.id, hasPayload: true })
            : buildReleaseApiArgs("create", repo, { hasPayload: true });
        const saved = gh(apiArgs, getDraftPayload(tag, notes, isPrerelease(milestone.title)));
        console.log(`${release ? "draft updated" : "draft created"}: ${tag} — ${saved.html_url}`);
    },

    publish: ({ config, repo, gh, getState }, args) => {
        requireGithubRelease(config);
        if (args.title === undefined) throw new Error("--title vX.Y.Z is required");
        const { milestone, tag, release, localTag, remoteTag } = getState();
        const refusal = getPublishRefusal({ tag, release, localTag, remoteTag });
        if (refusal) throw new Error(refusal);
        const published = gh(
            buildReleaseApiArgs("update", repo, { id: release.id, hasPayload: true }),
            getPublishPayload(tag, isPrerelease(milestone.title)),
        );
        console.log(`published: ${tag} — ${published.html_url}`);
    },

    push: ({ config, repo, env, git, projectDir, getState }, args) => {
        if (!config.release.push) {
            throw new Error("the release push is off in .claude/gh-tasks/config.json (\"release.push\": false)");
        }
        if (args.title === undefined) throw new Error("--title vX.Y.Z is required");
        const { branch } = readBranches(projectDir);
        const { tag, localTag, tagAtHead, remoteTag } = getState();
        const refusal = getPushRefusal({ branch, tag, localTag, tagAtHead, remoteTag });
        if (refusal) throw new Error(refusal);
        // GH_TOKEN is set when the project has an account; else the active gh account's token
        const token = env.GH_TOKEN || run("gh", ["auth", "token", "--hostname", "github.com"], { env }).trim();
        try {
            execFileSync("git", ["-C", projectDir, ...buildPushArgs(repo, { branch, tag })], {
                encoding: "utf8",
                stdio: ["ignore", "pipe", "pipe"],
                env: { ...process.env, [PUSH_TOKEN_VARIABLE]: token, GIT_TERMINAL_PROMPT: "0" },
            });
        } catch (error) {
            throw new Error(explainPushFailure(error.stderr ?? error.message, branch));
        }
        // a push by URL leaves the remote-tracking ref behind
        if (isOriginRepo(git, repo)) git(["update-ref", `refs/remotes/origin/${branch}`, "HEAD"]);
        console.log(`pushed to ${repo}: ${[branch, tag].filter(Boolean).join(", ")}`);
    },
};

const USAGE = `Usage: node release.mjs <${Object.keys(commands).join(" | ")}> --project <dir> `
    + "[--title vX.Y.Z] [--file <notes>]";

const main = () => {
    const { positionals: [command], values: args } = parseArgs({
        allowPositionals: true,
        options: {
            "project": { type: "string" },
            "title": { type: "string" },
            "file": { type: "string" },
        },
    });
    if (!Object.hasOwn(commands, command ?? "") || !args.project) throw new Error(USAGE);
    commands[command](createContext(args), args);
};

runIfMain(import.meta.url, main);
