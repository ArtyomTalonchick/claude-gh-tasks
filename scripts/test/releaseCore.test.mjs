import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    buildPushArgs, buildReleaseApiArgs, explainPushFailure, findRelease, findRemoteTag, getBranchState,
    getDraftPayload, getDraftRefusal, getPreviousTag, getPublishPayload, getPublishRefusal, getPushRefusal,
    getReleaseState, getTagName, isBranchName, isEmptyRepoError, isPrerelease, isTagName, pickReleaseMilestone,
    PUSH_TOKEN_VARIABLE,
} from "../releaseCore.mjs";
import { getNextVersion, isMilestoneTitle } from "../milestoneCore.mjs";

const REPO = "owner/name";

describe("getTagName / isTagName", () => {
    test("1. the version is always X.Y.Z", () => {
        assert.equal(getTagName("v{version}", "v1.3.9"), "v1.3.9");
        assert.equal(getTagName("v{version}", "v1.3"), "v1.3.0");
        assert.equal(getTagName("release-{version}", "v2.0.1"), "release-2.0.1");
    });

    test("1a. a label is kept", () => {
        assert.equal(getTagName("v{version}", "v0.5.0-plugin"), "v0.5.0-plugin");
        assert.equal(getTagName("release-{version}", "v1.0.0-rc.1"), "release-1.0.0-rc.1");
        assert.ok(isTagName(getTagName("v{version}", "v1.0.0-x-y.0.7z.92")));
    });

    test("2. no tag → null", () => {
        assert.equal(getTagName(false, "v1.3.9"), null);
    });

    test("3. not a milestone title → throws", () => {
        assert.throws(() => getTagName("v{version}", "Backlog"), /vX\.Y/);
    });

    [
        ["v1.2.3", true],
        ["release-1.2.3", true],
        ["v1..2", false],
        ["-v1", false],
        [".v1", false],
        ["tags/v1", false],
        ["v1 2", false],
        ["", false],
        [undefined, false],
    ].forEach(([tag, expected], i) => {
        test(`${i + 4}. ${JSON.stringify(tag)} → ${expected}`, () => {
            assert.equal(isTagName(tag), expected);
        });
    });
});

describe("buildReleaseApiArgs", () => {
    test("1. list: one page of releases", () => {
        assert.deepEqual(buildReleaseApiArgs("list", REPO, { page: 2 }), [
            "api", `repos/${REPO}/releases?per_page=100&page=2`,
            "--method", "GET",
            "-H", "Accept: application/vnd.github+json",
        ]);
    });

    test("2. create and update take the payload from stdin", () => {
        assert.deepEqual(buildReleaseApiArgs("create", REPO, { hasPayload: true }), [
            "api", `repos/${REPO}/releases`,
            "--method", "POST",
            "-H", "Accept: application/vnd.github+json",
            "--input", "-",
        ]);
        const update = buildReleaseApiArgs("update", REPO, { id: 42, hasPayload: true });
        assert.equal(update[1], `repos/${REPO}/releases/42`);
        assert.equal(update[3], "PATCH");
    });

    test("3. tag: the matching refs of one tag", () => {
        const args = buildReleaseApiArgs("tag", REPO, { tag: "v1.2.0" });
        assert.equal(args[1], `repos/${REPO}/git/matching-refs/tags/v1.2.0`);
        assert.equal(args[3], "GET");
    });

    ["delete", "upload", "constructor", undefined].forEach((action, i) => {
        test(`${i + 4}. action ${action} refused`, () => {
            assert.throws(() => buildReleaseApiArgs(action, REPO), /not allowed/);
        });
    });

    [
        ["update", { id: 0 }],
        ["update", { id: "42" }],
        ["update", {}],
        ["list", { page: 0 }],
        ["tag", { tag: "../milestones" }],
        ["tag", {}],
    ].forEach(([action, options], i) => {
        test(`${i + 8}. ${action} ${JSON.stringify(options)} refused`, () => {
            assert.throws(() => buildReleaseApiArgs(action, REPO, options));
        });
    });

    test("14. a bad repository is refused", () => {
        assert.throws(() => buildReleaseApiArgs("list", "../x"), /owner\/name/);
    });
});

