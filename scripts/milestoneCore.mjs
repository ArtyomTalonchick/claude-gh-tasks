/*
 * Pure milestone mechanics for `milestone.mjs`. This is the only place that builds a `gh api` call: the path is
 * always `repos/<repo>/milestones[/<number>]` and the method one of GET / POST / PATCH, so the script can be
 * allowed while `gh api` itself stays denied.
 */
import { isRepo } from "./config.mjs";

/*
 * A milestone is named as the version it releases: vX.Y.Z, vX.Y for vX.Y.0, or vX.Y.Z-<label> for a pre-release of
 * vX.Y.Z. The label is in semver form: dot-separated identifiers of letters, digits and hyphens, a numeric one
 * without a leading zero. vX.Y-<label> is not a milestone title.
 */
export const MILESTONE_TITLE_PATTERN = new RegExp(
    String.raw`^v(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\.(0|[1-9]\d*)`
    + String.raw`(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?)?$`,
);

/** The title forms, for messages */
export const MILESTONE_TITLE_FORMS = "vX.Y, vX.Y.Z or vX.Y.Z-<label>";

export const isMilestoneTitle = (title) => typeof title === "string" && MILESTONE_TITLE_PATTERN.test(title);

/** "v1.2.3" → [1, 2, 3]; "v1.2" → [1, 2, 0]; "v1.2.3-rc.1" → [1, 2, 3]; anything else → null */
export const parseVersion = (title) => {
    const match = typeof title === "string" ? title.match(MILESTONE_TITLE_PATTERN) : null;
    return match ? match.slice(1, 4).map((part) => Number(part ?? 0)) : null;
};

/** "v1.2.3-rc.1" → "rc.1"; a title without a label, or not a milestone title → null */
export const getLabel = (title) => (
    typeof title === "string" ? title.match(MILESTONE_TITLE_PATTERN)?.[4] ?? null : null
);

/** The version of a title, as the manifest and `{version}` of `release.tag` take it: "v1.3" → "1.3.0",
 * "v0.5.0-plugin" → "0.5.0-plugin"; not a milestone title → null */
export const getVersionString = (title) => {
    const version = parseVersion(title);
    if (!version) return null;
    const label = getLabel(title);
    return `${version.join(".")}${label === null ? "" : `-${label}`}`;
};

const isNumeric = (identifier) => /^\d+$/.test(identifier);

// Semver order of two labels, identifier by identifier: numeric ones numerically (no leading zeros, so the longer is
// higher) and below alphanumeric ones, alphanumeric ones in ASCII order; all earlier equal → the longer set is higher
const compareLabels = (a, b) => {
    const [left, right] = [a.split("."), b.split(".")];
    for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
        const [x, y] = [left[i], right[i]];
        if (x !== y) {
            if (isNumeric(x) && isNumeric(y) && x.length !== y.length) return x.length - y.length;
            if (isNumeric(x) !== isNumeric(y)) return isNumeric(x) ? -1 : 1;
            return x < y ? -1 : 1;
        }
    }
    return left.length - right.length;
};

/** Semver order: by X.Y.Z; a version with a label is below the same version without one; two labels by semver */
export const compareVersions = (a, b) => {
    const [left, right] = [parseVersion(a), parseVersion(b)];
    const byNumbers = left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
    if (byNumbers) return byNumbers;
    const [leftLabel, rightLabel] = [getLabel(a), getLabel(b)];
    if (leftLabel === rightLabel) return 0;
    if (leftLabel === null) return 1;
    if (rightLabel === null) return -1;
    return compareLabels(leftLabel, rightLabel);
};

export const hasLabel = (title) => getLabel(title) !== null;

/** The highest version among the titles (other titles are ignored); none → null */
export const getLatestVersion = (titles) => (titles ?? [])
    .filter(isMilestoneTitle)
    .sort(compareVersions)
    .at(-1) ?? null;

// The next version steps from X.Y.Z; a label is dropped
export const getNextPatch = (version) => {
    const [major, minor, patch] = parseVersion(version);
    return `v${major}.${minor}.${patch + 1}`;
};

// A minor release is titled vX.Y
export const getNextMinor = (version) => {
    const [major, minor] = parseVersion(version);
    return `v${major}.${minor + 1}`;
};

