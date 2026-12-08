/*
 * Milestones of the project tracker; a milestone is a release named vX.Y.Z, vX.Y for vX.Y.0, or vX.Y.Z-<label> for a
 * pre-release of vX.Y.Z. The order of tasks inside it lives in the milestone description, which `plan-version` writes.
 *
 *   node scripts/milestone.mjs list         --project <dir>
 *   node scripts/milestone.mjs current      --project <dir>
 *   node scripts/milestone.mjs show         --project <dir> --title v1.3.9
 *   node scripts/milestone.mjs create       --project <dir> --title v1.3.9 [--due 2026-09-25] [--file plan.md]
 *   node scripts/milestone.mjs describe     --project <dir> --title v1.3.9 --file plan.md [--due 2026-09-25]
 *   node scripts/milestone.mjs close        --project <dir> --title v1.3.9
 *   node scripts/milestone.mjs next-version --project <dir>
 *
 * Issues go in and out of a milestone with gh.mjs: `issue edit N --milestone v1.3.9` / `--remove-milestone`.
 *
 * Why a wrapper: only `gh api` can create, rewrite and close a milestone, and `gh api` can do anything the token
 * can. Here the API path is built only by milestoneCore, so this script is allowed and `gh api` is denied. There is
 * no delete on purpose: a release is closed, not erased.
 *
 * Several release milestones may be open at once. A milestone lives in a branch when a local branch is named
 * exactly as its title (v1.4.0). current prints JSON: `branch` (the current branch, null when detached),
 * `milestone` (the current milestone: the open one bound to the current branch, else the lowest open one without a
 * branch, else null) and `others` (the other open release milestones, lowest version first). A milestone is
 * { title, number, url, openIssues, closedIssues, branch }, `branch` null when it has none.
 *
 * next-version prints the version on the first stdout line: the highest closed release milestone + 1 on patch as
 * vX.Y.Z (scheme "patch") or + 1 on minor as vX.Y (scheme "minor"), skipping versions that already have a
 * milestone; no closed milestone → from the highest open one; or the output of version.command. A closed milestone
 * with a label does not release its version: after v0.5.0-plugin the next version is v0.5.0 (v0.5 by "minor").
 * Exit 2: no release milestone yet, ask the user for the first version.
 *
 * v1.2 and v1.2.0 are one version: create refuses a version that already has a milestone in either form. v1.2.0-rc
 * is another version, below v1.2.0.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { run, runIfMain } from "./cli.mjs";
import { loadConfig } from "./config.mjs";
import { ghEnv } from "./gh.mjs";
import {
    buildApiArgs, describeCurrent, findMilestone, findSameVersion, formatIssue, getBranchName, getDueOn,
    getMilestoneStatus, getNextVersion, isMilestoneTitle, MILESTONE_TITLE_FORMS, PAGE_SIZE, parseBranchRefs,
    parseVersionOutput, splitCommand,
} from "./milestoneCore.mjs";

const EXIT_NO_VERSION = 2;

/**
 * The current branch (null on a detached HEAD) and the local branches of the project, read by full ref name: a
 * short name is ambiguous when a tag is named as a branch. Not a git repository → no branch, no branches.
 */
export const readBranches = (projectDir) => {
    const git = (gitArgs) => {
        try {
            return run("git", ["-C", projectDir, ...gitArgs]).trim();
        } catch {
            return "";
        }
    };
    return {
        branch: getBranchName(git(["symbolic-ref", "--quiet", "HEAD"])),
        branches: parseBranchRefs(git(["for-each-ref", "--format=%(refname)", "refs/heads"])),
    };
};

const formatHeader = (milestone) => [
    `${milestone.title} (${getMilestoneStatus(milestone)})`,
    `done ${milestone.closed_issues} of ${milestone.closed_issues + milestone.open_issues}`,
    ...(milestone.due_on ? [`due ${milestone.due_on.slice(0, 10)}`] : []),
].join(" — ");