describe("findRelease / getReleaseState / findRemoteTag", () => {
    const releases = [
        { id: 1, tag_name: "v1.1.0", draft: false },
        { id: 2, tag_name: "v1.2.0", draft: true },
    ];

    test("1. by tag, drafts included", () => {
        assert.equal(findRelease(releases, "v1.2.0").id, 2);
        assert.equal(findRelease(releases, "v1.3.0"), null);
    });

    test("2. none / draft / published", () => {
        assert.equal(getReleaseState(null), "none");
        assert.equal(getReleaseState(releases[1]), "draft");
        assert.equal(getReleaseState(releases[0]), "published");
    });

    test("3. the exact tag only: matching-refs matches by prefix", () => {
        const refs = [
            { ref: "refs/tags/v1.2.0", object: { sha: "aaa" } },
            { ref: "refs/tags/v1.2.0-rc", object: { sha: "bbb" } },
        ];
        assert.equal(findRemoteTag(refs, "v1.2.0"), "aaa");
        assert.equal(findRemoteTag(refs.slice(1), "v1.2.0"), null);
        assert.equal(findRemoteTag([], "v1.2.0"), null);
    });

    const unlinked = (id, extra = {}) => ({
        id, tag_name: `untagged-${id}`, name: "v1.3.0", draft: true, created_at: "2026-01-01T00:00:00Z", ...extra,
    });

    test("4. a draft that lost its tag is found by its name", () => {
        assert.equal(findRelease([...releases, unlinked(3)], "v1.3.0").id, 3);
        assert.equal(findRelease([...releases, unlinked(3)], "v1.4.0"), null);
    });

    test("5. the exact tag wins over the name", () => {
        const exact = { id: 4, tag_name: "v1.3.0", name: "anything", draft: true };
        assert.equal(findRelease([unlinked(3), exact], "v1.3.0").id, 4);
        assert.equal(findRelease([unlinked(3), { ...exact, draft: false }], "v1.3.0").id, 4);
    });

    test("6. a published release is never matched by name", () => {
        assert.equal(findRelease([unlinked(3, { draft: false })], "v1.3.0"), null);
        assert.equal(findRelease([{ id: 5, tag_name: "v1.2.9", name: "v1.3.0", draft: false }], "v1.3.0"), null);
    });

    test("7. a draft of another tag is not matched by name", () => {
        assert.equal(findRelease([{ id: 6, tag_name: "v1.2.9", name: "v1.3.0", draft: true }], "v1.3.0"), null);
        assert.equal(findRelease([unlinked(3, { name: null })], "v1.3.0"), null);
    });

    test("8. several drafts that lost the tag → the newest, then the highest id", () => {
        const older = unlinked(9, { created_at: "2026-01-01T00:00:00Z" });
        const newer = unlinked(7, { created_at: "2026-02-01T00:00:00Z" });
        assert.equal(findRelease([older, newer], "v1.3.0").id, 7);
        assert.equal(findRelease([newer, older], "v1.3.0").id, 7);
        assert.equal(findRelease([unlinked(7), unlinked(9), unlinked(8)], "v1.3.0").id, 9);
    });

    test("9. the list is left as it was", () => {
        const list = [unlinked(7), unlinked(9)];
        findRelease(list, "v1.3.0");
        assert.deepEqual(list.map((release) => release.id), [7, 9]);
    });
});

describe("getDraftPayload / getPublishPayload", () => {
    test("1. a draft is named by its tag and carries the tag, new or rewritten", () => {
        assert.deepEqual(getDraftPayload("v1.3.0", "notes"), {
            tag_name: "v1.3.0", name: "v1.3.0", body: "notes", draft: true, prerelease: false,
        });
    });

    test("2. publish restores the tag", () => {
        assert.deepEqual(getPublishPayload("v1.3.0"), { tag_name: "v1.3.0", draft: false, prerelease: false });
    });

    test("3. a milestone with a label is a pre-release, in the draft and at publish", () => {
        assert.equal(isPrerelease("v0.5.0-plugin"), true);
        assert.equal(isPrerelease("v0.5.0"), false);
        assert.equal(isPrerelease("v0.5"), false);
        assert.deepEqual(getDraftPayload("v0.5.0-plugin", "notes", true), {
            tag_name: "v0.5.0-plugin", name: "v0.5.0-plugin", body: "notes", draft: true, prerelease: true,
        });
        assert.deepEqual(getPublishPayload("v0.5.0-plugin", true), {
            tag_name: "v0.5.0-plugin", draft: false, prerelease: true,
        });
    });

    test("4. the draft of a pre-release is found by its name after the tag push", () => {
        const draft = { id: 3, draft: true, prerelease: true, name: "v0.5.0-plugin", tag_name: "untagged-1a2b" };
        assert.equal(findRelease([draft], "v0.5.0-plugin"), draft);
        assert.equal(findRelease([draft], "v0.5.0"), null);
    });
});