export const getMilestonePath = (repo, number) => {
    if (!isRepo(repo)) throw new Error(`the repository must be "owner/name", got ${JSON.stringify(repo)}`);
    if (number !== undefined && !(Number.isInteger(number) && number > 0)) {
        throw new Error(`a milestone number must be a positive integer, got ${JSON.stringify(number)}`);
    }
    return `repos/${repo}/milestones${number === undefined ? "" : `/${number}`}`;
};

export const API_METHODS = ["GET", "POST", "PATCH"];
export const PAGE_SIZE = 100;

/**
 * Arguments for `gh api`. A list (GET without a number) asks for one page of milestones in every state.
 * @param {"GET" | "POST" | "PATCH"} method
 * @param {string} repo
 * @param {{ number?: number, page?: number, hasPayload?: boolean }} [options] the payload goes to stdin
 */
export const buildApiArgs = (method, repo, { number, page = 1, hasPayload = false } = {}) => {
    if (!API_METHODS.includes(method)) throw new Error(`method ${method} is not allowed`);
    if (!(Number.isInteger(page) && page > 0)) throw new Error(`a page must be a positive integer, got ${page}`);
    const isList = method === "GET" && number === undefined;
    const query = isList ? `?state=all&per_page=${PAGE_SIZE}&page=${page}` : "";
    return [
        "api", `${getMilestonePath(repo, number)}${query}`,
        "--method", method,
        "-H", "Accept: application/vnd.github+json",
        ...(hasPayload ? ["--input", "-"] : []),
    ];
};

export const findMilestone = (milestones, title) => milestones.find((milestone) => milestone.title === title);

/** The release milestone of the same version in either form: v1.2 and v1.2.0 are one version, v1.2.0-rc another */
export const findSameVersion = (milestones, title) => milestones.find((milestone) => (
    isMilestoneTitle(milestone.title) && compareVersions(milestone.title, title) === 0
));

// Open release milestones; a milestone not named as a version (MILESTONE_TITLE_PATTERN) belongs to someone else
// and is ignored
export const getOpenMilestones = (milestones) => milestones
    .filter((milestone) => milestone.state === "open" && isMilestoneTitle(milestone.title));

const BRANCH_REF_PREFIX = "refs/heads/";

/** "refs/heads/v1.4.0" → "v1.4.0"; anything else → null. Full ref names: a tag may be named as a branch */
export const getBranchName = (ref) => (
    typeof ref === "string" && ref.startsWith(BRANCH_REF_PREFIX) && ref.length > BRANCH_REF_PREFIX.length
        ? ref.slice(BRANCH_REF_PREFIX.length)
        : null
);

/** The stdout of `git for-each-ref --format=%(refname) refs/heads` → the local branch names */
export const parseBranchRefs = (stdout) => (stdout ?? "")
    .split(/\r?\n/)
    .map((line) => getBranchName(line.trim()))
    .filter((branch) => branch !== null);

/** A milestone lives in a branch when a local branch is named exactly as its title; else null */
export const getMilestoneBranch = (milestone, branches) => (
    (branches ?? []).includes(milestone.title) ? milestone.title : null
);

/**
 * The current milestone: the open release milestone bound to the current branch; else the lowest open one that has
 * no branch; else null. A milestone in another branch is never current.
 * @param {object[]} milestones
 * @param {{ branch?: string | null, branches?: string[] }} [git] the current branch and all local branches
 */
export const pickCurrentMilestone = (milestones, { branch = null, branches = [] } = {}) => {
    const open = getOpenMilestones(milestones).sort((a, b) => compareVersions(a.title, b.title));
    return open.find((milestone) => branch !== null && milestone.title === branch)
        ?? open.find((milestone) => getMilestoneBranch(milestone, branches) === null)
        ?? null;
};

const summarizeMilestone = (milestone, branches) => ({
    title: milestone.title,
    number: milestone.number,
    url: milestone.html_url,
    openIssues: milestone.open_issues,
    closedIssues: milestone.closed_issues,
    branch: getMilestoneBranch(milestone, branches),
});

/**
 * What `milestone.mjs current` prints: the current branch, the current milestone (or null) and the other open
 * release milestones, lowest version first, each with its branch (or null).
 */
export const describeCurrent = (milestones, { branch = null, branches = [] } = {}) => {
    const current = pickCurrentMilestone(milestones, { branch, branches });
    return {
        branch,
        milestone: current ? summarizeMilestone(current, branches) : null,
        others: getOpenMilestones(milestones)
            .filter((milestone) => milestone !== current)
            .sort((a, b) => compareVersions(a.title, b.title))
            .map((milestone) => summarizeMilestone(milestone, branches)),
    };
};

