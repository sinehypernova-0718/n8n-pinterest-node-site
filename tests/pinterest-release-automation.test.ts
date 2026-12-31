import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as libNs from "../scripts/lib/pinterest-release.mjs";
import { addDays, futureReleaseDate, readBaselineReleases } from "./release-fixtures";

const lib: any = libNs;
const REPO_ROOT = path.resolve(__dirname, "..");
const DELIVER = path.join(REPO_ROOT, "scripts/deliver-pinterest-release.mjs");
const BASELINE = path.join(REPO_ROOT, "data/releases.ts");
const WORKFLOW_MD = path.join(REPO_ROOT, ".github/workflows/pinterest-release-entry.md");
const WORKFLOW_LOCK = path.join(REPO_ROOT, ".github/workflows/pinterest-release-entry.lock.yml");
const EMPTY_RELEASES = 'export const releases: Release[] = [];\n';
const FUTURE_DATE = futureReleaseDate(readBaselineReleases());
const MISMATCH_DATE = addDays(FUTURE_DATE, -1);

function makeEvent(overrides: Record<string, unknown> = {}, payloadOverrides: Record<string, unknown> = {}) {
  const tag = (payloadOverrides.tag_name as string) || "v9.9.9";
  return {
    action: "pinterest_release_published",
    client_payload: {
      source_repository: "sinehypernova-0718/n8n-nodes-pinterest",
      tag_name: tag,
      release_url: `https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/${tag}`,
      published_at: FUTURE_DATE + "T10:00:00Z",
      release_body: "Adds a new widget operation.",
      changelog_section: "## [v9.9.9] - " + FUTURE_DATE + "\n- Adds a new widget operation.",
      prerelease: false,
      ...payloadOverrides,
    },
    ...overrides,
  };
}

function context(releasesSource = EMPTY_RELEASES, event = makeEvent()) {
  return lib.validateDispatchEvent(event, { releasesSource });
}

function validEntry(overrides: Record<string, unknown> = {}) {
  return {
    version: "9.9.9",
    date: FUTURE_DATE,
    title: "Widget Operation",
    summary: "Adds a new widget operation.",
    type: "feature",
    highlights: ["Adds a new widget operation.", "Keeps existing widget behavior."],
    githubReleaseUrl: "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v9.9.9",
    npmUrl: "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/9.9.9",
    tags: ["widget", "release"],
    status: "published",
    ...overrides,
  };
}

function fakeFetch(routes: Record<string, { status: number; body: unknown }>) {
  return async (url: string) => {
    const match = Object.keys(routes).find((key) => url.includes(key));
    const route = match ? routes[match] : { status: 404, body: { message: "not found" } };
    const body = typeof route.body === "string" ? route.body : JSON.stringify(route.body);
    return { ok: route.status >= 200 && route.status < 300, status: route.status, text: async () => body };
  };
}

function sourceRoutes(extra: Record<string, { status: number; body: unknown }> = {}) {
  const release = {
    tag_name: "v9.9.9",
    html_url: "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v9.9.9",
    published_at: FUTURE_DATE + "T10:00:00Z",
    prerelease: false,
    draft: false,
    body: "Adds a new widget operation.",
  };
  return {
    "/releases/tags/v9.9.9": { status: 200, body: release },
    "/contents/CHANGELOG.md": { status: 200, body: "# Changelog\n## [v9.9.9] - " + FUTURE_DATE + "\n- Adds a new widget operation.\n## [v9.9.8] - 2026-12-01\n- Old.\n" },
    "/releases?per_page=30": {
      status: 200,
      body: [{ tag_name: "v9.9.8", published_at: "2026-12-01T00:00:00Z", draft: false }],
    },
    "/compare/v9.9.8...v9.9.9": {
      status: 200,
      body: {
        commits: [
          { sha: "aaaaaaaaaaaaaaaa", commit: { message: "feat: widget one (#12)" } },
          { sha: "bbbbbbbbbbbbbbbb", commit: { message: "fix: widget two (#13)" } },
        ],
      },
    },
    "/commits/aaaaaaaaaaaaaaaa/pulls": { status: 200, body: [{ number: 12, title: "Widget one", html_url: "https://github.com/example/pull/12" }] },
    "/commits/bbbbbbbbbbbbbbbb/pulls": { status: 200, body: [{ number: 13, title: "Widget two", html_url: "https://github.com/example/pull/13" }] },
    ...extra,
  };
}

function makeGitSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pinterest-automation-test-"));
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  fs.copyFileSync(BASELINE, path.join(root, "data/releases.ts"));
  fs.writeFileSync(path.join(root, "README.md"), "baseline\n", "utf8");
  const git = (args: string[]) => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  };
  git(["init", "-q"]);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "add", "."]);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "baseline"]);
  return root;
}

