import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    buildApiArgs, compareVersions, describeCurrent, findMilestone, findSameVersion, formatIssue, formatLocalTime,
    getBranchName, getDueOn, getLatestVersion, getMilestoneBranch, getMilestonePath, getMilestoneStatus, getNextMinor,
    getNextPatch, getNextVersion, getOpenMilestones, isMilestoneTitle, parseBranchRefs, parseVersion,
    parseVersionOutput, pickCurrentMilestone, splitCommand,
} from "../milestoneCore.mjs";

const REPO = "owner/name";

describe("isMilestoneTitle / parseVersion", () => {
    [
        ["v1.3.9", [1, 3, 9]],
        ["v1.10.0", [1, 10, 0]],
        ["v0.0.0", [0, 0, 0]],
        ["v1.3", [1, 3, 0]],
        ["v0.10", [0, 10, 0]],
        ["1.3.9", null],
        ["v1", null],
        ["v1.3.", null],
        ["v01.3", null],
        ["v1.3.9.1", null],
        ["v1.3.9-rc", null],
        [" v1.3.9", null],
        ["v01.2.3", null],
        ["v1.2.03", null],
        ["release", null],
        [undefined, null],
    ].forEach(([title, expected], i) => {
        test(`${i + 1}. ${title} → ${JSON.stringify(expected)}`, () => {
            assert.deepEqual(parseVersion(title), expected);
            assert.equal(isMilestoneTitle(title), expected !== null);
        });
    });
});

describe("compareVersions / getLatestVersion / getNextPatch / getNextMinor", () => {
    test("1. numeric, not lexical", () => {
        assert.ok(compareVersions("v1.10.0", "v1.9.9") > 0);
        assert.ok(compareVersions("v2.0.0", "v1.99.99") > 0);
        assert.equal(compareVersions("v1.2.3", "v1.2.3"), 0);
    });

    test("2. vX.Y is vX.Y.0", () => {
        assert.equal(compareVersions("v1.3", "v1.3.0"), 0);
        assert.ok(compareVersions("v1.3.1", "v1.3") > 0);
        assert.ok(compareVersions("v1.10", "v1.9.9") > 0);
    });

    test("3. the highest version wins, other titles ignored", () => {
        assert.equal(getLatestVersion(["v0.1.0", "Backlog", "v0.10.0", "v0.9.3"]), "v0.10.0");
        assert.equal(getLatestVersion(["v1.2.0", "v1.3", "v1.2.5"]), "v1.3");
        assert.equal(getLatestVersion(["v1.3", "v1.3.1", "v1.2"]), "v1.3.1");
    });

    test("4. no versions → null", () => {
        assert.equal(getLatestVersion([]), null);
        assert.equal(getLatestVersion(["Someday"]), null);
        assert.equal(getLatestVersion(undefined), null);
    });

    test("5. next patch: always vX.Y.Z", () => {
        assert.equal(getNextPatch("v0.1.9"), "v0.1.10");
        assert.equal(getNextPatch("v1.0.0"), "v1.0.1");
        assert.equal(getNextPatch("v1.3"), "v1.3.1");
    });

    test("6. next minor: always vX.Y", () => {
        assert.equal(getNextMinor("v0.9.3"), "v0.10");
        assert.equal(getNextMinor("v1.2.0"), "v1.3");
        assert.equal(getNextMinor("v1.2"), "v1.3");
    });
});

describe("getNextVersion", () => {
    const closed = (title) => ({ title, state: "closed" });
    const open = (title) => ({ title, state: "open" });

    test("1. the highest closed milestone + 1, an open one above it is not the base", () => {
        const milestones = [closed("v1.2.9"), closed("v1.3.0"), open("v1.4.0"), open("Backlog")];
        assert.equal(getNextVersion(milestones, "patch"), "v1.3.1");
        assert.equal(getNextVersion([closed("v1.3"), open("v2.0")], "minor"), "v1.4");
    });

    test("2. a version that already has a milestone is skipped, in either form", () => {
        const milestones = [closed("v1.3.0"), open("v1.3.1"), open("v1.3.2"), open("v1.4.0")];
        assert.equal(getNextVersion(milestones, "patch"), "v1.3.3");
        assert.equal(getNextVersion([closed("v1.3.5"), open("v1.4.0"), open("v1.5")], "minor"), "v1.6");
    });

    test("3. no closed milestone → from the highest open one", () => {
        assert.equal(getNextVersion([open("v0.1.0"), open("v0.2.0")], "patch"), "v0.2.1");
        assert.equal(getNextVersion([open("v0.1.0")], "minor"), "v0.2");
    });

    test("4. no release milestone → null", () => {
        assert.equal(getNextVersion([], "patch"), null);
        assert.equal(getNextVersion([open("Backlog"), closed("Someday")], "minor"), null);
    });
});

