/*
 * Pure release mechanics for `release.mjs`. This is the only place that builds a `gh api` call for releases and tags:
 * the paths are `repos/<repo>/releases[/<id>]` and `repos/<repo>/git/matching-refs/tags/<tag>`, each with a fixed
 * method, so the script can be allowed while `gh api` itself stays denied. There is no delete on purpose. The push of
 * the release is built here too: the branch and the tag by full ref name, over HTTPS. The answer of a repository
 * without commits is recognised here (isEmptyRepoError).
 */
import { isRepo } from "./config.mjs";
import {
    compareVersions, getVersionString, hasLabel, isMilestoneTitle, MILESTONE_TITLE_FORMS, pickCurrentMilestone,
} from "./milestoneCore.mjs";

// A tag name as the config can build it: no slashes, no "..", no leading dot or hyphen
const TAG_PATTERN = /^(?![.-])(?!.*\.\.)[A-Za-z0-9._-]+$/;

export const isTagName = (tag) => typeof tag === "string" && TAG_PATTERN.test(tag);

/**
 * `release.tag` and a milestone title → the tag name: "v{version}" + "v1.3" → "v1.3.0", + "v0.5.0-plugin" →
 * "v0.5.0-plugin"; no tag → null
 */
export const getTagName = (template, title) => {
    if (template === false) return null;
    const version = getVersionString(title);
    if (!version) throw new Error(`a milestone is named ${MILESTONE_TITLE_FORMS}, got ${title}`);
    return template.replace("{version}", version);
};

/** A milestone with a label (vX.Y.Z-<label>) is released as a GitHub pre-release */
export const isPrerelease = (title) => hasLabel(title);

export const PAGE_SIZE = 100;

// action → method and path; the payload of create and update goes to stdin
const ACTIONS = {
    list: { method: "GET", path: (repo, { page }) => `repos/${repo}/releases?per_page=${PAGE_SIZE}&page=${page}` },
    create: { method: "POST", path: (repo) => `repos/${repo}/releases` },
    update: { method: "PATCH", path: (repo, { id }) => `repos/${repo}/releases/${id}` },
    tag: { method: "GET", path: (repo, { tag }) => `repos/${repo}/git/matching-refs/tags/${tag}` },
};

/**
 * Arguments for `gh api`.
 * @param {"list" | "create" | "update" | "tag"} action
 * @param {string} repo
 * @param {{ id?: number, page?: number, tag?: string, hasPayload?: boolean }} [options]
 */
export const buildReleaseApiArgs = (action, repo, { id, page = 1, tag, hasPayload = false } = {}) => {
    const spec = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
    if (!spec) throw new Error(`release action ${action} is not allowed`);
    if (!isRepo(repo)) throw new Error(`the repository must be "owner/name", got ${JSON.stringify(repo)}`);
    if (action === "list" && !(Number.isInteger(page) && page > 0)) {
        throw new Error(`a page must be a positive integer, got ${page}`);
    }
    if (action === "update" && !(Number.isInteger(id) && id > 0)) {
        throw new Error(`a release id must be a positive integer, got ${JSON.stringify(id)}`);
    }
    if (action === "tag" && !isTagName(tag)) throw new Error(`not a tag name: ${JSON.stringify(tag)}`);
    return [
        "api", spec.path(repo, { id, page, tag }),
        "--method", spec.method,
        "-H", "Accept: application/vnd.github+json",
        ...(hasPayload ? ["--input", "-"] : []),
    ];
};

// GitHub renames the tag of a draft to `untagged-<hash>` once the tag itself is pushed
const UNLINKED_TAG_PREFIX = "untagged-";

const isUnlinkedDraft = (release, tag) => release.draft === true && release.name === tag
    && typeof release.tag_name === "string" && release.tag_name.startsWith(UNLINKED_TAG_PREFIX);