function makeSourceDoc(event: any) {
  const payload = event.client_payload;
  const tag = payload.tag_name as string;
  const version = tag.slice(1);
  const doc: any = {
    schema: lib.SOURCE_SCHEMA,
    trusted: {
      version,
      tag,
      date: payload.published_at.slice(0, 10),
      publishedAt: payload.published_at,
      prerelease: payload.prerelease,
      status: payload.prerelease ? "prerelease" : "published",
      releaseUrl: payload.release_url,
      npmUrl: lib.expectedNpmUrl(version),
      sourceRepository: payload.source_repository,
    },
    releaseNotes: payload.release_body,
    changelogSection: payload.changelog_section,
    relatedPullRequests: [{ number: 12, title: "feat: add widget operation", url: "https://github.com/example/pull/12" }],
    commits: [],
    missingSources: [],
    truncated: { releaseNotes: false, changelogSection: false },
  };
  doc.classification = lib.classifyReleaseType({
    version: doc.trusted.version,
    releaseNotes: doc.releaseNotes,
    changelogSection: doc.changelogSection,
    relatedPullRequests: doc.relatedPullRequests,
    commits: doc.commits,
  });
  return doc;
}

// Mirrors the compiled safe-output job layout: agent_output.json and
// agent/pinterest-release-source.json both live under safe-jobs/.
function runDeliver(
  root: string,
  event: object,
  agentOutput: object,
  options: { omitSource?: boolean; sourceDoc?: any } = {},
) {
  const eventPath = path.join(root, "event.json");
  const safeJobsDir = path.join(root, "runner-temp", "gh-aw", "safe-jobs");
  const agentDir = path.join(safeJobsDir, "agent");
  fs.mkdirSync(agentDir, { recursive: true });
  const outputPath = path.join(safeJobsDir, "agent_output.json");
  const sourcePath = path.join(agentDir, "pinterest-release-source.json");
  fs.writeFileSync(eventPath, JSON.stringify(event), "utf8");
  fs.writeFileSync(outputPath, JSON.stringify(agentOutput), "utf8");
  if (options.omitSource) {
    fs.rmSync(sourcePath, { force: true });
  } else {
    fs.writeFileSync(sourcePath, JSON.stringify(options.sourceDoc ?? makeSourceDoc(event)), "utf8");
  }
  return spawnSync(process.execPath, [DELIVER, eventPath, outputPath, sourcePath], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_PATH: "" },
  });
}
describe("event validation", () => {
  it("accepts a valid published release", () => {
    const ctx = context();
    expect(ctx.version).toBe("9.9.9");
    expect(ctx.status).toBe("published");
    expect(ctx.date).toBe(FUTURE_DATE);
  });
  it("accepts a valid prerelease", () => {
    const ctx = context(EMPTY_RELEASES, makeEvent({}, { tag_name: "v9.9.9-rc.1", prerelease: true }));
    expect(ctx.status).toBe("prerelease");
    expect(ctx.version).toBe("9.9.9-rc.1");
  });
  it("rejects an invalid repository", () => {
    expect(() => context(EMPTY_RELEASES, makeEvent({}, { source_repository: "evil/repo" }))).toThrow(/source repository/i);
  });
  it("rejects an invalid event type", () => {
    expect(() => context(EMPTY_RELEASES, makeEvent({ action: "push" }))).toThrow(/dispatch action/i);
  });
  it("rejects missing release metadata", () => {
    const event = makeEvent();
    delete (event.client_payload as any).release_body;
    expect(() => lib.validateDispatchEvent(event, { releasesSource: EMPTY_RELEASES })).toThrow(/missing release metadata/i);
  });
  it("rejects a malformed release URL", () => {
    expect(() => context(EMPTY_RELEASES, makeEvent({}, { release_url: "https://example.com/release" }))).toThrow(/release_url/i);
  });
  it("rejects a duplicate version", () => {
    expect(() => context('export const releases = [{ version: "9.9.9" }];')).toThrow(/already exists/i);
  });
  it("rejects an invalid publication date", () => {
    expect(() => context(EMPTY_RELEASES, makeEvent({}, { published_at: "2026-13-40T10:00:00Z" }))).toThrow(/valid date/i);
  });
});