describe("getBranchName / parseBranchRefs / getMilestoneBranch", () => {
    test("1. a full branch ref → its name, slashes kept", () => {
        assert.equal(getBranchName("refs/heads/main"), "main");
        assert.equal(getBranchName("refs/heads/release/2.1"), "release/2.1");
    });

    ["refs/tags/v1.4.0", "heads/v1.4.0", "main", "refs/heads/", "", undefined].forEach((ref, i) => {
        test(`${i + 2}. not a branch ref: ${JSON.stringify(ref)}`, () => assert.equal(getBranchName(ref), null));
    });

    test("8. for-each-ref output → branch names, any line ending", () => {
        assert.deepEqual(parseBranchRefs("refs/heads/main\r\nrefs/heads/v1.4.0\n"), ["main", "v1.4.0"]);
        assert.deepEqual(parseBranchRefs(""), []);
        assert.deepEqual(parseBranchRefs(undefined), []);
    });

    test("9. a milestone lives in the branch named exactly as its title", () => {
        const branches = ["main", "v1.4.0", "release/v1.5.0"];
        assert.equal(getMilestoneBranch({ title: "v1.4.0" }, branches), "v1.4.0");
        assert.equal(getMilestoneBranch({ title: "v1.4" }, branches), null);
        assert.equal(getMilestoneBranch({ title: "v1.5.0" }, branches), null);
        assert.equal(getMilestoneBranch({ title: "v1.4.0" }, undefined), null);
    });
});

describe("pickCurrentMilestone / describeCurrent", () => {
    const milestone = (title, number, state = "open") => ({
        title, number, state, html_url: `https://x/${number}`, open_issues: 2, closed_issues: 1,
    });
    const milestones = [
        milestone("v1.5.0", 5),
        milestone("v1.3.0", 1, "closed"),
        milestone("v1.4.0", 4),
        milestone("v1.3.1", 3),
        milestone("v1.3.2", 6),
        milestone("Backlog", 2),
    ];
    const branches = ["main", "v1.4.0", "v1.5.0", "feature/x"];
    const pick = (list, branch, local = branches) => (
        pickCurrentMilestone(list, { branch, branches: local })?.title ?? null
    );

    test("1. the open milestone bound to the current branch", () => {
        assert.equal(pick(milestones, "v1.4.0"), "v1.4.0");
        assert.equal(pick(milestones, "v1.5.0"), "v1.5.0");
    });

    test("2. else the lowest open one without a branch", () => {
        assert.equal(pick(milestones, "main"), "v1.3.1");
        assert.equal(pick(milestones, "feature/x"), "v1.3.1");
        assert.equal(pick(milestones, null), "v1.3.1");
    });

    test("3. every open milestone lives in another branch → null", () => {
        const inBranches = milestones.filter((m) => !["v1.3.1", "v1.3.2"].includes(m.title));
        assert.equal(pick(inBranches, "main"), null);
        assert.equal(pick(inBranches, null), null);
    });

    test("4. a branch named as a closed milestone binds nothing", () => {
        assert.equal(pick(milestones, "v1.3.0", [...branches, "v1.3.0"]), "v1.3.1");
    });

    test("5. no branches known: the lowest open one; no open one → null", () => {
        assert.equal(pickCurrentMilestone(milestones).title, "v1.3.1");
        assert.equal(pickCurrentMilestone([milestone("v1.3.0", 1, "closed"), milestone("Backlog", 2)]), null);
        assert.equal(pickCurrentMilestone([]), null);
    });

    test("6. the input order is kept", () => {
        const titles = milestones.map((m) => m.title);
        pickCurrentMilestone(milestones, { branch: "main", branches });
        assert.deepEqual(milestones.map((m) => m.title), titles);
    });

    test("7. describeCurrent: the branch, the current milestone and the other open ones with their branches", () => {
        assert.deepEqual(describeCurrent(milestones, { branch: "v1.4.0", branches }), {
            branch: "v1.4.0",
            milestone: {
                title: "v1.4.0", number: 4, url: "https://x/4", openIssues: 2, closedIssues: 1, branch: "v1.4.0",
            },
            others: [
                { title: "v1.3.1", number: 3, url: "https://x/3", openIssues: 2, closedIssues: 1, branch: null },
                { title: "v1.3.2", number: 6, url: "https://x/6", openIssues: 2, closedIssues: 1, branch: null },
                { title: "v1.5.0", number: 5, url: "https://x/5", openIssues: 2, closedIssues: 1, branch: "v1.5.0" },
            ],
        });
    });

    test("8. describeCurrent: none current → null, every open milestone in others", () => {
        const described = describeCurrent([milestone("v1.4.0", 4)], { branch: null, branches: ["main", "v1.4.0"] });
        assert.equal(described.branch, null);
        assert.equal(described.milestone, null);
        assert.deepEqual(described.others.map((m) => [m.title, m.branch]), [["v1.4.0", "v1.4.0"]]);
        assert.deepEqual(describeCurrent([]), { branch: null, milestone: null, others: [] });
    });
});