// The title of the version without its label: vX.Y by "minor" when the patch is 0, else vX.Y.Z
const getReleaseTitle = (title, scheme) => {
    const [major, minor, patch] = parseVersion(title);
    return scheme === "minor" && patch === 0 ? `v${major}.${minor}` : `v${major}.${minor}.${patch}`;
};

/**
 * The next version by scheme "patch" (vX.Y.Z) or "minor" (vX.Y): the highest closed release milestone + 1, skipping
 * versions that already have a milestone; no closed one → from the highest open one; no release milestone → null.
 * A milestone with a label does not release its version: a base with a label gives the version itself
 * (v0.5.0-plugin → v0.5.0, or v0.5 by "minor"), or the step after it when that version has a milestone.
 */
export const getNextVersion = (milestones, scheme) => {
    const releases = milestones.filter((milestone) => isMilestoneTitle(milestone.title));
    const closed = releases.filter((milestone) => milestone.state === "closed");
    const base = getLatestVersion((closed.length ? closed : releases).map((milestone) => milestone.title));
    if (!base) return null;
    const step = scheme === "minor" ? getNextMinor : getNextPatch;
    let next = hasLabel(base) ? getReleaseTitle(base, scheme) : step(base);
    while (findSameVersion(releases, next)) next = step(next);
    return next;
};

const pad = (number) => String(number).padStart(2, "0");

/**
 * An ISO time in the local time zone with its offset, e.g. 2026-10-13T01:41:07+03:00: the user's own date, and
 * still exact as a GitHub search qualifier (`closed:>=…`)
 */
export const formatLocalTime = (iso) => {
    const date = new Date(iso);
    const offset = -date.getTimezoneOffset();
    const sign = offset < 0 ? "-" : "+";
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
        + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
        + `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
};

// gh stateReason of a closed issue: COMPLETED (or empty on old issues), NOT_PLANNED, DUPLICATE
const getIssueState = (issue) => {
    if (issue.state === "OPEN") return "open";
    const reason = (issue.stateReason ?? "").toLowerCase().replaceAll("_", " ");
    return !reason || reason === "completed" ? "closed" : `closed: ${reason}`;
};

/** One issue line of `show`: number, state (a closed issue not completed says why), title and labels */
export const formatIssue = (issue) => {
    const labels = issue.labels.map((label) => label.name).join(", ");
    return `  #${issue.number} [${getIssueState(issue)}] ${issue.title}${labels ? ` :: ${labels}` : ""}`;
};

export const getMilestoneStatus = (milestone) => {
    if (milestone.state !== "open") return `closed — released ${formatLocalTime(milestone.closed_at)}`;
    if (milestone.open_issues > 0) return "open — in progress";
    return milestone.closed_issues > 0 ? "open — waiting for a release" : "open — empty";
};

/** "2026-09-25" → the end of that day in UTC: GitHub shows a milestone overdue from the next day */
export const getDueOn = (date) => {
    if (date === undefined) return undefined;
    // Date.parse rolls 2026-02-30 over to March: compare the round trip instead
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
    const valid = parsed !== null && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
    if (!valid) throw new Error(`--due must be a date YYYY-MM-DD, got ${date}`);
    return `${date}T23:59:59Z`;
};

/**
 * Splits `version.command` into a program and its arguments without a shell. Double and single quotes group
 * words; there are no escapes, variables or operators.
 */
export const splitCommand = (command) => {
    const tokens = [];
    let current = null;
    let quote = null;
    for (const char of command ?? "") {
        if (quote) {
            if (char === quote) quote = null;
            else current += char;
        } else if (char === "\"" || char === "'") {
            quote = char;
            current ??= "";
        } else if (/\s/.test(char)) {
            if (current !== null) tokens.push(current);
            current = null;
        } else {
            current = (current ?? "") + char;
        }
    }
    if (quote) throw new Error(`unterminated ${quote} in version.command: ${command}`);
    if (current !== null) tokens.push(current);
    if (!tokens.length) throw new Error("version.command is empty");
    return tokens;
};

/** The first stdout line of `version.command` must be the version as a milestone title, a label allowed */
export const parseVersionOutput = (stdout) => {
    const line = (stdout ?? "").split(/\r?\n/)[0].trim();
    if (!isMilestoneTitle(line)) {
        throw new Error(
            `version.command must print ${MILESTONE_TITLE_FORMS} on its first line, got ${JSON.stringify(line)}`,
        );
    }
    return line;
};
