#!/usr/bin/env node
// Phase G (host runner, only after every validation step passed): commit the
// validated data/releases.ts change on a deterministic branch, push it, and
// open or update at most one review-only pull request targeting master.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { validateDispatchEvent } from "./lib/pinterest-release.mjs";

const eventPath = process.argv[2];
if (!eventPath) {
  console.error("Usage: node scripts/open-pinterest-release-pr.mjs <github-event.json>");
  process.exit(2);
}
const repo = process.env.GITHUB_REPOSITORY || "sinehypernova-0718/n8n-pinterest-node-site";
const reviewer = "sinehypernova-0718";

function fail(message) {
  console.error("Release PR creation failed: " + message);
  process.exit(1);
}

function spawn(cmd, args) {
  return spawnSync(cmd, args, { encoding: "utf8", env: process.env });
}

function run(cmd, args) {
  const r = spawn(cmd, args);
  if (r.status !== 0) {
    fail(`${cmd} ${args.join(" ")} failed: ${(r.stderr || r.stdout || "").trim()}`);
  }
  return r;
}

function runGhJson(args) {
  const r = run("gh", args);
  const text = (r.stdout || "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail("unexpected non-JSON output from gh: " + (error?.message || String(error)));
  }
}

function reviewerAlreadyAssigned(prInfo) {
  const wanted = reviewer.toLowerCase();
  const requested = (Array.isArray(prInfo?.reviewRequests) ? prInfo.reviewRequests : [])
    .map((entry) => String(entry?.login || entry || "").toLowerCase());
  const reviewed = (Array.isArray(prInfo?.reviews) ? prInfo.reviews : [])
    .map((entry) => String(entry?.author?.login || "").toLowerCase());
  return requested.includes(wanted) || reviewed.includes(wanted);
}

function fetchPr(prNumber) {
  return runGhJson([
    "pr",
    "view",
    String(prNumber),
    "-R",
    repo,
    "--json",
    "number,url,author,baseRefName,reviewRequests,reviews,autoMergeRequest",
  ]);
}

function verifyAndRequestReviewer(prNumber) {
  let info = fetchPr(prNumber);
  if (!info) fail("could not read back PR #" + prNumber);
  if (info.baseRefName !== "master") {
    fail(`PR #${prNumber} targets ${JSON.stringify(info.baseRefName)} instead of master`);
  }
  if (reviewerAlreadyAssigned(info)) {
    console.log(`Reviewer ${reviewer} is already assigned to PR #${prNumber}`);
    return;
  }
  const author = String(info.author?.login || "");
  if (author.toLowerCase() === reviewer.toLowerCase()) {
    fail(
      `cannot request review from ${reviewer} because the authenticated account (${author}) is the PR author; ` +
        "use a non-author token such as GITHUB_TOKEN (github-actions[bot]) for PR creation",
    );
  }
  const request = spawn("gh", [
    "api",
    "--method",
    "POST",
    `repos/${repo}/pulls/${prNumber}/requested_reviewers`,
    "-f",
    `reviewers[]=${reviewer}`,
  ]);
  if (request.status !== 0) {
    fail(
      `failed to request review from ${reviewer} on PR #${prNumber}: ` +
        (request.stderr || request.stdout || "").trim(),
    );
  }
  info = fetchPr(prNumber);
  if (!reviewerAlreadyAssigned(info)) {
    fail(`reviewer ${reviewer} was not assigned to PR #${prNumber} after requesting review`);
  }
  console.log(`Requested review from ${reviewer} on PR #${prNumber}`);
}

try {
  const event = JSON.parse(fs.readFileSync(path.resolve(eventPath), "utf8"));
  const releasesSource = fs.readFileSync(path.resolve("data/releases.ts"), "utf8");
  const context = validateDispatchEvent(event);
  const changed = run("git", ["diff", "--name-only", "HEAD"]).stdout.trim().split(/\r?\n/).filter(Boolean);
  if (changed.length !== 1 || changed[0] !== "data/releases.ts") {
    fail("refusing to open a PR: changes must be exactly data/releases.ts, found " + JSON.stringify(changed));
  }
  if (!releasesSource.includes(`"version": "${context.version}"`)) {
    fail("release entry was not inserted into data/releases.ts");
  }

  const branch = `automation/pinterest-release-v${context.version}`;
  run("gh", ["auth", "setup-git"]);
  run("git", ["config", "user.name", "github-actions[bot]"]);
  run("git", ["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);
  run("git", ["checkout", "-B", branch]);
  run("git", ["add", "data/releases.ts"]);
  run("git", ["commit", "-m", `chore(releases): add v${context.version} website release entry`]);
  run("git", ["push", "--force", "origin", `HEAD:refs/heads/${branch}`]);

  const title = `chore(releases): add v${context.version} website release entry`;
  const body = [
    `Adds the website release entry for [${context.tag}](${context.releaseUrl}).`,
    "",
    `- Version: \`${context.version}\``,
    `- Date: \`${context.date}\``,
    `- Status: \`${context.status}\``,
    `- Source: [${context.sourceRepository}](${context.releaseUrl})`,
    "",
    "## Generation and validation",
    "",
    "- The trusted repository_dispatch event was validated deterministically before AI execution.",
    "- The release entry description was generated by the bounded Pi agent from a normalized release source document (published release metadata and tagged changelog).",
    "- The AI output was schema- and equality-checked against the trusted event before deterministic insertion with `scripts/insert-pinterest-release.mjs`.",
    "- The resulting patch was verified to modify only `data/releases.ts`.",
    "- Validation passed: `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm run type-check`, `pnpm run build`.",
    "",
    "Only `data/releases.ts` changes in this PR. Do not auto-merge; human review is required.",
  ].join("\n");

  const existing = runGhJson([
    "pr",
    "list",
    "-R",
    repo,
    "--head",
    branch,
    "--state",
    "open",
    "--limit",
    "1",
    "--json",
    "number,url",
  ]);
  let prNumber = Array.isArray(existing) && existing[0] ? existing[0].number : null;
  let prUrl = Array.isArray(existing) && existing[0] ? existing[0].url : "";

  if (prNumber) {
    const bodyFile = path.join(os.tmpdir(), `pinterest-release-pr-${context.version}.md`);
    fs.writeFileSync(bodyFile, body, "utf8");
    run("gh", ["pr", "edit", String(prNumber), "-R", repo, "--title", title, "--body-file", bodyFile]);
    fs.rmSync(bodyFile, { force: true });
    prUrl = (fetchPr(prNumber) || {}).url || prUrl;
  } else {
    const payloadFile = path.join(os.tmpdir(), `pinterest-release-pr-${context.version}.json`);
    fs.writeFileSync(
      payloadFile,
      JSON.stringify({ title, head: branch, base: "master", body }),
      "utf8",
    );
    const created = spawn("gh", [
      "api",
      "--method",
      "POST",
      `repos/${repo}/pulls`,
      "--input",
      payloadFile,
      "--jq",
      ".number, .html_url",
    ]);
    fs.rmSync(payloadFile, { force: true });
    if (created.status !== 0) {
      fail("failed to create pull request: " + (created.stderr || created.stdout || "").trim());
    }
    const linesOut = (created.stdout || "").trim().split(/\r?\n/).filter(Boolean);
    prNumber = Number(linesOut[0]);
    prUrl = linesOut[1] || "";
    if (!Number.isInteger(prNumber) || prNumber <= 0) {
      fail("could not determine created pull request number from GitHub API response");
    }
  }

  verifyAndRequestReviewer(prNumber);
  console.log("Created or updated release PR: " + prUrl);
} catch (error) {
  fail(error?.message || String(error));
}