describe("getMilestonePath", () => {
    test("1. the list", () => {
        assert.equal(getMilestonePath(REPO), `repos/${REPO}/milestones`);
    });

    test("2. one milestone", () => {
        assert.equal(getMilestonePath(REPO, 4), `repos/${REPO}/milestones/4`);
    });

    // The path is the only door to gh api: it must never lead beyond milestones
    [
        ["../../repos/other/repo", undefined],
        ["owner/repo?state=all", undefined],
        ["owner/repo/issues", undefined],
        ["owner", undefined],
        ["", undefined],
        [undefined, undefined],
        [REPO, "4"],
        [REPO, 1.5],
        [REPO, 0],
        [REPO, -1],
        [REPO, "../release"],
    ].forEach(([repo, number], i) => {
        test(`${i + 3}. refused: ${repo} / ${number}`, () => {
            assert.throws(() => getMilestonePath(repo, number));
        });
    });
});

describe("buildApiArgs", () => {
    test("1. list: every state, one page", () => {
        assert.deepEqual(buildApiArgs("GET", REPO, { page: 2 }), [
            "api", `repos/${REPO}/milestones?state=all&per_page=100&page=2`,
            "--method", "GET", "-H", "Accept: application/vnd.github+json",
        ]);
    });

    test("2. create: payload from stdin", () => {
        assert.deepEqual(buildApiArgs("POST", REPO, { hasPayload: true }).slice(1), [
            `repos/${REPO}/milestones`, "--method", "POST", "-H", "Accept: application/vnd.github+json",
            "--input", "-",
        ]);
    });

    test("3. update one milestone: no query", () => {
        assert.equal(buildApiArgs("PATCH", REPO, { number: 7, hasPayload: true })[1], `repos/${REPO}/milestones/7`);
    });

    ["DELETE", "PUT", "get", undefined].forEach((method, i) => {
        test(`${i + 4}. method ${method} refused`, () => {
            assert.throws(() => buildApiArgs(method, REPO), /not allowed/);
        });
    });

    test("8. bad page refused", () => {
        assert.throws(() => buildApiArgs("GET", REPO, { page: 0 }));
    });
});

describe("findMilestone / findSameVersion / getOpenMilestones", () => {
    const milestones = [
        { title: "v0.1.0", number: 1, state: "closed" },
        { title: "v0.1.1", number: 2, state: "open" },
        { title: "Backlog", number: 3, state: "open" },
        { title: "v0.2", number: 4, state: "closed" },
        { title: "v0.3", number: 5, state: "open" },
    ];

    test("1. by exact title", () => {
        assert.equal(findMilestone(milestones, "v0.1.1").number, 2);
        assert.equal(findMilestone(milestones, "v9.9.9"), undefined);
        assert.equal(findMilestone(milestones, "v0.2.0"), undefined);
    });

    test("2. the same version in either form", () => {
        assert.equal(findSameVersion(milestones, "v0.2.0").number, 4);
        assert.equal(findSameVersion(milestones, "v0.1").number, 1);
        assert.equal(findSameVersion(milestones, "v0.1.1").number, 2);
        assert.equal(findSameVersion(milestones, "v0.2.1"), undefined);
    });

    test("3. open release milestones only, foreign titles ignored", () => {
        assert.deepEqual(getOpenMilestones(milestones).map((m) => m.title), ["v0.1.1", "v0.3"]);
    });
});

describe("getDueOn", () => {
    test("1. end of the day in UTC", () => {
        assert.equal(getDueOn("2026-09-25"), "2026-09-25T23:59:59Z");
    });

    test("2. not given → undefined", () => {
        assert.equal(getDueOn(undefined), undefined);
    });

    ["25.09.2026", "2026-9-25", "2026-13-01", "2026-02-30", "tomorrow"].forEach((date, i) => {
        test(`${i + 3}. refused: ${date}`, () => {
            assert.throws(() => getDueOn(date), /YYYY-MM-DD/);
        });
    });
});

