import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { addDays, futureReleaseDate } from "./release-fixtures";

const SCRIPT = path.resolve(__dirname, "../scripts/insert-pinterest-release.mjs");
const BASELINE = path.resolve(__dirname, "../data/releases.ts");
const STABLE_DATE = futureReleaseDate();
const PRERELEASE_DATE = addDays(STABLE_DATE, -1);

function extractVersions(text: string) {
  return [
    ...text.matchAll(/(?:version\s*:\s*["']|"version"\s*:\s*["'])([^"']+)["']/g),
  ].map((m) => m[1]);
}

const BASELINE_VERSIONS = extractVersions(fs.readFileSync(BASELINE, "utf8"));

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pinterest-release-test-"));
  const dataDir = path.join(root, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.copyFileSync(BASELINE, path.join(dataDir, "releases.ts"));
  return root;
}

// Writes the entry JSON and the trusted GitHub dispatch event JSON, then runs
// the script with both files. Passing `null` for the event omits the event
// argument entirely (and clears GITHUB_EVENT_PATH) so the no-event path can
// be tested.
function run(
  sandbox: string,
  entry: Record<string, unknown>,
  event: Record<string, unknown> | null,
) {
  const entryPath = path.join(sandbox, "entry.json");
  fs.writeFileSync(entryPath, JSON.stringify(entry), "utf8");
  const args = [SCRIPT, entryPath];
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (event === null) {
    delete env.GITHUB_EVENT_PATH;
  } else {
    const eventPath = path.join(sandbox, "event.json");
    fs.writeFileSync(eventPath, JSON.stringify(event), "utf8");
    args.push(eventPath);
  }
  try {
    const stdout = execFileSync("node", args, {
      cwd: sandbox,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      env,
    });
    return { ok: true, stdout: String(stdout), stderr: "" };
  } catch (err: any) {
    return {
      ok: false,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

function releaseText(sandbox: string) {
  return fs.readFileSync(path.join(sandbox, "data", "releases.ts"), "utf8");
}

function countVersions(text: string) {
  // matches both hand-written `version: "..."` and JSON `"version": "..."`
  return extractVersions(text).length;
}

// The trusted repository_dispatch event, mirroring the payload the node
// repository's dispatch workflow sends.
function makeEvent(payloadOverrides: Record<string, unknown> = {}) {
  return {
    action: "pinterest_release_published",
    client_payload: {
      source_repository: "sinehypernova-0718/n8n-nodes-pinterest",
      tag_name: "v99.0.0",
      release_url:
        "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v99.0.0",
      published_at: `${STABLE_DATE}T10:00:00Z`,
      release_body: "",
      changelog_section: "",
      prerelease: false,
      ...payloadOverrides,
    },
  };
}

function suffixedEvent(payloadOverrides: Record<string, unknown> = {}) {
  return makeEvent({
    tag_name: "v1.2.3-rc.1",
    release_url:
      "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v1.2.3-rc.1",
    published_at: `${PRERELEASE_DATE}T10:00:00Z`,
    prerelease: true,
    ...payloadOverrides,
  });
}

const validBase = {
  title: "Test Release",
  summary: "A test release entry.",
  type: "feature",
  highlights: ["First highlight", "Second highlight"],
  tags: ["test"],
};

function stableEntry(overrides: Record<string, unknown> = {}) {
  return {
    ...validBase,
    version: "99.0.0",
    date: STABLE_DATE,
    status: "published",
    githubReleaseUrl:
      "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v99.0.0",
    npmUrl:
      "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/99.0.0",
    ...overrides,
  };
}

function suffixedEntry(overrides: Record<string, unknown> = {}) {
  return {
    ...validBase,
    version: "1.2.3-rc.1",
    date: PRERELEASE_DATE,
    status: "prerelease",
    githubReleaseUrl:
      "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v1.2.3-rc.1",
    npmUrl:
      "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/1.2.3-rc.1",
    ...overrides,
  };
}

describe("insert-pinterest-release", () => {
  describe("status validation against the trusted dispatch payload", () => {
    it("accepts a stable version with prerelease=false and status published", () => {
      const sandbox = makeSandbox();
      const result = run(sandbox, stableEntry(), makeEvent());
      expect(result.ok).toBe(true);
      expect(result.stderr).toBe("");
      const text = releaseText(sandbox);
      expect(text).toContain('"version": "99.0.0"');
      expect(text).toContain('"status": "published"');
      expect(countVersions(text)).toBe(BASELINE_VERSIONS.length + 1);
    });

    it("rejects a stable version with prerelease=false and status prerelease", () => {
      const sandbox = makeSandbox();
      const result = run(sandbox, stableEntry({ status: "prerelease" }), makeEvent());
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain(
        "conflicts with the dispatch payload prerelease metadata",
      );
    });

    it("accepts a stable version with prerelease=true and status prerelease", () => {
      const sandbox = makeSandbox();
      const result = run(
        sandbox,
        stableEntry({ status: "prerelease" }),
        makeEvent({ prerelease: true }),
      );
      expect(result.ok).toBe(true);
      expect(result.stderr).toBe("");
      const text = releaseText(sandbox);
      expect(text).toContain('"version": "99.0.0"');
      expect(text).toContain('"status": "prerelease"');
    });

    it("rejects a stable version with prerelease=true and status published", () => {
      const sandbox = makeSandbox();
      const result = run(sandbox, stableEntry(), makeEvent({ prerelease: true }));
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain(
        "conflicts with the dispatch payload prerelease metadata",
      );
    });

    it("follows the payload (not the suffix) for a suffixed version marked published", () => {
      const sandbox = makeSandbox();
      const result = run(
        sandbox,
        suffixedEntry({ status: "published" }),
        suffixedEvent({ prerelease: false }),
      );
      expect(result.ok).toBe(true);
      expect(result.stderr).toBe("");
      const text = releaseText(sandbox);
      expect(text).toContain('"version": "1.2.3-rc.1"');
      expect(text).toContain('"status": "published"');
    });

    it("accepts a prerelease-suffix version with prerelease=true and status prerelease", () => {
      const sandbox = makeSandbox();
      const result = run(sandbox, suffixedEntry(), suffixedEvent());
      expect(result.ok).toBe(true);
      expect(result.stderr).toBe("");
      const text = releaseText(sandbox);
      expect(text).toContain('"version": "1.2.3-rc.1"');
      expect(text).toContain('"status": "prerelease"');
    });

    it("rejects a prerelease-suffix version with prerelease=true and status published", () => {
      const sandbox = makeSandbox();
      const result = run(sandbox, suffixedEntry({ status: "published" }), suffixedEvent());
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain(
        "conflicts with the dispatch payload prerelease metadata",
      );
    });

    it("rejects an AI-supplied prerelease field in the entry", () => {
      const sandbox = makeSandbox();
      const result = run(sandbox, stableEntry({ prerelease: true }), makeEvent());
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("unexpected field: prerelease");
    });

    it("rejects a missing payload prerelease boolean", () => {
      const sandbox = makeSandbox();
      const event = makeEvent();
      delete (event.client_payload as { prerelease?: unknown }).prerelease;
      const result = run(sandbox, stableEntry(), event);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain(
        "dispatch payload prerelease must be a boolean",
      );
    });

    it("rejects malformed or non-boolean payload prerelease metadata", () => {
      const sandbox = makeSandbox();
      for (const prerelease of ["true", "yes", 1, null, "published", []]) {
        const result = run(
          sandbox,
          stableEntry(),
          makeEvent({ prerelease: prerelease as any }),
        );
        expect(result.ok).toBe(false);
        expect(result.stderr).toContain(
          "dispatch payload prerelease must be a boolean",
        );
      }
    });

    it("rejects a missing event (no argument and no GITHUB_EVENT_PATH)", () => {
      const sandbox = makeSandbox();
      const result = run(sandbox, stableEntry(), null);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain(
        "trusted GitHub dispatch event JSON is required",
      );
    });

    it("rejects an event whose tag does not match the entry version", () => {
      const sandbox = makeSandbox();
      const result = run(
        sandbox,
        stableEntry(),
        makeEvent({ tag_name: "v9.9.9" }),
      );
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("does not match the entry version");
    });

    it("rejects an event with an unexpected dispatch action", () => {
      const sandbox = makeSandbox();
      const event = makeEvent();
      event.action = "some_other_event";
      const result = run(sandbox, stableEntry(), event);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("unexpected dispatch action");
    });

    it("rejects an event from an unexpected source repository", () => {
      const sandbox = makeSandbox();
      const result = run(
        sandbox,
        stableEntry(),
        makeEvent({ source_repository: "someone/else/repo" }),
      );
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("unexpected dispatch source repository");
    });

    it("rejects a date that does not match the payload published_at", () => {
      const sandbox = makeSandbox();
      const result = run(
        sandbox,
        stableEntry({ date: addDays(STABLE_DATE, -1) }),
        makeEvent(),
      );
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain(
        "does not match the dispatch payload published_at",
      );
    });

    it("rejects a payload release_url that is not the canonical tag URL", () => {
      const sandbox = makeSandbox();
      const result = run(
        sandbox,
        stableEntry(),
        makeEvent({ release_url: "https://example.com/not-canonical" }),
      );
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain(
        "dispatch payload release_url does not match the expected node release URL",
      );
    });

    it("rejects an entry githubReleaseUrl that differs from the payload release_url", () => {
      const sandbox = makeSandbox();
      const result = run(
        sandbox,
        stableEntry({
          githubReleaseUrl:
            "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v0.0.1",
        }),
        makeEvent(),
      );
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain(
        "does not match the dispatch payload release_url",
      );
    });

    it("rejects unsupported release statuses", () => {
      const sandbox = makeSandbox();
      for (const status of ["yanked", "invalid", "draft", ""]) {
        const result = run(sandbox, stableEntry({ status }), makeEvent());
        expect(result.ok).toBe(false);
        expect(result.stderr).toContain("unsupported release status");
      }
    });

    it("rejects a replay of an already inserted version", () => {
      const sandbox = makeSandbox();
      const first = run(sandbox, stableEntry(), makeEvent());
      expect(first.ok).toBe(true);
      // The stored entry is JSON-formatted ("version": "99.0.0"); a replay must
      // detect that duplicate even though the key is quoted.
      const second = run(sandbox, stableEntry(), makeEvent());
      expect(second.ok).toBe(false);
      expect(second.stderr).toContain("already exists");
    });

    it("inserts without corrupting the existing release array", () => {
      const sandbox = makeSandbox();
      const result = run(sandbox, stableEntry(), makeEvent());
      expect(result.ok).toBe(true);
      const text = releaseText(sandbox);
      // every baseline entry survives unchanged, regardless of hand-written or JSON formatting
      const afterVersions = extractVersions(text);
      for (const v of BASELINE_VERSIONS) {
        expect(afterVersions).toContain(v);
      }
      // the new entry is added once at the top (newest first)
      expect(countVersions(text)).toBe(BASELINE_VERSIONS.length + 1);
      // dates remain sorted newest first
      const dates = text.match(/date\s*:\s*["'](\d{4}-\d{2}-\d{2})["']/g) || [];
      const values = dates.map((d) => d.match(/\d{4}-\d{2}-\d{2}/)![0]);
      for (let i = 1; i < values.length; i++) {
        expect(values[i] <= values[i - 1]).toBe(true);
      }
    });
  });
});

describe("changed-file validation (PR restricted to data/releases.ts)", () => {
  // Mirrors the deterministic shell step in .github/workflows/pinterest-release-entry.lock.yml
  // that fails closed when a generated PR would touch any file other than data/releases.ts.
  // Both --- a/ / +++ b/ headers (text patches) and diff --git headers (binary patches too)
  // are inspected, since binary patches can lack --- / +++ lines.
  function unexpectedFiles(patch: string): string[] {
    const paths = new Set<string>();
    for (const line of patch.split("\n")) {
      const mDiff = line.match(/^diff --git a\/(.*) b\//);
      if (mDiff) {
        paths.add(mDiff[1]);
        continue;
      }
      const mHeader = line.match(/^(--- a\/|\+\+\+ b\/)(.*)$/);
      if (mHeader) {
        paths.add(mHeader[2]);
      }
    }
    return [...paths].filter(
      (p) => p !== "data/releases.ts" && p !== "/dev/null",
    );
  }

  it("passes when only data/releases.ts is modified", () => {
    const patch = `diff --git a/data/releases.ts b/data/releases.ts\n--- a/data/releases.ts\n+++ b/data/releases.ts\n@@ -1 +1 @@\n-old\n+new`;
    expect(unexpectedFiles(patch)).toEqual([]);
  });

  it("passes when data/releases.ts is newly added", () => {
    const patch = `diff --git a/data/releases.ts b/data/releases.ts\nnew file mode 100644\n--- /dev/null\n+++ b/data/releases.ts\n@@ -0,0 +1 @@\n+entry`;
    expect(unexpectedFiles(patch)).toEqual([]);
  });

  it("is rejected when any other file is also modified", () => {
    const patch = `diff --git a/data/releases.ts b/data/releases.ts\n--- a/data/releases.ts\n+++ b/data/releases.ts\n@@ -1 +1 @@\n-old\n+new\ndiff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-old\n+new`;
    expect(unexpectedFiles(patch)).toEqual(["package.json"]);
  });

  it("is rejected when only unrelated files are modified", () => {
    const patch = `diff --git a/other.ts b/other.ts\n--- a/other.ts\n+++ b/other.ts\n@@ -1 +1 @@\n-old\n+new`;
    expect(unexpectedFiles(patch)).toEqual(["other.ts"]);
  });

  it("is rejected when a binary patch evades --- / +++ headers", () => {
    const patch = `diff --git a/data/releases.ts b/data/releases.ts\n--- a/data/releases.ts\n+++ b/data/releases.ts\n@@ -1 +1 @@\n-old\n+new\ndiff --git a/secret.bin b/secret.bin\nindex 1111111..2222222 100644\nBinary files a/secret.bin and b/secret.bin differ`;
    expect(unexpectedFiles(patch)).toEqual(["secret.bin"]);
  });

  it("is rejected when only a binary patch touches an unrelated file", () => {
    const patch = `diff --git a/config.yml b/config.yml\nindex 1111111..2222222 100644\nBinary files a/config.yml and b/config.yml differ`;
    expect(unexpectedFiles(patch)).toEqual(["config.yml"]);
  });
});