describe("pickReleaseMilestone", () => {
    test("1. the open release milestone wins", () => {
        const milestones = [
            { title: "v1.3.0", state: "closed" },
            { title: "Backlog", state: "open" },
            { title: "v1.4.0", state: "open" },
        ];
        assert.equal(pickReleaseMilestone(milestones).title, "v1.4.0");
    });

    test("2. none open → the highest closed one", () => {
        const milestones = [
            { title: "v1.10", state: "closed" },
            { title: "v1.9.5", state: "closed" },
            { title: "Backlog", state: "open" },
        ];
        assert.equal(pickReleaseMilestone(milestones).title, "v1.10");
    });

    test("3. no release milestone → null", () => {
        assert.equal(pickReleaseMilestone([]), null);
        assert.equal(pickReleaseMilestone([{ title: "Someday", state: "closed" }]), null);
    });

    test("4. several open: the current one — bound to the branch, else the lowest without a branch", () => {
        const milestones = [
            { title: "v1.3.0", state: "closed" },
            { title: "v1.4.0", state: "open" },
            { title: "v1.3.1", state: "open" },
        ];
        const branches = ["main", "v1.4.0"];
        assert.equal(pickReleaseMilestone(milestones, { branch: "main", branches }).title, "v1.3.1");
        assert.equal(pickReleaseMilestone(milestones, { branch: "v1.4.0", branches }).title, "v1.4.0");
    });

    test("4a. a milestone with a label is released before its version", () => {
        const milestones = [
            { title: "v0.4", state: "closed" },
            { title: "v0.5", state: "open" },
            { title: "v0.5.0-plugin", state: "open" },
        ];
        assert.equal(pickReleaseMilestone(milestones).title, "v0.5.0-plugin");
        const released = [{ title: "v0.5.0-plugin", state: "closed" }, { title: "v0.5.0-beta", state: "closed" }];
        assert.equal(pickReleaseMilestone(released).title, "v0.5.0-plugin");
    });

    test("5. every open milestone lives in another branch → the highest closed one", () => {
        const milestones = [{ title: "v1.3.0", state: "closed" }, { title: "v1.4.0", state: "open" }];
        const picked = pickReleaseMilestone(milestones, { branch: "main", branches: ["main", "v1.4.0"] });
        assert.equal(picked.title, "v1.3.0");
    });
});

describe("getBranchState", () => {
    test("a milestone without a branch", () => {
        assert.equal(getBranchState({ milestoneBranch: null, branch: "main", isMerged: false }), "none");
        assert.equal(getBranchState({ milestoneBranch: null, branch: null, isMerged: true }), "none");
    });

    test("the milestone lives in the current branch", () => {
        assert.equal(getBranchState({ milestoneBranch: "v1.4.0", branch: "v1.4.0", isMerged: true }), "current");
        assert.equal(getBranchState({ milestoneBranch: "v1.4.0", branch: "v1.4.0", isMerged: false }), "current");
    });

    test("its branch against HEAD of another branch", () => {
        assert.equal(getBranchState({ milestoneBranch: "v1.4.0", branch: "main", isMerged: true }), "merged");
        assert.equal(getBranchState({ milestoneBranch: "v1.4.0", branch: "main", isMerged: false }), "unmerged");
    });

    test("a detached HEAD is not the milestone branch", () => {
        assert.equal(getBranchState({ milestoneBranch: "v1.4.0", branch: null, isMerged: false }), "unmerged");
    });
});

describe("getPreviousTag", () => {
    const milestones = [
        { title: "v1.9.5", state: "closed" },
        { title: "v1.10", state: "closed" },
        { title: "v1.10.1", state: "open" },
        { title: "v1.11", state: "open" },
        { title: "Backlog", state: "open" },
    ];

    test("1. the highest closed release title below the current one, compared as versions", () => {
        assert.equal(getPreviousTag("v{version}", milestones, "v1.10.1"), "v1.10.0");
        assert.equal(getPreviousTag("v{version}", milestones, "v1.10"), "v1.9.5");
    });

    test("2. open milestones and later ones do not count", () => {
        assert.equal(getPreviousTag("v{version}", milestones, "v1.11"), "v1.10.0");
        const later = [...milestones, { title: "v1.12", state: "closed" }];
        assert.equal(getPreviousTag("v{version}", later, "v1.11"), "v1.10.0");
    });

    test("3. the same version in the other form is not the previous release", () => {
        const sameVersion = [{ title: "v2.0", state: "closed" }, { title: "v1.9.9", state: "closed" }];
        assert.equal(getPreviousTag("v{version}", sameVersion, "v2.0.0"), "v1.9.9");
    });

    test("3a. a closed milestone with a label is earlier than its version", () => {
        const withLabel = [
            { title: "v0.4", state: "closed" },
            { title: "v0.5.0-plugin", state: "closed" },
            { title: "v0.5", state: "open" },
        ];
        assert.equal(getPreviousTag("v{version}", withLabel, "v0.5"), "v0.5.0-plugin");
        assert.equal(getPreviousTag("v{version}", withLabel, "v0.5.0-plugin"), "v0.4.0");
        assert.equal(getPreviousTag("v{version}", withLabel, "v0.6"), "v0.5.0-plugin");
    });

    test("4. the tag follows release.tag", () => {
        assert.equal(getPreviousTag("release-{version}", milestones, "v1.11"), "release-1.10.0");
    });

    test("5. the first release or no tag → null", () => {
        assert.equal(getPreviousTag("v{version}", milestones, "v1.9.5"), null);
        assert.equal(getPreviousTag("v{version}", [], "v1.0"), null);
        assert.equal(getPreviousTag(false, milestones, "v1.11"), null);
    });
});

