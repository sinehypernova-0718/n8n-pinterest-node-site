import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { addDays, futureReleaseDate } from "./release-fixtures";

const SCRIPT = path.resolve(
  __dirname,
  "../scripts/validate-release-patch.mjs",
);
const RELEASES_FILE = path.resolve(__dirname, "../data/releases.ts");
const STABLE_DATE = futureReleaseDate();
const PRERELEASE_DATE = addDays(STABLE_DATE, -1);

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pinterest-patch-test-"));
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  fs.copyFileSync(RELEASES_FILE, path.join(root, "data/releases.ts"));
  return root;
}

const BASELINE_LINES = fs.readFileSync(RELEASES_FILE, "utf8").split(/\r?\n/);
const CTX = {
  importLine: " " + BASELINE_LINES[1],
  blank: " ",
  exportLine: " " + BASELINE_LINES[3],
  open: " " + BASELINE_LINES[4],
  version: " " + BASELINE_LINES[5],
  date: " " + BASELINE_LINES[6],
  title: " " + BASELINE_LINES[7],
};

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

function run(sandbox: string, event: object, patch: string) {
  const eventPath = path.join(sandbox, "event.json");
  fs.writeFileSync(eventPath, JSON.stringify(event), "utf8");
  const patchPath = path.join(sandbox, "changes.patch");
  fs.writeFileSync(patchPath, patch, "utf8");
  try {
    const stdout = execFileSync(
      "node",
      [SCRIPT, eventPath, patchPath],
      { cwd: sandbox, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
    );
    return { ok: true, stdout: String(stdout), stderr: "" };
  } catch (err: any) {
    return { ok: false, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

function runMissingPatch(sandbox: string, event: object) {
  const eventPath = path.join(sandbox, "event.json");
  fs.writeFileSync(eventPath, JSON.stringify(event), "utf8");
  try {
    const stdout = execFileSync(
      "node",
      [SCRIPT, eventPath, path.join(sandbox, "missing.patch")],
      { cwd: sandbox, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
    );
    return { ok: true, stdout: String(stdout), stderr: "" };
  } catch (err: any) {
    return { ok: false, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

// Builds a pure-insertion unified diff against the real data/releases.ts,
// matching the exact output format of scripts/insert-pinterest-release.mjs.
function insertionPatch(entry: Record<string, unknown>) {
  const formattedLines = (
    JSON.stringify(entry, null, 2)
      .split("\n")
      .map((line) => "  " + line)
      .join("\n") + ","
  ).split("\n");

  const newCount = 6 + formattedLines.length;
  const lines = [
    "diff --git a/data/releases.ts b/data/releases.ts",
    "--- a/data/releases.ts",
    "+++ b/data/releases.ts",
    `@@ -2,6 +2,${newCount} @@`,
    CTX.importLine,
    CTX.blank,
    CTX.exportLine,
    ...formattedLines.map((l) => "+" + l),
    CTX.open,
    CTX.version,
    CTX.date,
  ];
  return lines.join("\n") + "\n";
}

function stableEntry(overrides: Record<string, unknown> = {}) {
  return {
    version: "99.0.0",
    date: STABLE_DATE,
    title: "Stable Release",
    summary: "Adds stable release support for Pinterest nodes.",
    type: "feature",
    highlights: [
      "Adds stable release functionality.",
      "Improves reliability.",
    ],
    githubReleaseUrl:
      "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v99.0.0",
    npmUrl:
      "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/99.0.0",
    tags: ["release", "stability"],
    status: "published",
    ...overrides,
  };
}

function stableEntryPatch(overrides: Record<string, unknown> = {}) {
  return insertionPatch(stableEntry(overrides));
}

function suffixedEntry(overrides: Record<string, unknown> = {}) {
  return {
    version: "1.2.3-rc.1",
    date: PRERELEASE_DATE,
    title: "Release Candidate",
    summary: "Adds release candidate features for testing.",
    type: "feature",
    highlights: [
      "Adds release candidate updates.",
    ],
    githubReleaseUrl:
      "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v1.2.3-rc.1",
    npmUrl:
      "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/1.2.3-rc.1",
    tags: ["prerelease"],
    status: "prerelease",
    ...overrides,
  };
}

function suffixedEntryPatch(overrides: Record<string, unknown> = {}) {
  return insertionPatch(suffixedEntry(overrides));
}

describe("validate-release-patch (trusted, non-agent-controlled check)", () => {
  it("accepts a stable patch matching the event", () => {
    const sandbox = makeSandbox();
    const result = run(sandbox, makeEvent(), stableEntryPatch());
    expect(result.ok).toBe(true);
    expect(result.stderr).toBe("");
  });

  it("accepts a prerelease patch matching the event", () => {
    const sandbox = makeSandbox();
    const result = run(sandbox, suffixedEvent(), suffixedEntryPatch());
    expect(result.ok).toBe(true);
    expect(result.stderr).toBe("");
  });

  it("accepts a metadata-marked prerelease with a stable tag", () => {
    const sandbox = makeSandbox();
    const result = run(
      sandbox,
      makeEvent({ prerelease: true }),
      stableEntryPatch({ status: "prerelease" }),
    );
    expect(result.ok).toBe(true);
  });

  it("follows authoritative metadata over the version suffix", () => {
    // A prerelease-suffix tag whose payload says prerelease=false must be
    // inserted as published.
    const sandbox = makeSandbox();
    const result = run(
      sandbox,
      suffixedEvent({ prerelease: false }),
      suffixedEntryPatch({ status: "published" }),
    );
    expect(result.ok).toBe(true);
  });

  it("accepts a valid patch with a trailing no-newline diff marker", () => {
    const sandbox = makeSandbox();
    const patch = stableEntryPatch() + "\\ No newline at end of file\n";
    const result = run(sandbox, makeEvent(), patch);
    expect(result.ok).toBe(true);
  });

  it("rejects a patch status that conflicts with the payload prerelease boolean (true event, published patch)", () => {
    const sandbox = makeSandbox();
    const result = run(sandbox, makeEvent({ prerelease: true }), stableEntryPatch());
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("requires prerelease");
  });

  it("rejects a patch status that conflicts with the payload prerelease boolean (false event, prerelease patch)", () => {
    const sandbox = makeSandbox();
    const result = run(
      sandbox,
      makeEvent(),
      stableEntryPatch({ status: "prerelease" }),
    );
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("requires published");
  });

  it("rejects a patch whose added version differs from the event tag", () => {
    const sandbox = makeSandbox();
    const result = run(
      sandbox,
      makeEvent(),
      stableEntryPatch({ version: "0.9.9" }),
    );
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("but the dispatch event is for 99.0.0");
  });

  it("rejects a patch date that differs from the payload published_at", () => {
    const sandbox = makeSandbox();
    const result = run(
      sandbox,
      makeEvent(),
      stableEntryPatch({ date: addDays(STABLE_DATE, -1) }),
    );
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain(`published_at is ${STABLE_DATE}T10:00:00Z`);
  });

  it("rejects a patch githubReleaseUrl that differs from the payload release_url", () => {
    const sandbox = makeSandbox();
    const result = run(
      sandbox,
      makeEvent(),
      stableEntryPatch({
        githubReleaseUrl:
          "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v0.0.1",
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain(
      "githubReleaseUrl https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/v0.0.1",
    );
  });

  it("rejects a patch npmUrl that differs from the expected package URL", () => {
    const sandbox = makeSandbox();
    const result = run(
      sandbox,
      makeEvent(),
      stableEntryPatch({
        npmUrl:
          "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/0.9.9",
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("npmUrl");
  });

  it("rejects a patch that modifies any file other than data/releases.ts", () => {
    const sandbox = makeSandbox();
    const patch =
      stableEntryPatch() +
      "diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-old\n+new\n";
    const result = run(sandbox, makeEvent(), patch);
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain(
      "files other than data/releases.ts",
    );
  });

  it("rejects a binary patch touching an unrelated file", () => {
    const sandbox = makeSandbox();
    const patch =
      stableEntryPatch() +
      "diff --git a/secret.bin b/secret.bin\nindex 1111111..2222222 100644\nBinary files a/secret.bin and b/secret.bin differ\n";
    const result = run(sandbox, makeEvent(), patch);
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("secret.bin");
  });

  it("fails closed when the patch file is missing", () => {
    const sandbox = makeSandbox();
    const result = runMissingPatch(sandbox, makeEvent());
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("patch file or directory not found");
  });

  it("rejects a patch that adds no version entry", () => {
    const sandbox = makeSandbox();
    const patch = [
      "diff --git a/data/releases.ts b/data/releases.ts",
      "--- a/data/releases.ts",
      "+++ b/data/releases.ts",
      "@@ -1,1 +1,2 @@",
      ' import type { Release } from "@/lib/release-schema";',
      "+// no release entry",
    ].join("\n");
    const result = run(sandbox, makeEvent(), patch);
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("adds no release version entry");
  });

  it("rejects a missing payload prerelease boolean", () => {
    const sandbox = makeSandbox();
    const event = makeEvent();
    delete (event.client_payload as { prerelease?: unknown }).prerelease;
    const result = run(sandbox, event, stableEntryPatch());
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain(
      "dispatch payload prerelease must be a boolean",
    );
  });

  it("rejects malformed or non-boolean payload prerelease metadata", () => {
    const sandbox = makeSandbox();
    for (const prerelease of ["true", 1, null, []]) {
      const result = run(
        sandbox,
        makeEvent({ prerelease: prerelease as any }),
        stableEntryPatch(),
      );
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain(
        "dispatch payload prerelease must be a boolean",
      );
    }
  });

  it("rejects an unexpected dispatch action", () => {
    const sandbox = makeSandbox();
    const event = makeEvent();
    event.action = "some_other_event";
    const result = run(sandbox, event, stableEntryPatch());
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("unexpected dispatch action");
  });

  it("rejects an event from an unexpected source repository", () => {
    const sandbox = makeSandbox();
    const result = run(
      sandbox,
      makeEvent({ source_repository: "someone/else/repo" }),
      stableEntryPatch(),
    );
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("unexpected dispatch source repository");
  });

  it("rejects a payload release_url that is not the canonical tag URL", () => {
    const sandbox = makeSandbox();
    const result = run(
      sandbox,
      makeEvent({ release_url: "https://example.com/not-canonical" }),
      stableEntryPatch(),
    );
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain(
      "release_url does not match the expected node release URL",
    );
  });

  describe("destructive modification & integrity regression tests", () => {
    it("rejects a patch deleting an existing release record", () => {
      const sandbox = makeSandbox();
      const lines = fs.readFileSync(RELEASES_FILE, "utf8").split(/\r?\n/);
      let end = 4;
      while (end < lines.length && !/^  \},?$/.test(lines[end])) end++;
      end++;
      const deletedLines = lines.slice(4, end);
      const patch = [
        "diff --git a/data/releases.ts b/data/releases.ts",
        "--- a/data/releases.ts",
        "+++ b/data/releases.ts",
        `@@ -4,${deletedLines.length + 2} +4,2 @@`,
        CTX.exportLine,
        ...deletedLines.map((l) => "-" + l),
        " " + (lines[end] ?? "  {"),
      ].join("\n");
      const result = run(sandbox, makeEvent(), patch);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("deletes or modifies existing content");
    });

    it("rejects a patch deleting an existing line while adding a valid new release", () => {
      const sandbox = makeSandbox();
      const formattedLines = (
        JSON.stringify(stableEntry(), null, 2)
          .split("\n")
          .map((line) => "  " + line)
          .join("\n") + ","
      ).split("\n");
      const patch = [
        "diff --git a/data/releases.ts b/data/releases.ts",
        "--- a/data/releases.ts",
        "+++ b/data/releases.ts",
        `@@ -2,6 +2,${5 + formattedLines.length} @@`,
        CTX.importLine,
        CTX.blank,
        CTX.exportLine,
        ...formattedLines.map((l) => "+" + l),
        "-" + BASELINE_LINES[4],
        CTX.version,
        CTX.date,
      ].join("\n");
      const result = run(sandbox, makeEvent(), patch);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("deletes or modifies existing content");
    });

    it("rejects a patch modifying an existing release record", () => {
      const sandbox = makeSandbox();
      const formattedLines = (
        JSON.stringify(stableEntry(), null, 2)
          .split("\n")
          .map((line) => "  " + line)
          .join("\n") + ","
      ).split("\n");
      const patch = [
        "diff --git a/data/releases.ts b/data/releases.ts",
        "--- a/data/releases.ts",
        "+++ b/data/releases.ts",
        `@@ -2,7 +2,${7 + formattedLines.length} @@`,
        CTX.importLine,
        CTX.blank,
        CTX.exportLine,
        ...formattedLines.map((l) => "+" + l),
        CTX.open,
        CTX.version,
        CTX.date,
        "-" + BASELINE_LINES[7],
        '+    title: "Tampered Title",',
      ].join("\n");
      const result = run(sandbox, makeEvent(), patch);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("deletes or modifies existing content");
    });

    it("rejects a patch inserting two release entries", () => {
      const sandbox = makeSandbox();
      const first = (
        JSON.stringify(stableEntry(), null, 2)
          .split("\n")
          .map((line) => "  " + line)
          .join("\n") + ","
      ).split("\n");
      const second = (
        JSON.stringify(
          stableEntry({ version: "1.0.1", title: "Extra Entry" }),
          null,
          2,
        )
          .split("\n")
          .map((line) => "  " + line)
          .join("\n") + ","
      ).split("\n");
      const added = [...first, ...second];
      const patch = [
        "diff --git a/data/releases.ts b/data/releases.ts",
        "--- a/data/releases.ts",
        "+++ b/data/releases.ts",
        `@@ -2,6 +2,${6 + added.length} @@`,
        CTX.importLine,
        CTX.blank,
        CTX.exportLine,
        ...added.map((l) => "+" + l),
        CTX.open,
        CTX.version,
        CTX.date,
      ].join("\n");
      const result = run(sandbox, makeEvent(), patch);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("multiple release version entries");
    });

    it("rejects a patch duplicating required metadata fields", () => {
      const sandbox = makeSandbox();
      const formattedLines = (
        JSON.stringify(stableEntry(), null, 2)
          .split("\n")
          .map((line) => "  " + line)
          .join("\n") + ","
      ).split("\n");
      // Inject a duplicate status line inside the object
      formattedLines.splice(2, 0, '    "status": "published",');
      const patch = [
        "diff --git a/data/releases.ts b/data/releases.ts",
        "--- a/data/releases.ts",
        "+++ b/data/releases.ts",
        `@@ -2,6 +2,${6 + formattedLines.length} @@`,
        CTX.importLine,
        CTX.blank,
        CTX.exportLine,
        ...formattedLines.map((l) => "+" + l),
        CTX.open,
        CTX.version,
        CTX.date,
      ].join("\n");
      const result = run(sandbox, makeEvent(), patch);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("duplicate release status entries");
    });

    it("rejects a patch with valid trusted metadata but destructive changes elsewhere in the file", () => {
      const sandbox = makeSandbox();
      const validHunk = stableEntryPatch().trimEnd();
      const patch =
        validHunk +
        "\n" +
        [
          `@@ -${BASELINE_LINES.indexOf('    tags: ["foundation", "pins", "boards"],') + 1},4 +${BASELINE_LINES.indexOf('    tags: ["foundation", "pins", "boards"],') + 1},3 @@`,
          '     tags: ["foundation", "pins", "boards"],',
          '     status: "published",',
          "   },",
          "-];",
          "-",
          "-validateReleases(releases);",
          "+];",
        ].join("\n");
      const result = run(sandbox, makeEvent(), patch);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("deletes or modifies existing content");
    });
  });

  describe("artifact-directory mode (as used by the workflow step)", () => {
    function runDir(sandbox: string, event: object, patchFileName: string | null) {
      const eventPath = path.join(sandbox, "event.json");
      fs.writeFileSync(eventPath, JSON.stringify(event), "utf8");
      const artifactDir = path.join(sandbox, "artifacts");
      fs.mkdirSync(artifactDir, { recursive: true });
      if (patchFileName !== null) {
        fs.writeFileSync(
          path.join(artifactDir, patchFileName),
          stableEntryPatch(),
          "utf8",
        );
      }
      try {
        const stdout = execFileSync(
          "node",
          [SCRIPT, eventPath, artifactDir],
          { cwd: sandbox, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
        );
        return { ok: true, stdout: String(stdout), stderr: "" };
      } catch (err: any) {
        return { ok: false, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
      }
    }

    it("validates the aw-*.patch artifact found in the directory", () => {
      const sandbox = makeSandbox();
      const result = runDir(sandbox, makeEvent(), "aw-changes.patch");
      expect(result.ok).toBe(true);
      expect(result.stderr).toBe("");
    });

    it("fails closed when the artifact directory has no patch", () => {
      const sandbox = makeSandbox();
      const result = runDir(sandbox, makeEvent(), null);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain("no aw-*.patch artifact found");
    });

    it("ignores unrelated files in the artifact directory", () => {
      const sandbox = makeSandbox();
      const event = makeEvent();
      const eventPath = path.join(sandbox, "event.json");
      fs.writeFileSync(eventPath, JSON.stringify(event), "utf8");
      const artifactDir = path.join(sandbox, "artifacts");
      fs.mkdirSync(artifactDir, { recursive: true });
      fs.writeFileSync(path.join(artifactDir, "aw-changes.patch"), stableEntryPatch(), "utf8");
      fs.writeFileSync(path.join(artifactDir, "other-notes.txt"), "hello", "utf8");
      const result = (() => {
        try {
          execFileSync("node", [SCRIPT, eventPath, artifactDir], {
            cwd: sandbox, encoding: "utf8", maxBuffer: 10 * 1024 * 1024,
          });
          return { ok: true, stderr: "" };
        } catch (err: any) {
          return { ok: false, stderr: err.stderr ?? "" };
        }
      })();
      expect(result.ok).toBe(true);
    });

    it("rejects a non-existent patch location", () => {
      const sandbox = makeSandbox();
      const event = makeEvent();
      const eventPath = path.join(sandbox, "event.json");
      fs.writeFileSync(eventPath, JSON.stringify(event), "utf8");
      try {
        execFileSync("node", [SCRIPT, eventPath, path.join(sandbox, "no-such-dir")], {
          cwd: sandbox, encoding: "utf8", maxBuffer: 10 * 1024 * 1024,
        });
        expect.unreachable("should have failed");
      } catch (err: any) {
        expect(String(err.stderr)).toContain("patch file or directory not found");
      }
    });
  });
});