describe("deterministic release classification", () => {
  it("classifies a release with a conventional feat change as feature", () => {
    const result = lib.classifyReleaseType({
      version: "0.5.0",
      releaseNotes:
        "## What's Changed\n" +
        "* feat(ad-groups): add Ad Groups resource by @sinehypernova-0718 in https://github.com/x/y/pull/31\n" +
        "* fix(ci): guard npm >= 11.5.1 for OIDC trusted publishing by @sinehypernova-0718 in https://github.com/x/y/pull/29\n" +
        "* ci: dispatch published releases to website automation by @sinehypernova-0718 in https://github.com/x/y/pull/30",
      changelogSection: "",
    });
    expect(result).toEqual({ type: "feature", rule: "conventional-feature", signals: ["type:feat"] });
  });
  it("classifies a release with only fix, perf, or refactor changes as improvement", () => {
    expect(
      lib.classifyReleaseType({
        version: "0.5.1",
        releaseNotes:
          "* fix(ads): address resource review findings by @u in https://github.com/x/y/pull/34\n" +
          "* perf: speed up board lookups by @u in https://github.com/x/y/pull/35",
      }).type,
    ).toBe("improvement");
    expect(
      lib.classifyReleaseType({
        version: "0.5.1",
        changelogSection: "- refactor: split request builders [`#9`](https://github.com/x/y/pull/9)",
      }).type,
    ).toBe("improvement");
  });
  it("classifies a release with only maintenance changes as maintenance", () => {
    expect(
      lib.classifyReleaseType({
        version: "0.5.2",
        releaseNotes:
          "* ci: dispatch published releases to website automation by @u in https://github.com/x/y/pull/30\n" +
          "* docs: update README by @u in https://github.com/x/y/pull/36",
      }).type,
    ).toBe("maintenance");
    // A maintenance scope overrides feat/fix types such as fix(ci).
    expect(
      lib.classifyReleaseType({
        version: "0.5.2",
        relatedPullRequests: [{ title: "fix(ci): guard npm >= 11.5.1" }],
      }),
    ).toMatchObject({ type: "maintenance", signals: ["scope:ci"] });
  });
  it("classifies security and breaking releases ahead of feature or improvement", () => {
    expect(
      lib.classifyReleaseType({
        version: "0.6.0",
        releaseNotes: "* feat(ads): add Ads resource\n* fix(security): harden upload validation",
      }).type,
    ).toBe("security");
    expect(lib.classifyReleaseType({ version: "0.6.0", releaseNotes: "Addresses CVE-2026-12345." }).type).toBe("security");
    expect(lib.classifyReleaseType({ version: "1.0.0", releaseNotes: "* feat!: remove legacy authentication" }).type).toBe("breaking");
    expect(
      lib.classifyReleaseType({ version: "0.6.0", releaseNotes: "BREAKING CHANGE: renamed the board section resource" }).type,
    ).toBe("breaking");
  });
  it("uses a conventional-commit BREAKING CHANGE footer as a breaking signal", async () => {
    const routes = sourceRoutes({
      "/compare/v9.9.8...v9.9.9": {
        status: 200,
        body: {
          commits: [
            {
              sha: "dddddddddddddddd",
              commit: {
                message:
                  "feat(api): rename the resource\n\nBREAKING CHANGE: the resource option was renamed",
              },
            },
          ],
        },
      },
      "/commits/dddddddddddddddd/pulls": {
        status: 200,
        body: [{ number: 15, title: "feat(api): rename the resource", html_url: "https://github.com/example/pull/15" }],
      },
    });
    const doc = await lib.collectReleaseSource({
      event: makeEvent(),
      releasesSource: EMPTY_RELEASES,
      fetchImpl: fakeFetch(routes),
      token: "",
    });
    expect(doc.commits[0]).toMatchObject({ title: "feat(api): rename the resource", breaking: true });
    expect(doc.classification).toEqual({
      type: "breaking",
      rule: "breaking-change-marker",
      signals: ["commit-breaking-change-footer"],
    });
    expect(lib.validateNormalizedSource(JSON.parse(JSON.stringify(doc)), context()).classification.type).toBe("breaking");
    // Direct classification without the flag stays feature (title-only fallback).
    expect(
      lib.classifyReleaseType({
        version: "0.6.0",
        releaseNotes: "* feat(api): rename the resource by @u in https://github.com/x/y/pull/15",
      }).type,
    ).toBe("feature");
    // Tampering with the stored type is rejected by deterministic recomputation.
    const tampered = JSON.parse(JSON.stringify(doc));
    tampered.classification.type = "feature";
    expect(() => lib.validateNormalizedSource(tampered, context())).toThrow(/classification/i);
  });
  it("classifies the first release version as initial even when it adds features", () => {
    expect(lib.classifyReleaseType({ version: "0.1.0", releaseNotes: "* feat: add Pin and Board resources" }).type).toBe("initial");
  });
  it("falls back to improvement when no conventional change title is present", () => {
    expect(
      lib.classifyReleaseType({
        version: "0.6.0",
        releaseNotes: "Adds a new widget operation.",
        relatedPullRequests: [{ title: "Widget one" }],
      }),
    ).toEqual({ type: "improvement", rule: "fallback-no-conventional-signal", signals: [] });
  });
  it("extracts conventional titles from release notes, changelog, pull requests, and commits", () => {
    expect(
      lib.collectReleaseChangeTitles({
        releaseNotes: "* feat(ad-groups): add Ad Groups resource by @solve in https://github.com/o/r/pull/31",
        changelogSection:
          "- fix: omit null fields [`#24`](https://github.com/o/r/pull/24)\n" +
          "- docs: add guide [`e4736f8`](https://github.com/o/r/commit/e4736f8)",
        relatedPullRequests: [{ title: "perf: faster pin listing" }],
        commits: [{ title: "chore: release 0.5.0 (#40)" }],
      }),
    ).toEqual([
      "feat(ad-groups): add Ad Groups resource",
      "fix: omit null fields",
      "docs: add guide",
      "perf: faster pin listing",
      "chore: release 0.5.0",
    ]);
  });
  it("includes the deterministic classification in the prepared release source", async () => {
    const doc = await lib.collectReleaseSource({
      event: makeEvent(),
      releasesSource: EMPTY_RELEASES,
      fetchImpl: fakeFetch(sourceRoutes()),
      token: "",
    });
    expect(doc.classification).toEqual({ type: "feature", rule: "conventional-feature", signals: ["type:feat"] });

    const fixRoutes = sourceRoutes({
      "/compare/v9.9.8...v9.9.9": {
        status: 200,
        body: { commits: [{ sha: "cccccccccccccccc", commit: { message: "fix: widget repair (#14)" } }] },
      },
      "/commits/cccccccccccccccc/pulls": {
        status: 200,
        body: [{ number: 14, title: "fix: widget repair", html_url: "https://github.com/example/pull/14" }],
      },
    });
    const fixDoc = await lib.collectReleaseSource({
      event: makeEvent(),
      releasesSource: EMPTY_RELEASES,
      fetchImpl: fakeFetch(fixRoutes),
      token: "",
    });
    expect(fixDoc.classification.type).toBe("improvement");
  });
  it("validates the classification stored in the release source artifact", () => {
    const ctx = context();
    const doc = lib.normalizeReleaseSourceForTest({
      context: ctx,
      releaseNotes: "* feat: add widget",
      changelogSection: "",
    });
    expect(doc.classification.type).toBe("feature");
    expect(lib.validateNormalizedSource(JSON.parse(JSON.stringify(doc)), ctx).classification.type).toBe("feature");
    const tampered = JSON.parse(JSON.stringify(doc));
    tampered.classification.type = "improvement";
    expect(() => lib.validateNormalizedSource(tampered, ctx)).toThrow(/classification/i);
    const missing = JSON.parse(JSON.stringify(doc));
    delete missing.classification;
    expect(() => lib.validateNormalizedSource(missing, ctx)).toThrow(/classification/i);
  });
});