describe("isEmptyRepoError", () => {
    const failure = (text) => `gh api repos/owner/name/git/matching-refs/tags/v0.0.0 failed: ${text}`;

    test("1. 409 «Git Repository is empty» of the tag lookup and of the release list → an empty repository", () => {
        assert.equal(isEmptyRepoError(failure("gh: Git Repository is empty. (HTTP 409)")), true);
        assert.equal(
            isEmptyRepoError("gh api repos/owner/name/releases?per_page=100&page=1 failed: "
                + "gh: Git Repository is empty. (HTTP 409)"),
            true,
        );
    });

    test("2. any other failure is not one", () => {
        [
            failure("gh: Not Found (HTTP 404)"),
            failure("gh: Conflict (HTTP 409)"),
            failure("gh: Git Repository is empty. (HTTP 500)"),
            failure("gh: Bad credentials (HTTP 401)"),
            failure("error connecting to api.github.com"),
            "gh not found",
            "",
            undefined,
        ].forEach((message) => assert.equal(isEmptyRepoError(message), false, String(message)));
    });
});

describe("getDraftRefusal", () => {
    const draft = { id: 2, draft: true, html_url: "https://x/2" };
    const state = { tag: "v1.2.0", release: null, emptyRepo: false };

    test("1. no release yet, or a draft to rewrite → allowed", () => {
        assert.equal(getDraftRefusal(state), null);
        assert.equal(getDraftRefusal({ ...state, release: draft }), null);
    });

    test("2. a published release → refused with its link", () => {
        assert.match(
            getDraftRefusal({ ...state, release: { ...draft, draft: false } }),
            /v1\.2\.0 is already published: https:\/\/x\/2/,
        );
    });

    test("3. a repository without commits → the push comes first", () => {
        assert.match(
            getDraftRefusal({ ...state, emptyRepo: true }),
            /no commits on GitHub.*v1\.2\.0.*push the release first/,
        );
    });
});

describe("getPushRefusal on an empty repository", () => {
    test("1. the tag lookup reads as «not on GitHub», so the first release is pushed", () => {
        const state = { branch: "main", tag: "v0.0.0", localTag: "aaa", tagAtHead: true };
        assert.equal(getPushRefusal({ ...state, remoteTag: findRemoteTag([], "v0.0.0") }), null);
    });
});

describe("getPublishRefusal", () => {
    const draft = { id: 2, draft: true, html_url: "https://x/2" };
    const state = { tag: "v1.2.0", release: draft, localTag: "aaa", remoteTag: "aaa" };

    test("1. a draft whose tag is on GitHub and is the local one → allowed", () => {
        assert.equal(getPublishRefusal(state), null);
    });

    test("2. no local tag, the tag is on GitHub → allowed", () => {
        assert.equal(getPublishRefusal({ ...state, localTag: null }), null);
    });

    [
        [{ release: null }, /no draft/],
        [{ release: { ...draft, draft: false } }, /already published/],
        [{ remoteTag: null }, /not on GitHub/],
        [{ remoteTag: "bbbbbbbbb" }, /not the local one/],
    ].forEach(([change, message], i) => {
        test(`${i + 3}. refused: ${JSON.stringify(change)}`, () => {
            assert.match(getPublishRefusal({ ...state, ...change }), message);
        });
    });
});

