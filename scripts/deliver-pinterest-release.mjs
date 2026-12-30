#!/usr/bin/env node
// Phase D (host runner, outside the agent sandbox): treat the AI agent output
// as untrusted input, validate it deterministically against the trusted
// dispatch event, insert it with scripts/insert-pinterest-release.mjs, and
// verify the resulting patch only touches data/releases.ts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  extractEntryFromAgentOutput,
  validateDispatchEvent,
} from "./lib/pinterest-release.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const projectRoot = process.cwd();
const eventPath = process.argv[2];
const agentOutputPath = process.argv[3] || process.env.GH_AW_AGENT_OUTPUT || "";
if (!eventPath || !agentOutputPath) {
  console.error("Usage: node scripts/deliver-pinterest-release.mjs <github-event.json> <agent-output.json>");
  process.exit(2);
}

function fail(message) {
  console.error("Release delivery failed: " + message);
  process.exit(1);
}

function runNode(script, args, cwd) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
  if (r.status !== 0) {
    fail(`${path.basename(script)} exited ${r.status}: ${(r.stderr || r.stdout || "").trim()}`);
  }
  return r.stdout;
}

function git(args, cwd) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) fail(`git ${args.join(" ")} failed: ${(r.stderr || r.stdout || "").trim()}`);
  return r.stdout;
}

let tmpDir = "";
try {
  const event = JSON.parse(fs.readFileSync(path.resolve(eventPath), "utf8"));
  const releasesSource = fs.readFileSync(path.resolve("data/releases.ts"), "utf8");
  const context = validateDispatchEvent(event, { releasesSource });

  let sourceText = context.releaseBody + "\n" + context.changelogSection;
  const relatedPullRequestNumbers = [];
  const sourceDocPath = path.join(path.dirname(path.resolve(agentOutputPath)), "agent", "pinterest-release-source.json");
  if (fs.existsSync(sourceDocPath)) {
    try {
      const doc = JSON.parse(fs.readFileSync(sourceDocPath, "utf8"));
      sourceText += "\n" + JSON.stringify(doc);
      for (const pr of Array.isArray(doc.relatedPullRequests) ? doc.relatedPullRequests : []) {
        if (typeof pr?.number === "number") relatedPullRequestNumbers.push(pr.number);
      }
    } catch {
      // Optional artifact; the trusted dispatch payload remains authoritative.
    }
  }

  const agentOutput = JSON.parse(fs.readFileSync(path.resolve(agentOutputPath), "utf8"));
  const entry = extractEntryFromAgentOutput(agentOutput, context, {
    sourceText,
    relatedPullRequestNumbers,
  });

  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pinterest-release-deliver-"));
  const entryPath = path.join(tmpDir, "entry.json");
  fs.writeFileSync(entryPath, JSON.stringify(entry), "utf8");

  runNode(path.join(repoRoot, "scripts/insert-pinterest-release.mjs"), [entryPath, path.resolve(eventPath)], projectRoot);

  const changed = git(["diff", "--name-only"], projectRoot).trim().split(/\r?\n/).filter(Boolean);
  if (changed.length !== 1 || changed[0] !== "data/releases.ts") {
    fail("generated changes must modify only data/releases.ts; found: " + JSON.stringify(changed));
  }
  const statusLines = git(["status", "--porcelain", "--untracked-files=no"], projectRoot)
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  if (statusLines.some((line) => !/^\s*[AM?]{1,2}\s+data\/releases\.ts$/.test(line))) {
    fail("unexpected working tree changes: " + JSON.stringify(statusLines));
  }

  const originalSource = git(["show", "HEAD:data/releases.ts"], projectRoot);
  const patch = git(["diff", "--", "data/releases.ts"], projectRoot);
  const verifyDir = fs.mkdtempSync(path.join(os.tmpdir(), "pinterest-release-verify-"));
  try {
    fs.mkdirSync(path.join(verifyDir, "data"), { recursive: true });
    fs.writeFileSync(path.join(verifyDir, "data/releases.ts"), originalSource, "utf8");
    const patchPath = path.join(verifyDir, "changes.patch");
    fs.writeFileSync(patchPath, patch, "utf8");
    runNode(path.join(repoRoot, "scripts/validate-release-patch.mjs"), [path.resolve(eventPath), patchPath], verifyDir);
  } finally {
    fs.rmSync(verifyDir, { recursive: true, force: true });
  }

  console.log(`Validated and inserted release v${entry.version} (${entry.status}) into data/releases.ts`);
} catch (error) {
  fail(error?.message || String(error));
} finally {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
}