const createContext = (args) => {
    const projectDir = path.resolve(args.project);
    const { config, errors, warnings } = loadConfig(projectDir);
    warnings.forEach((warning) => console.error(`warning: ${warning}`));
    if (errors.length) throw new Error(`${errors.join("\n")}\nRun /gh-tasks:setup to create or fix the config.`);
    if (!config.milestones) throw new Error("milestones are off in .claude/gh-tasks/config.json (\"milestones\": false)");
    const { repo } = config;
    const env = ghEnv(projectDir);
    const gh = (ghArgs, input) => run("gh", ghArgs, { input, env });

    // The only door to gh api
    const api = (method, { number, page, payload } = {}) => JSON.parse(gh(
        buildApiArgs(method, repo, { number, page, hasPayload: payload !== undefined }),
        payload === undefined ? undefined : JSON.stringify(payload),
    ));

    let milestones = null;
    const getMilestones = () => {
        if (milestones) return milestones;
        milestones = [];
        for (let page = 1; ; page += 1) {
            const batch = api("GET", { page });
            milestones.push(...batch);
            if (batch.length < PAGE_SIZE) return milestones;
        }
    };

    const requireTitle = () => {
        if (!args.title) throw new Error("--title vX.Y.Z is required");
        if (!isMilestoneTitle(args.title)) {
            throw new Error(`a milestone is named ${MILESTONE_TITLE_FORMS}, got ${args.title}`);
        }
        return args.title;
    };

    const requireMilestone = () => {
        const title = requireTitle();
        const milestone = findMilestone(getMilestones(), title);
        if (!milestone) throw new Error(`no milestone ${title}. Create it: milestone.mjs create --title ${title}`);
        return milestone;
    };

    const readDescription = () => {
        if (args.file === undefined) return undefined;
        const text = fs.readFileSync(path.resolve(args.file), "utf8");
        return (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trim();
    };

    const getIssues = (title) => JSON.parse(gh([
        "issue", "list", "--repo", repo, "--milestone", title, "--state", "all", "--limit", "1000",
        "--json", "number,title,state,stateReason,labels",
    ])).sort((a, b) => a.number - b.number);

    return { projectDir, config, api, getMilestones, requireTitle, requireMilestone, readDescription, getIssues };
};

const commands = {
    list: ({ getMilestones }) => {
        const milestones = [...getMilestones()].sort((a, b) => b.number - a.number);
        if (!milestones.length) console.log("No milestones.");
        milestones.forEach((milestone) => console.log(formatHeader(milestone)));
    },

    current: ({ projectDir, getMilestones }) => {
        console.log(JSON.stringify(describeCurrent(getMilestones(), readBranches(projectDir)), null, 2));
    },

    show: ({ requireMilestone, getIssues }) => {
        const milestone = requireMilestone();
        console.log(formatHeader(milestone));
        console.log(`${milestone.html_url}\n`);
        console.log(milestone.description || "(no description — the task order is not written)");
        const issues = getIssues(milestone.title);
        console.log(`\nIssues (${issues.length}):`);
        issues.forEach((issue) => console.log(formatIssue(issue)));
    },

    create: ({ api, getMilestones, requireTitle, readDescription }, args) => {
        const title = requireTitle();
        const dueOn = getDueOn(args.due);
        const description = readDescription() ?? "";
        const milestones = getMilestones();
        const same = findSameVersion(milestones, title);
        if (same) throw new Error(`version ${title} already exists as milestone ${same.title}`);
        const created = api("POST", { payload: { title, description, ...(dueOn ? { due_on: dueOn } : {}) } });
        console.log(`created: ${created.title} — ${created.html_url}`);
    },

    describe: ({ api, requireMilestone, readDescription }, args) => {
        const dueOn = getDueOn(args.due);
        const description = readDescription();
        if (description === undefined) throw new Error("--file <description file> is required");
        const milestone = requireMilestone();
        api("PATCH", { number: milestone.number, payload: { description, ...(dueOn ? { due_on: dueOn } : {}) } });
        console.log(`description updated: ${milestone.title} — ${milestone.html_url}`);
    },

    close: ({ api, requireMilestone, getIssues }) => {
        const milestone = requireMilestone();
        const open = getIssues(milestone.title).filter((issue) => issue.state === "OPEN");
        if (open.length) {
            console.error(`Open issues left: ${open.length} — move them to the next milestone or close them:`);
            open.forEach((issue) => console.error(formatIssue(issue)));
            throw new Error(`milestone ${milestone.title} is not closed`);
        }
        api("PATCH", { number: milestone.number, payload: { state: "closed" } });
        console.log(`closed: ${milestone.title} — ${milestone.html_url}`);
    },

    "next-version": ({ config, projectDir, getMilestones }) => {
        if (config.version.scheme === "command") {
            const [file, ...args] = splitCommand(config.version.command);
            console.log(parseVersionOutput(run(file, args, { cwd: projectDir })));
            return;
        }
        const next = getNextVersion(getMilestones(), config.version.scheme);
        if (!next) {
            console.error(`No ${MILESTONE_TITLE_FORMS} milestone yet: ask the user for the first version.`);
            process.exit(EXIT_NO_VERSION);
        }
        console.log(next);
    },
};

const USAGE = `Usage: node milestone.mjs <${Object.keys(commands).join(" | ")}> --project <dir> `
    + "[--title vX.Y.Z] [--due YYYY-MM-DD] [--file <path>]";

const main = () => {
    const { positionals: [command], values: args } = parseArgs({
        allowPositionals: true,
        options: {
            "project": { type: "string" },
            "title": { type: "string" },
            "due": { type: "string" },
            "file": { type: "string" },
        },
    });
    if (!commands[command] || !args.project) throw new Error(USAGE);
    commands[command](createContext(args), args);
};

runIfMain(import.meta.url, main);