describe("buildPushArgs / isBranchName", () => {
    test("1. the branch and the tag go to the HTTPS URL of the repository by full ref name, no refspecs", () => {
        const args = buildPushArgs(REPO, { branch: "main", tag: "v1.2.0" });
        assert.deepEqual(args.slice(-4), [
            "push", "https://github.com/owner/name.git", "refs/heads/main", "refs/tags/v1.2.0",
        ]);
        assert.ok(!args.some((arg) => arg.startsWith("--force") || arg === "-f" || arg.includes(":")
            && !arg.startsWith("credential.helper=") && !arg.startsWith("https://")));
    });

    test("2. the token is read from the environment by the helper, never passed as an argument", () => {
        const args = buildPushArgs(REPO, { branch: "main", tag: null });
        assert.deepEqual(args.slice(0, 3), ["-c", "credential.helper=", "-c"]);
        assert.ok(args[3].includes(`password=$${PUSH_TOKEN_VARIABLE}`));
        assert.deepEqual(args.slice(-3), ["push", "https://github.com/owner/name.git", "refs/heads/main"]);
    });

    ["main", "release/2.1", "feature-x_1.2"].forEach((branch, i) => {
        test(`${i + 3}. a branch name: ${branch}`, () => assert.ok(isBranchName(branch)));
    });

    ["", "-f", "--force", "main:other", "+main", "a..b", ".hidden", "a/.b", "main.", "a b", "/main", "main/"]
        .forEach((branch, i) => {
            test(`${i + 6}. refused: ${JSON.stringify(branch)}`, () => {
                assert.equal(isBranchName(branch), false);
                assert.throws(() => buildPushArgs(REPO, { branch, tag: null }), /not a branch name/);
            });
        });

    test("18. a bad tag or repository is refused", () => {
        assert.throws(() => buildPushArgs(REPO, { branch: "main", tag: "--delete" }), /not a tag name/);
        assert.throws(() => buildPushArgs("owner", { branch: "main", tag: null }), /"owner\/name"/);
    });

    test("19. a branch and a tag of one name stay two refs", () => {
        const args = buildPushArgs(REPO, { branch: "v1.4.0", tag: "v1.4.0" });
        assert.deepEqual(args.slice(-2), ["refs/heads/v1.4.0", "refs/tags/v1.4.0"]);
    });
});

describe("getPushRefusal", () => {
    const state = { branch: "main", tag: "v1.2.0", localTag: "aaa", tagAtHead: true, remoteTag: null };

    test("1. the local tag at HEAD, not on GitHub → allowed", () => {
        assert.equal(getPushRefusal(state), null);
    });

    test("2. no tag in the config → the branch alone is allowed", () => {
        assert.equal(getPushRefusal({ branch: "main", tag: null, localTag: null, tagAtHead: null, remoteTag: null }), null);
    });

    [
        [{ branch: null }, /not on a branch/],
        [{ localTag: null, tagAtHead: null }, /no local tag/],
        [{ remoteTag: "aaa" }, /on GitHub already/],
        [{ tagAtHead: false }, /not at HEAD/],
    ].forEach(([change, message], i) => {
        test(`${i + 3}. refused: ${JSON.stringify(change)}`, () => {
            assert.match(getPushRefusal({ ...state, ...change }), message);
        });
    });
});

describe("explainPushFailure", () => {
    test("1. a rejection says the user decides and never forces", () => {
        const stderr = " ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs";
        assert.match(explainPushFailure(stderr, "main"), /GitHub has commits that main lacks.*never force/);
    });

    test("2. any other failure keeps git's message", () => {
        assert.equal(explainPushFailure("fatal: Authentication failed\n", "main"),
            "git push failed: fatal: Authentication failed");
    });
});

describe("a pre-release between two versions, scheme minor", () => {
    test("plan v0.5.0-plugin after v0.4, release it as a pre-release, then plan v0.5", () => {
        const milestones = [{ title: "v0.4", state: "closed" }];
        assert.equal(isMilestoneTitle("v0.5.0-plugin"), true);
        assert.equal(isMilestoneTitle("v0.5-plugin"), false);
        milestones.push({ title: "v0.5.0-plugin", state: "open" });

        const picked = pickReleaseMilestone(milestones, { branch: "main", branches: ["main"] });
        assert.equal(picked.title, "v0.5.0-plugin");
        const tag = getTagName("v{version}", picked.title);
        assert.equal(tag, "v0.5.0-plugin");
        assert.equal(getPreviousTag("v{version}", milestones, picked.title), "v0.4.0");
        assert.equal(getDraftPayload(tag, "notes", isPrerelease(picked.title)).prerelease, true);
        assert.equal(getPublishPayload(tag, isPrerelease(picked.title)).prerelease, true);
        picked.state = "closed";

        assert.equal(getNextVersion(milestones, "minor"), "v0.5");
        assert.equal(getNextVersion(milestones, "patch"), "v0.5.0");
    });
});