describe("source preparation", () => {
  it("extracts the tagged changelog section only", () => {
    const section = lib.parseChangelogSection("# Changelog\n## [v1.0.0]\n- New\n## [v0.9.0]\n- Old", "v1.0.0");
    expect(section).toContain("- New");
    expect(section).not.toContain("- Old");
  });
  it("reports an absent changelog section but keeps usable release notes", async () => {
    const routes = sourceRoutes({ "/contents/CHANGELOG.md": { status: 404, body: "not found" } });
    const doc = await lib.collectReleaseSource({ event: makeEvent({}, { changelog_section: "" }), releasesSource: EMPTY_RELEASES, fetchImpl: fakeFetch(routes), token: "" });
    expect(doc.releaseNotes).toContain("widget");
    expect(doc.changelogSection).toBe("");
    expect(doc.missingSources).toContain("changelogSection:fetchFailed");
  });
  it("accepts an empty release body when a changelog section exists", async () => {
    const routes = sourceRoutes();
    (routes["/releases/tags/v9.9.9"].body as any).body = "";
    const doc = await lib.collectReleaseSource({ event: makeEvent({}, { release_body: "" }), releasesSource: EMPTY_RELEASES, fetchImpl: fakeFetch(routes), token: "" });
    expect(doc.releaseNotes).toBe("");
    expect(doc.changelogSection).toContain("widget");
  });
  it("fails safely when no source material exists", async () => {
    const routes = sourceRoutes({ "/contents/CHANGELOG.md": { status: 404, body: "not found" } });
    (routes["/releases/tags/v9.9.9"].body as any).body = "";
    await expect(lib.collectReleaseSource({ event: makeEvent({}, { release_body: "", changelog_section: "" }), releasesSource: EMPTY_RELEASES, fetchImpl: fakeFetch(routes), token: "" })).rejects.toThrow(/insufficient source material/i);
  });
  it("collects multiple related PRs", async () => {
    const doc = await lib.collectReleaseSource({ event: makeEvent(), releasesSource: EMPTY_RELEASES, fetchImpl: fakeFetch(sourceRoutes()), token: "" });
    expect(doc.relatedPullRequests.map((p: any) => p.number)).toEqual([12, 13]);
    expect(doc.commits).toHaveLength(2);
  });
  it("records missing optional metadata without failing", async () => {
    const routes = sourceRoutes({ "/releases?per_page=30": { status: 500, body: { message: "boom" } } });
    const doc = await lib.collectReleaseSource({ event: makeEvent(), releasesSource: EMPTY_RELEASES, fetchImpl: fakeFetch(routes), token: "" });
    expect(doc.missingSources).toContain("compare:fetchFailed");
    expect(doc.relatedPullRequests).toEqual([]);
  });
  it("rejects release metadata that conflicts with the dispatch event", async () => {
    const routes = sourceRoutes();
    (routes["/releases/tags/v9.9.9"].body as any).prerelease = true;
    await expect(lib.collectReleaseSource({ event: makeEvent(), releasesSource: EMPTY_RELEASES, fetchImpl: fakeFetch(routes), token: "" })).rejects.toThrow(/prerelease conflicts/i);
  });
  it("bounds oversized source input", () => {
    const ctx = context();
    const huge = "x".repeat(50000);
    const doc = lib.normalizeReleaseSourceForTest({ context: ctx, releaseNotes: huge, changelogSection: huge });
    expect(doc.truncated.releaseNotes).toBe(true);
    expect(doc.truncated.changelogSection).toBe(true);
    expect(JSON.stringify(doc).length).toBeLessThanOrEqual(lib.MAX_SOURCE_DOC_CHARS);
  });
});