// newest first: by creation time, then by id
const compareNewestFirst = (a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
    || (b.id ?? 0) - (a.id ?? 0);

/**
 * The release of a tag, a draft included; none → null. A release whose `tag_name` is the tag wins. Else the draft
 * that lost its tag: `tag_name` is `untagged-…` and the name is the tag (`draft` names every draft by its tag), the
 * newest of several. A published release is matched by its tag only.
 */
export const findRelease = (releases, tag) => releases.find((release) => release.tag_name === tag)
    ?? releases.filter((release) => isUnlinkedDraft(release, tag)).sort(compareNewestFirst)[0]
    ?? null;

/**
 * What `draft` writes, to a new draft and to an existing one alike: the name is the tag, and so is `tag_name`;
 * `prerelease` marks the release of a milestone with a label (isPrerelease)
 */
export const getDraftPayload = (tag, notes, prerelease = false) => ({
    tag_name: tag, name: tag, body: notes, draft: true, prerelease,
});

/**
 * What `publish` writes: the release goes out under the release tag, whatever `tag_name` the draft has by then, and
 * as a pre-release or not by the milestone, whatever the draft says
 */
export const getPublishPayload = (tag, prerelease = false) => ({ tag_name: tag, draft: false, prerelease });

export const getReleaseState = (release) => {
    if (!release) return "none";
    return release.draft ? "draft" : "published";
};

/** `matching-refs` output → the object the tag points to on GitHub; the API matches by prefix, so v1.2 ≠ v1.2.0 */
export const findRemoteTag = (refs, tag) => refs.find((ref) => ref.ref === `refs/tags/${tag}`)?.object?.sha ?? null;

/**
 * The message of a failed `gh api` call → whether GitHub answered that the repository has no commits yet
 * (`Git Repository is empty. (HTTP 409)`). Such a repository holds no tag and no release.
 */
export const isEmptyRepoError = (message) => {
    const text = String(message ?? "");
    return /HTTP 409/.test(text) && /repository is empty/i.test(text);
};

const getClosedMilestones =(milestones) => milestones
    .filter((milestone) => milestone.state === "closed" && isMilestoneTitle(milestone.title))
    .sort((a, b) => compareVersions(a.title, b.title));

/**
 * The milestone a release run works on when no title is given: the current milestone (milestoneCore
 * pickCurrentMilestone), else the highest closed one (a release that was not finished yet); none → null
 * @param {object[]} milestones
 * @param {{ branch?: string | null, branches?: string[] }} [git] the current branch and all local branches
 */
export const pickReleaseMilestone = (milestones, git) => (
    pickCurrentMilestone(milestones, git) ?? getClosedMilestones(milestones).at(-1) ?? null
);

/**
 * The tag of the release before `title`: the highest closed release milestone below it (`v1.3` is `1.3.0`) — an
 * open one is not released yet; the first release or no tag in the config → null. The tag is derived from the title,
 * so it may not exist in git.
 */
export const getPreviousTag = (template, milestones, title) => {
    if (template === false) return null;
    const previous = getClosedMilestones(milestones)
        .filter((milestone) => compareVersions(milestone.title, title) < 0)
        .at(-1);
    return previous ? getTagName(template, previous.title) : null;
};

/**
 * Where the branch of a milestone stands for a release made from the current branch: "none" — the milestone has no
 * branch; "current" — it lives in the current branch, and a release is never made there; "merged" — its branch is
 * an ancestor of HEAD (a branch with no commits of its own is one too); "unmerged" — it has commits HEAD lacks.
 * @param {{ milestoneBranch: string | null, branch: string | null, isMerged: boolean }} state
 */
export const getBranchState = ({ milestoneBranch, branch, isMerged }) => {
    if (!milestoneBranch) return "none";
    if (milestoneBranch === branch) return "current";
    return isMerged ? "merged" : "unmerged";
};

// A branch name as `git push` takes it: segments of ref-safe characters, no leading dot or hyphen, no ".."
const BRANCH_PATTERN = /^(?![.-])(?!.*\.\.)(?!.*\/[.-])[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

export const isBranchName = (branch) => typeof branch === "string" && BRANCH_PATTERN.test(branch)
    && !branch.endsWith(".");

/** The variable the push token travels in: the environment of one git call, never its arguments */
export const PUSH_TOKEN_VARIABLE = "GH_TASKS_PUSH_TOKEN";

// The empty helper first drops the helpers of the user's git config for this call; the second answers `get` only
const PUSH_CREDENTIAL_HELPER = "!f() { test \"$1\" = get && echo username=x-access-token"
    + ` && echo "password=$${PUSH_TOKEN_VARIABLE}"; }; f`;

/**
 * Arguments for `git push` of the release over HTTPS: plain refs only — no force, no deletes, no refspecs — so a push
 * can only fast-forward what GitHub already has. The refs are full names (`refs/heads/…`, `refs/tags/…`): a branch
 * and a tag may share a name, and a short name would match both.
 * @param {string} repo
 * @param {{ branch: string, tag: string | null }} refs
 */
export const buildPushArgs = (repo, { branch, tag }) => {
    if (!isRepo(repo)) throw new Error(`the repository must be "owner/name", got ${JSON.stringify(repo)}`);
    if (!isBranchName(branch)) throw new Error(`not a branch name: ${JSON.stringify(branch)}`);
    if (tag !== null && !isTagName(tag)) throw new Error(`not a tag name: ${JSON.stringify(tag)}`);
    return [
        "-c", "credential.helper=", "-c", `credential.helper=${PUSH_CREDENTIAL_HELPER}`,
        "push", `https://github.com/${repo}.git`, `refs/heads/${branch}`, ...(tag ? [`refs/tags/${tag}`] : []),
    ];
};

/**
 * Why the release cannot be pushed, or null. The branch goes out with the tag, so the tag must be at HEAD: commits
 * after it would leave with the release without being in it.
 * @param {{ branch: string | null, tag: string | null, localTag: string | null, tagAtHead: boolean | null,
 *   remoteTag: string | null }} state
 */
export const getPushRefusal = ({ branch, tag, localTag, tagAtHead, remoteTag }) => {
    if (!branch) return "HEAD is not on a branch: check out the release branch, then push";
    if (!tag) return null;
    if (!localTag) return `no local tag ${tag}: make the release commit and the tag first`;
    if (remoteTag) return `the tag ${tag} is on GitHub already: nothing to push for it`;
    if (!tagAtHead) return `the tag ${tag} is not at HEAD: commits after it would be pushed with the release`;
    return null;
};

/** The stderr of a failed push → one line for the user; a rejection is never forced */
export const explainPushFailure = (stderr, branch) => {
    const text = String(stderr ?? "").trim();
    if (/\[rejected\]|non-fast-forward|fetch first/.test(text)) {
        return `GitHub has commits that ${branch} lacks, the push was rejected: `
            + "never force or rebase — the user decides";
    }
    return `git push failed: ${text || "no output"}`;
};

/**
 * Why a draft cannot be written, or null. GitHub holds no release in a repository without commits, so there the push
 * comes first.
 * @param {{ tag: string, release: object | null, emptyRepo: boolean }} state
 */
export const getDraftRefusal = ({ tag, release, emptyRepo }) => {
    if (emptyRepo) {
        return `the repository has no commits on GitHub yet, so it cannot hold the draft of ${tag}: `
            + "push the release first, then draft";
    }
    if (release && !release.draft) return `the release ${tag} is already published: ${release.html_url}`;
    return null;
};

/**
 * Why a draft cannot be published yet, or null. A draft is published only when its tag is on GitHub — and is the
 * local tag, when there is one: publishing a draft whose tag is missing makes GitHub create the tag on the default
 * branch, on a commit that may not be the release.
 * @param {{ tag: string, release: object | null, localTag: string | null, remoteTag: string | null }} state
 */
export const getPublishRefusal = ({ tag, release, localTag, remoteTag }) => {
    if (!release) return `no draft release for ${tag}: create it with release.mjs draft`;
    if (!release.draft) return `the release ${tag} is already published: ${release.html_url}`;
    if (!remoteTag) return `the tag ${tag} is not on GitHub yet: push it, then publish`;
    if (localTag && localTag !== remoteTag) {
        return `the tag ${tag} on GitHub (${remoteTag.slice(0, 7)}) is not the local one (${localTag.slice(0, 7)})`;
    }
    return null;
};