describe("splitCommand", () => {
    [
        ["node tools/release/release.mjs next-version", ["node", "tools/release/release.mjs", "next-version"]],
        ["  node   a.mjs  ", ["node", "a.mjs"]],
        ["node \"my tools/next.mjs\" --x", ["node", "my tools/next.mjs", "--x"]],
        ["node 'a b.mjs'", ["node", "a b.mjs"]],
        ["node --label=\"a b\"", ["node", "--label=a b"]],
        ["node \"\"", ["node", ""]],
        ["node a.mjs && rm -rf /", ["node", "a.mjs", "&&", "rm", "-rf", "/"]],
    ].forEach(([command, expected], i) => {
        test(`${i + 1}. ${command}`, () => {
            assert.deepEqual(splitCommand(command), expected);
        });
    });

    test("8. unterminated quote refused", () => {
        assert.throws(() => splitCommand("node \"a.mjs"), /unterminated/);
    });

    test("9. empty refused", () => {
        assert.throws(() => splitCommand("   "), /empty/);
    });
});

describe("parseVersionOutput", () => {
    test("1. the first line", () => {
        assert.equal(parseVersionOutput("v1.4.0\nPatch +1 from v1.3.9\n"), "v1.4.0");
        assert.equal(parseVersionOutput("v1.4.0\r\n"), "v1.4.0");
        assert.equal(parseVersionOutput("  v1.4.0  "), "v1.4.0");
        assert.equal(parseVersionOutput("v1.4\n"), "v1.4");
    });

    ["1.4.0", "", "Next: v1.4.0", "v1", undefined].forEach((stdout, i) => {
        test(`${i + 2}. refused: ${JSON.stringify(stdout)}`, () => {
            assert.throws(() => parseVersionOutput(stdout), /vX\.Y\.Z/);
        });
    });
});

describe("formatLocalTime", () => {
    const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;
    ["2026-10-12T22:41:07Z", "2026-01-01T00:00:00Z", "2026-06-30T23:59:59Z"].forEach((iso, i) => {
        test(`${i + 1}. ${iso} keeps the instant`, () => {
            const local = formatLocalTime(iso);
            assert.match(local, LOCAL_TIME);
            assert.equal(new Date(local).getTime(), new Date(iso).getTime());
        });
    });

    test("4. the date is the local one", () => {
        const date = new Date(2026, 9, 13, 0, 30, 5);
        assert.equal(formatLocalTime(date.toISOString()).slice(0, 19), "2026-10-13T00:30:05");
    });
});

describe("getMilestoneStatus", () => {
    [
        [{ state: "open", open_issues: 1, closed_issues: 1 }, "open — in progress"],
        [{ state: "open", open_issues: 0, closed_issues: 2 }, "open — waiting for a release"],
        [{ state: "open", open_issues: 0, closed_issues: 0 }, "open — empty"],
    ].forEach(([milestone, expected], i) => {
        test(`${i + 1}. ${expected}`, () => assert.equal(getMilestoneStatus(milestone), expected));
    });

    test("4. closed → released at the local time", () => {
        const closedAt = "2026-10-12T22:41:07Z";
        assert.equal(
            getMilestoneStatus({ state: "closed", closed_at: closedAt, open_issues: 0, closed_issues: 5 }),
            `closed — released ${formatLocalTime(closedAt)}`,
        );
    });
});

describe("formatIssue", () => {
    const issue = { number: 7, title: "Fix the cart", state: "OPEN", labels: [{ name: "type:bug" }, { name: "size:s" }] };

    test("1. open, with labels", () => {
        assert.equal(formatIssue(issue), "  #7 [open] Fix the cart :: type:bug, size:s");
    });

    test("2. closed as completed, or without a reason → closed", () => {
        assert.equal(formatIssue({ ...issue, state: "CLOSED", stateReason: "COMPLETED", labels: [] }), "  #7 [closed] Fix the cart");
        assert.equal(formatIssue({ ...issue, state: "CLOSED", labels: [] }), "  #7 [closed] Fix the cart");
    });

    test("3. closed otherwise → says why", () => {
        assert.equal(formatIssue({ ...issue, state: "CLOSED", stateReason: "NOT_PLANNED", labels: [] }),
            "  #7 [closed: not planned] Fix the cart");
        assert.equal(formatIssue({ ...issue, state: "CLOSED", stateReason: "DUPLICATE", labels: [] }),
            "  #7 [closed: duplicate] Fix the cart");
    });
});