describe("AI output validation", () => {
  const ctx = context();
  const options = { sourceText: "Adds a new widget operation.", relatedPullRequestNumbers: [] };
  it("accepts a valid structured entry", () => {
    const entry = lib.validateReleaseEntry(validEntry(), ctx, options);
    expect(entry.version).toBe("9.9.9");
  });
  it("rejects missing required fields", () => {
    const entry = validEntry();
    delete (entry as any).title;
    expect(() => lib.validateReleaseEntry(entry, ctx, options)).toThrow(/missing required field/i);
  });
  it("rejects unexpected fields", () => {
    expect(() => lib.validateReleaseEntry(validEntry({ featured: true }), ctx, options)).toThrow(/unexpected field/i);
  });
  it("rejects a version mismatch", () => {
    expect(() => lib.validateReleaseEntry(validEntry({ version: "1.0.0" }), ctx, options)).toThrow(/version mismatch/i);
  });
  it("rejects a date mismatch", () => {
    expect(() => lib.validateReleaseEntry(validEntry({ date: MISMATCH_DATE }), ctx, options)).toThrow(/date mismatch/i);
  });
  it("rejects a prerelease mismatch", () => {
    expect(() => lib.validateReleaseEntry(validEntry({ status: "prerelease" }), ctx, options)).toThrow(/status mismatch/i);
  });
  it("rejects unsupported references", () => {
    expect(() => lib.validateReleaseEntry(validEntry({ summary: "Adds thing, see #999 and version 2.0.0." }), ctx, options)).toThrow(/unsupported reference/i);
    expect(() => lib.validateReleaseEntry(validEntry({ summary: "See https://example.com/evil" }), ctx, options)).toThrow(/unsupported reference/i);
  });
  it("rejects invalid output format", () => {
    expect(() => lib.extractEntryFromAgentOutput({ items: [{ type: "submit_release_entry", entry: "not json" }] }, ctx, options)).toThrow(/not valid JSON/i);
    expect(() => lib.extractEntryFromAgentOutput({ items: [] }, ctx, options)).toThrow(/exactly one submit_release_entry/i);
    expect(() => lib.extractEntryFromAgentOutput({ wrong: true }, ctx, options)).toThrow(/items array/i);
  });
  it("preserves trusted release URLs verbatim", () => {
    const entry = lib.validateReleaseEntry(
      validEntry({
        githubReleaseUrl: "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v9.9.9",
        npmUrl: "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/9.9.9",
      }),
      ctx,
      options,
    );
    expect(entry.githubReleaseUrl).toBe(ctx.releaseUrl);
    expect(entry.npmUrl).toBe(ctx.npmUrl);
  });
  it("normalizes Markdown backtick delimiters around the npm package name", () => {
    const failingNpmUrl =
      "https://www.npmjs.com/package/`@sinehypernova-0718/n8n-nodes-pinterest`/v/0.5.0";
    const failingCtx = lib.validateDispatchEvent(makeEvent({}, { tag_name: "v0.5.0" }), {
      releasesSource: EMPTY_RELEASES,
    });
    const rawEntry = validEntry({
      version: "0.5.0",
      githubReleaseUrl: "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v0.5.0",
      npmUrl: failingNpmUrl,
    });
    const entry = lib.validateReleaseEntry(rawEntry, failingCtx, options);
    expect(entry.npmUrl).toBe(failingCtx.npmUrl);
    const extracted = lib.extractEntryFromAgentOutput(
      { items: [{ type: "submit_release_entry", entry: JSON.stringify(rawEntry) }] },
      failingCtx,
      options,
    );
    expect(extracted.npmUrl).toBe(failingCtx.npmUrl);
  });
  it("still rejects genuinely incorrect npmUrl values after backtick normalization", () => {
    const base = "https://www.npmjs.com/package/`@sinehypernova-0718/n8n-nodes-pinterest`/v/9.9.9";
    for (const npmUrl of [
      base.replace("/v/9.9.9", "/v/9.9.8"),
      base + "/",
      base.replace("https://", "http://"),
      base.replace("`@sinehypernova-0718/n8n-nodes-pinterest`", "`@sinehypernova-0718/n8n-nodes-pinterest"),
      base.replace("/v/9.9.9", "/v/`9.9.9`"),
      "`" + base.replace("`@sinehypernova-0718/n8n-nodes-pinterest`", "@sinehypernova-0718/n8n-nodes-pinterest") + "`",
    ]) {
      expect(() => lib.validateReleaseEntry(validEntry({ npmUrl }), ctx, options)).toThrow(/npmUrl mismatch/i);
    }
  });
  it("rejects any reconstructed or normalized npmUrl", () => {
    const valid = "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/9.9.9";
    for (const npmUrl of [
      valid + "/",
      valid.replace("https://", "http://"),
      valid.replace("www.npmjs.com", "npmjs.com"),
      valid.replace("@sinehypernova-0718", "%40sinehypernova-0718"),
      valid.replace("@sinehypernova-0718/", "@sinehypernova-0718%2F"),
      valid.replace("/v/9.9.9", ""),
      valid.replace("/v/9.9.9", "/v/9.9.8"),
      valid + "?activeTab=code",
      "(www[.]npmjs.com/redacted)",
    ]) {
      expect(() => lib.validateReleaseEntry(validEntry({ npmUrl }), ctx, options)).toThrow(/npmUrl mismatch/i);
    }
  });
  it("rejects any reconstructed or normalized githubReleaseUrl", () => {
    const valid = "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v9.9.9";
    for (const githubReleaseUrl of [
      valid + "/",
      valid.replace("https://", "http://"),
      valid.replace("github.com", "www.github.com"),
      valid.replace("/v9.9.9", "/9.9.9"),
      valid.replace("/releases/tag/", "/releases/tags/"),
      "(github.com/redacted)",
    ]) {
      expect(() => lib.validateReleaseEntry(validEntry({ githubReleaseUrl }), ctx, options)).toThrow(/githubReleaseUrl mismatch/i);
    }
  });
  it("rejects an entry type that conflicts with the deterministic classification", () => {
    const typed = { ...options, expectedType: "feature" };
    expect(lib.validateReleaseEntry(validEntry({ type: "feature" }), ctx, typed).type).toBe("feature");
    expect(() => lib.validateReleaseEntry(validEntry({ type: "improvement" }), ctx, typed)).toThrow(/type mismatch/i);
  });
  it("rejects an oversized description", () => {
    expect(() => lib.validateReleaseEntry(validEntry({ summary: "a".repeat(301) }), ctx, options)).toThrow(/summary exceeds/i);
    expect(() => lib.validateReleaseEntry(validEntry({ highlights: new Array(8).fill("fact") }), ctx, options)).toThrow(/highlights must contain/i);
  });
});

