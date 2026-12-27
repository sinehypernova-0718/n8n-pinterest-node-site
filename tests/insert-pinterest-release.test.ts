import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const SCRIPT = path.resolve(__dirname, "../scripts/insert-pinterest-release.mjs");
const BASELINE = path.resolve(__dirname, "../data/releases.ts");

const BASELINE_VERSIONS = ["0.2.0", "0.1.2", "0.1.1", "0.1.0"];

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pinterest-release-test-"));
  const dataDir = path.join(root, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.copyFileSync(BASELINE, path.join(dataDir, "releases.ts"));
  return root;
}

function run(sandbox: string, entry: Record<string, unknown>) {
  const entryPath = path.join(sandbox, "entry.json");
  fs.writeFileSync(entryPath, JSON.stringify(entry), "utf8");
  try {
    const stdout = execFileSync("node", [SCRIPT, entryPath], {
      cwd: sandbox,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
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
  return (text.match(/(?:version\s*:\s*["']|"version"\s*:\s*["'])/g) || []).length;
}

const validBase = {
  title: "Test Release",
  summary: "A test release entry.",
  type: "feature",
  highlights: ["First highlight", "Second highlight"],
  tags: ["test"],
};

describe("insert-pinterest-release", () => {
  describe("status validation", () => {
    it("accepts a stable published release", () => {
      const sandbox = makeSandbox();
      const entry = {
        ...validBase,
        version: "1.0.0",
        date: "2026-12-01",
        status: "published",
        githubReleaseUrl:
          "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v1.0.0",
        npmUrl:
          "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/1.0.0",
      };
      const result = run(sandbox, entry);
      expect(result.ok).toBe(true);
      expect(result.stderr).toBe("");
      const text = releaseText(sandbox);
      // the inserted record uses JSON.stringify quoting ("version": ...)
      expect(text).toContain('"version": "1.0.0"');
      expect(text).toContain('"status": "published"');
      // existing entries are preserved (hand-written, unquoted keys)
      for (const v of BASELINE_VERSIONS) {
        expect(text).toContain(`version: "${v}"`);
      }
      expect(countVersions(text)).toBe(BASELINE_VERSIONS.length + 1);
    });

    it("accepts a prerelease such as 1.2.3-rc.1", () => {
      const sandbox = makeSandbox();
      const entry = {
        ...validBase,
        version: "1.2.3-rc.1",
        date: "2026-12-02",
        status: "prerelease",
        githubReleaseUrl:
          "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v1.2.3-rc.1",
        npmUrl:
          "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/1.2.3-rc.1",
      };
      const result = run(sandbox, entry);
      expect(result.ok).toBe(true);
      expect(result.stderr).toBe("");
      const text = releaseText(sandbox);
      expect(text).toContain('"version": "1.2.3-rc.1"');
      expect(text).toContain('"status": "prerelease"');
      for (const v of BASELINE_VERSIONS) {
        expect(text).toContain(`version: "${v}"`);
      }
      expect(countVersions(text)).toBe(BASELINE_VERSIONS.length + 1);
    });

    it("rejects unsupported release statuses", () => {
      const sandbox = makeSandbox();
      for (const status of ["yanked", "invalid", "draft", ""]) {
        const entry = {
          ...validBase,
          version: "9.9.9",
          date: "2026-12-03",
          status,
          githubReleaseUrl:
            "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v9.9.9",
          npmUrl:
            "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/9.9.9",
        };
        const result = run(sandbox, entry);
        expect(result.ok).toBe(false);
        expect(result.stderr).toContain("unsupported release status");
      }
    });

    it("rejects a prerelease version with status published", () => {
      const sandbox = makeSandbox();
      const entry = {
        ...validBase,
        version: "1.2.3-rc.1",
        date: "2026-12-02",
        status: "published",
        githubReleaseUrl:
          "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v1.2.3-rc.1",
        npmUrl:
          "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/1.2.3-rc.1",
      };
      const result = run(sandbox, entry);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("must use status: prerelease");
    });

    it("accepts a metadata-marked prerelease with a stable tag", () => {
      const sandbox = makeSandbox();
      const entry = {
        ...validBase,
        version: "1.2.3",
        date: "2026-12-02",
        status: "prerelease",
        githubReleaseUrl:
          "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v1.2.3",
        npmUrl:
          "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/1.2.3",
      };
      const result = run(sandbox, entry);
      expect(result.ok).toBe(true);
      expect(result.stderr).toBe("");
      const text = releaseText(sandbox);
      expect(text).toContain('"version": "1.2.3"');
      expect(text).toContain('"status": "prerelease"');
    });

    it("rejects a replay of an already inserted version", () => {
      const sandbox = makeSandbox();
      const entry = {
        ...validBase,
        version: "1.0.0",
        date: "2026-12-01",
        status: "published",
        githubReleaseUrl:
          "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v1.0.0",
        npmUrl:
          "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/1.0.0",
      };
      const first = run(sandbox, entry);
      expect(first.ok).toBe(true);
      // The stored entry is JSON-formatted ("version": "1.0.0"); a replay must
      // detect that duplicate even though the key is quoted.
      const second = run(sandbox, entry);
      expect(second.ok).toBe(false);
      expect(second.stderr).toContain("already exists");
    });

    it("inserts without corrupting the existing release array", () => {
      const sandbox = makeSandbox();
      const entry = {
        ...validBase,
        version: "1.0.0",
        date: "2026-12-01",
        status: "published",
        githubReleaseUrl:
          "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v1.0.0",
        npmUrl:
          "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/1.0.0",
      };
      const result = run(sandbox, entry);
      expect(result.ok).toBe(true);
      const text = releaseText(sandbox);
      // every baseline entry survives unchanged
      for (const v of BASELINE_VERSIONS) {
        expect(text).toContain(`version: "${v}"`);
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
