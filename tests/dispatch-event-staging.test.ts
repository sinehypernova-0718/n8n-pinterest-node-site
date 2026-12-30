import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { futureReleaseDate } from "./release-fixtures";

const REPO_ROOT = path.resolve(__dirname, "..");
const INSERT_SCRIPT = path.join(REPO_ROOT, "scripts/insert-pinterest-release.mjs");
const BASELINE_RELEASES = path.join(REPO_ROOT, "data/releases.ts");
const WORKFLOW_MD = path.join(REPO_ROOT, ".github/workflows/pinterest-release-entry.md");
const WORKFLOW_LOCK = path.join(REPO_ROOT, ".github/workflows/pinterest-release-entry.lock.yml");
const FUTURE_DATE = futureReleaseDate();

describe("dispatch event staging without inherited GITHUB_EVENT_PATH", () => {
  it("accepts a staged dispatch-event.json argument when GITHUB_EVENT_PATH is empty", () => {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-staging-test-"));
    try {
      const dataDir = path.join(sandbox, "data");
      fs.mkdirSync(dataDir, { recursive: true });
      fs.copyFileSync(BASELINE_RELEASES, path.join(dataDir, "releases.ts"));

      const stagedEventPath = path.join(sandbox, "dispatch-event.json");
      const entryPath = path.join(sandbox, "pinterest-release-entry.json");

      const event = {
        action: "pinterest_release_published",
        client_payload: {
          source_repository: "sinehypernova-0718/n8n-nodes-pinterest",
          tag_name: "v9.9.9",
          release_url:
            "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v9.9.9",
          published_at: `${FUTURE_DATE}T10:00:00Z`,
          release_body: "Release notes body",
          changelog_section: `## [9.9.9] - ${FUTURE_DATE}\n- Added feature`,
          prerelease: false,
        },
      };

      const entry = {
        version: "9.9.9",
        date: FUTURE_DATE,
        title: "Staged Dispatch Test",
        summary: "Verifies insertion using staged dispatch-event.json.",
        type: "feature",
        highlights: ["Uses staged dispatch-event.json when GITHUB_EVENT_PATH is empty"],
        githubReleaseUrl:
          "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v9.9.9",
        npmUrl:
          "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/9.9.9",
        tags: ["release"],
        status: "published",
      };

      fs.writeFileSync(stagedEventPath, JSON.stringify(event), "utf8");
      fs.writeFileSync(entryPath, JSON.stringify(entry), "utf8");

      const stdout = execFileSync(
        "node",
        [INSERT_SCRIPT, entryPath, stagedEventPath],
        {
          cwd: sandbox,
          encoding: "utf8",
          env: { ...process.env, GITHUB_EVENT_PATH: "" },
        },
      );

      expect(stdout).toContain("Inserted release v9.9.9 (published)");
      const updated = fs.readFileSync(path.join(dataDir, "releases.ts"), "utf8");
      expect(updated).toContain('"version": "9.9.9"');
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it("uses bounded AI limits and deterministic source preparation in workflow source and lock", () => {
    const md = fs.readFileSync(WORKFLOW_MD, "utf8");
    const lock = fs.readFileSync(WORKFLOW_LOCK, "utf8");

    expect(md).toContain("max-ai-credits: 35");
    expect(md).toContain("max-turns: 6");
    expect(md).toContain("prepare-pinterest-release-source.mjs");

    expect(lock).toContain('GH_AW_MAX_AI_CREDITS="35"');
    expect(lock).toContain('GH_AW_MAX_TURNS: "6"');
    expect(lock).toContain("prepare-pinterest-release-source.mjs");
    expect(lock).not.toContain("/tmp/gh-aw/agent/dispatch-event.json");
  });
});