describe("insertion and failure handling", () => {
  it("inserts the validated entry and preserves existing releases", () => {
    const root = makeGitSandbox();
    try {
      const before = fs.readFileSync(path.join(root, "data/releases.ts"), "utf8");
      const result = runDeliver(root, makeEvent(), { items: [{ type: "submit_release_entry", entry: JSON.stringify(validEntry()) }] });
      expect(result.status).toBe(0);
      const after = fs.readFileSync(path.join(root, "data/releases.ts"), "utf8");
      expect(after).toContain('"version": "9.9.9"');
      expect(after.replace(/\s+/g, "")).toContain(before.replace(/\s+/g, "").slice(before.replace(/\s+/g, "").indexOf("0.")) );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("rejects duplicate insertion", () => {
    const root = makeGitSandbox();
    try {
      const before = fs.readFileSync(path.join(root, "data/releases.ts"), "utf8");
      const dupVersion = (before.match(/version:\s*"([^"]+)"/) || [])[1];
      const tag = `v${dupVersion}`;
      const event = makeEvent({}, { tag_name: tag });
      const dupEntry = validEntry({ version: dupVersion, githubReleaseUrl: `https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/${tag}`, npmUrl: `https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/${dupVersion}` });
      const result = runDeliver(root, event, { items: [{ type: "submit_release_entry", entry: JSON.stringify(dupEntry) }] });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/already exists/i);
      expect(fs.readFileSync(path.join(root, "data/releases.ts"), "utf8")).toBe(before);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("rejects arbitrary source modification before PR creation", () => {
    const root = makeGitSandbox();
    try {
      fs.appendFileSync(path.join(root, "README.md"), "tampered\n", "utf8");
      const result = runDeliver(root, makeEvent(), { items: [{ type: "submit_release_entry", entry: JSON.stringify(validEntry()) }] });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/only data\/releases\.ts|unexpected working tree/i);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("rejects invalid structured output without modifying the repository", () => {
    const root = makeGitSandbox();
    try {
      const before = fs.readFileSync(path.join(root, "data/releases.ts"), "utf8");
      const result = runDeliver(root, makeEvent(), { items: [{ type: "submit_release_entry", entry: "{\"version\":\"9.9.9\"}" }] });
      expect(result.status).not.toBe(0);
      expect(fs.readFileSync(path.join(root, "data/releases.ts"), "utf8")).toBe(before);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("reads the release source artifact from the actual safe-output path layout", () => {
    const root = makeGitSandbox();
    try {
      const entry = validEntry({
        summary: "Adds a new widget operation (#12).",
        highlights: ["Adds a new widget operation.", "Keeps existing widget behavior."],
      });
      const result = runDeliver(root, makeEvent(), { items: [{ type: "submit_release_entry", entry: JSON.stringify(entry) }] });
      expect(result.status).toBe(0);
      expect(fs.readFileSync(path.join(root, "data/releases.ts"), "utf8")).toContain('"version": "9.9.9"');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("fails closed when the agent normalizes or reconstructs a release URL", () => {
    for (const overrides of [
      { npmUrl: "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/9.9.9/" },
      { npmUrl: "(www[.]npmjs.com/redacted)" },
      { githubReleaseUrl: "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/9.9.9" },
    ]) {
      const root = makeGitSandbox();
      try {
        const before = fs.readFileSync(path.join(root, "data/releases.ts"), "utf8");
        const result = runDeliver(root, makeEvent(), {
          items: [{ type: "submit_release_entry", entry: JSON.stringify(validEntry(overrides)) }],
        });
        expect(result.status).not.toBe(0);
        expect(result.stderr).toMatch(/npmUrl mismatch|githubReleaseUrl mismatch/i);
        expect(fs.readFileSync(path.join(root, "data/releases.ts"), "utf8")).toBe(before);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  });
  it("delivers the entry when both release URLs are copied verbatim from the trusted source", () => {
    const root = makeGitSandbox();
    try {
      const result = runDeliver(root, makeEvent(), { items: [{ type: "submit_release_entry", entry: JSON.stringify(validEntry()) }] });
      expect(result.status).toBe(0);
      const after = fs.readFileSync(path.join(root, "data/releases.ts"), "utf8");
      expect(after).toContain('"githubReleaseUrl": "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v9.9.9"');
      expect(after).toContain('"npmUrl": "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/9.9.9"');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("rejects an entry whose type conflicts with the deterministic classification", () => {
    const root = makeGitSandbox();
    try {
      const before = fs.readFileSync(path.join(root, "data/releases.ts"), "utf8");
      const result = runDeliver(root, makeEvent(), {
        items: [{ type: "submit_release_entry", entry: JSON.stringify(validEntry({ type: "improvement" })) }],
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/type mismatch/i);
      expect(fs.readFileSync(path.join(root, "data/releases.ts"), "utf8")).toBe(before);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("fails closed when the release source artifact is missing from the safe-output path", () => {
    const root = makeGitSandbox();
    try {
      const before = fs.readFileSync(path.join(root, "data/releases.ts"), "utf8");
      const result = runDeliver(root, makeEvent(), { items: [{ type: "submit_release_entry", entry: JSON.stringify(validEntry()) }] }, { omitSource: true });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/release source artifact is missing/i);
      expect(fs.readFileSync(path.join(root, "data/releases.ts"), "utf8")).toBe(before);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("rejects a release source artifact that does not match the trusted event", () => {
    const root = makeGitSandbox();
    try {
      const before = fs.readFileSync(path.join(root, "data/releases.ts"), "utf8");
      const doc = makeSourceDoc(makeEvent());
      doc.trusted.version = "1.2.3";
      const result = runDeliver(root, makeEvent(), { items: [{ type: "submit_release_entry", entry: JSON.stringify(validEntry()) }] }, { sourceDoc: doc });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/release source artifact version does not match/i);
      expect(fs.readFileSync(path.join(root, "data/releases.ts"), "utf8")).toBe(before);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("workflow fail-safe invariants", () => {
  const md = fs.readFileSync(WORKFLOW_MD, "utf8");
  const lock = fs.readFileSync(WORKFLOW_LOCK, "utf8");
  const agentSection = lock.slice(lock.indexOf("\n  agent:\n"), lock.indexOf("\n  conclusion:\n"));
  const submitStart = lock.indexOf("\n  submit_release_entry:\n");
  const submitEnd = lock.indexOf("\n  threat_detection:") > submitStart ? lock.length : lock.length;
  const submitSection = lock.slice(submitStart, submitEnd);
  it("enforces agent turn, credit, tool-call, timeout, and tool limits", () => {
    expect(md).toContain("max-ai-credits: 35");
    expect(md).toContain("max-turns: 6");
    expect(md).toContain("max-tool-calls: 4");
    expect(md).toContain("timeout-minutes: 8");
    expect(lock).toContain('GH_AW_MAX_AI_CREDITS="35"');
    expect(lock).toContain('GH_AW_MAX_TURNS: "6"');
    expect(lock).toContain('GH_AW_MAX_TOOL_CALLS: "4"');
    expect(lock).toContain('GH_AW_PI_TOOL_POLICY: \'{"bash":false,"edit":false}\'');
    expect(lock).toContain('"defaultTools":[]');
  });
  it("runs deterministic preparation before the agent and keeps runtime checks out of the agent", () => {
    expect(agentSection.indexOf("prepare-pinterest-release-source.mjs")).toBeGreaterThan(-1);
    expect(agentSection.indexOf("prepare-pinterest-release-source.mjs")).toBeLessThan(agentSection.indexOf("Execute Pi CLI"));
    expect(agentSection).not.toMatch(/pnpm (test|run|install)/);
    expect(agentSection).not.toContain("corepack");
    expect(agentSection).not.toContain("open-pinterest-release-pr");
    expect(agentSection).not.toContain("validate-release-patch");
  });
  it("declares the release source artifact and passes its safe-output path explicitly", () => {
    expect(md).toContain("artifacts:\n        - /tmp/gh-aw/agent/pinterest-release-source.json");
    expect(md).toContain("PINTEREST_RELEASE_SOURCE_PATH: ${{ runner.temp }}/gh-aw/safe-jobs/agent/pinterest-release-source.json");
    expect(lock).toContain("PINTEREST_RELEASE_SOURCE_PATH: ${{ runner.temp }}/gh-aw/safe-jobs/agent/pinterest-release-source.json");
    expect(lock).toContain('deliver-pinterest-release.mjs "$GITHUB_EVENT_PATH" "$GH_AW_AGENT_OUTPUT" "$PINTEREST_RELEASE_SOURCE_PATH"');
    expect(lock).toContain("pattern: \"{agent,agent-output-fallback}\"");
  });
  it("gates delivery on agent success, detection success, and output type", () => {
    expect(submitSection).toMatch(/needs:\s*\n\s*- agent\s*\n\s*- detection/);
    expect(submitSection).toContain("needs.agent.result == 'success'");
    expect(submitSection).toContain("needs.detection.result == 'success'");
    expect(submitSection).toContain("contains(needs.agent.outputs.output_types, 'submit_release_entry')");
  });
  it("provisions exact pnpm and runs checks before PR creation", () => {
    expect(md).toContain("pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1");
    expect(md).toContain("pnpm install --frozen-lockfile");
    expect(md).not.toContain("--no-frozen-lockfile");
    expect(md).not.toContain("corepack");
    const idx = (token: string) => submitSection.indexOf(token);
    expect(idx("pnpm/action-setup")).toBeGreaterThan(-1);
    expect(idx("pnpm install --frozen-lockfile")).toBeGreaterThan(idx("pnpm/action-setup"));
    expect(idx("deliver-pinterest-release.mjs")).toBeGreaterThan(idx("pnpm install --frozen-lockfile"));
    expect(idx("pnpm test")).toBeGreaterThan(idx("deliver-pinterest-release.mjs"));
    expect(idx("pnpm run type-check")).toBeGreaterThan(idx("pnpm test"));
    expect(idx("pnpm run build")).toBeGreaterThan(idx("pnpm run type-check"));
    expect(idx("open-pinterest-release-pr.mjs")).toBeGreaterThan(idx("pnpm run build"));
    for (const stepName of ["Set up the repository pnpm version", "Install dependencies with frozen lockfile", "Validate AI output, insert release, and verify patch scope", "Run tests", "Run type-check", "Run build", "Commit, push, and open one reviewed pull request"]) {
      const start = submitSection.indexOf(stepName);
      expect(start).toBeGreaterThan(-1);
      const next = submitSection.indexOf("\n      - name:", start + 1);
      const block = submitSection.slice(start, next > 0 ? next : undefined);
      expect(block).not.toContain("continue-on-error");
      expect(block).not.toContain("if: always()");
    }
  });
  it("request-reviewer handling fails closed instead of silently ignoring failures", () => {
    const script = fs.readFileSync(path.join(REPO_ROOT, "scripts/open-pinterest-release-pr.mjs"), "utf8");
    expect(script).not.toContain("allowFailure");
    expect(script).toContain("failed to request review from");
    expect(script).toContain("was not assigned to PR");
    expect(script).toContain("cannot request review from");
    expect(script).toContain('info.baseRefName !== "master"');
    expect(script).toContain("requested_reviewers");
    expect(script).toContain("isReviewerRequested");
    expect(script).not.toContain("prInfo.reviews");
  });
  it("treats only the current pending reviewRequests as an active reviewer assignment", () => {
    expect(lib.isReviewerRequested({ reviewRequests: [{ login: "sinehypernova-0718" }] }, "sinehypernova-0718")).toBe(true);
    expect(lib.isReviewerRequested({ reviewRequests: [{ login: "SINEHYPERNOVA-0718" }] }, "sinehypernova-0718")).toBe(true);
    expect(lib.isReviewerRequested({ reviewRequests: [] }, "sinehypernova-0718")).toBe(false);
    // A historical review on an updated PR must not skip a fresh review request.
    expect(
      lib.isReviewerRequested(
        {
          reviewRequests: [],
          reviews: [{ author: { login: "sinehypernova-0718" }, state: "COMMENTED" }],
        },
        "sinehypernova-0718",
      ),
    ).toBe(false);
    expect(lib.isReviewerRequested({ reviewRequests: [{ login: "someone-else" }] }, "sinehypernova-0718")).toBe(false);
    expect(lib.isReviewerRequested(null, "sinehypernova-0718")).toBe(false);
  });
  it("uses the deterministic classification instead of agent-chosen release types", () => {
    expect(md).toContain("exact value of `classification.type`");
    expect(md).toContain("do not classify");
    expect(md).not.toContain("`type`: one of");
    expect(lock).toContain("prepare-pinterest-release-source.mjs");
  });
  it("allows the trusted npm URL domain in sanitized safe outputs without granting network access", () => {
    expect(md).toMatch(/safe-outputs:[\s\S]*?allowed-domains:\s*\n\s*- www\.npmjs\.com/);
    const allowedDomainLines = lock.split(/\r?\n/).filter((line) => line.includes("GH_AW_ALLOWED_DOMAINS:"));
    expect(allowedDomainLines.length).toBeGreaterThan(0);
    for (const line of allowedDomainLines) expect(line).toContain("www.npmjs.com");
    // The sanitization allow-list entry must not add firewall egress.
    expect(lock).not.toMatch(/GH_AW_INFO_ALLOWED_DOMAINS:.*npmjs/);
    const awfLine = lock.split(/\r?\n/).find((line) => line.includes("allowDomains") && line.includes("archive.ubuntu.com")) || "";
    expect(awfLine).not.toContain("npmjs");
  });
  it("instructs the agent to copy release URLs verbatim from the trusted source", () => {
    expect(md).toContain("copy `trusted.releaseUrl` verbatim from the trusted release source");
    expect(md).toContain("copy `trusted.npmUrl` verbatim from the trusted release source");
    expect(md).toContain("copied byte for byte");
    expect(md).toContain("no reconstruction, normalization, or rewriting");
  });
  it("preserves independent threat detection and uses no built-in PR handler", () => {
    expect(md).toContain("threat-detection:");
    expect(md).not.toContain("create-pull-request:");
    expect(lock).toContain("threat_detection_result");
    expect(lock).toMatch(/GH_AW_MAX_AI_CREDITS="\$\{GH_AW_MAX_AI_CREDITS:-400\}"/);
    expect(lock).toContain("runs-on: ubuntu-latest");
  });
});
