#!/usr/bin/env node
// Deterministic, non-agent-controlled validation of the generated release
// patch against the trusted repository_dispatch event.
//
// This runs in the workflow's safe_outputs job, outside the AI agent's
// control. The event JSON comes from the runner-provided GITHUB_EVENT_PATH,
// and the patch is the artifact the create-pull-request handler would apply.
// Any mismatch fails closed: no pull request is created.
import fs from "node:fs";
import path from "node:path";

function fail(message) {
  console.error("Patch validation failed: " + message);
  process.exit(1);
}

const eventPath = process.argv[2];
const patchArg = process.argv[3];
if (!eventPath || !patchArg) {
  console.error(
    "Usage: node scripts/validate-release-patch.mjs <github-event.json> <patch-file-or-directory>",
  );
  process.exit(2);
}

// --- Trusted event ---------------------------------------------------------
let event;
try {
  event = JSON.parse(fs.readFileSync(path.resolve(eventPath), "utf8"));
} catch (error) {
  fail("could not read the GitHub dispatch event JSON: " + error.message);
}
if (!event || typeof event !== "object" || Array.isArray(event))
  fail("expected the GitHub dispatch event JSON object");
if (event.action !== "pinterest_release_published")
  fail("unexpected dispatch action: " + event.action);
const payload = event.client_payload;
if (!payload || typeof payload !== "object" || Array.isArray(payload))
  fail("missing client_payload in the dispatch event");
if (payload.source_repository !== "sinehypernova-0718/n8n-nodes-pinterest")
  fail("unexpected dispatch source repository");
if (typeof payload.prerelease !== "boolean")
  fail("dispatch payload prerelease must be a boolean (true or false)");
if (
  typeof payload.tag_name !== "string" ||
  !/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(payload.tag_name)
)
  fail("dispatch payload tag_name is invalid");
if (
  typeof payload.published_at !== "string" ||
  !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(payload.published_at)
)
  fail("dispatch payload published_at must be a UTC ISO-8601 timestamp");
if (typeof payload.release_url !== "string" || !payload.release_url)
  fail("dispatch payload release_url is missing");

const tag = payload.tag_name;
const version = tag.slice(1); // strip leading v
const expectedStatus = payload.prerelease ? "prerelease" : "published";
const expectedDate = payload.published_at.slice(0, 10);
const expectedReleaseUrl =
  "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/" +
  tag;
const expectedNpmUrl =
  "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/" +
  version;
if (payload.release_url !== expectedReleaseUrl)
  fail("dispatch payload release_url does not match the expected node release URL");

// --- Generated patch -------------------------------------------------------
// The argument is either a single patch file or a directory containing the
// aw-*.patch artifacts. Every patch file found must satisfy all constraints;
// no patch artifact at all fails closed.
let patchPaths;
const resolvedPatchArg = path.resolve(patchArg);
try {
  if (!fs.existsSync(resolvedPatchArg))
    fail("patch file or directory not found: " + patchArg);
  if (fs.statSync(resolvedPatchArg).isDirectory()) {
    patchPaths = fs
      .readdirSync(resolvedPatchArg)
      .filter((name) => /^aw-.*\.patch$/.test(name))
      .map((name) => path.join(resolvedPatchArg, name))
      .sort();
    if (patchPaths.length === 0)
      fail("no aw-*.patch artifact found in " + patchArg);
  } else {
    patchPaths = [resolvedPatchArg];
  }
} catch (error) {
  fail("could not inspect the patch location: " + error.message);
}

for (const patchPath of patchPaths) {
  let patch;
  try {
    patch = fs.readFileSync(patchPath, "utf8");
  } catch (error) {
    fail("could not read the patch file " + patchPath + ": " + error.message);
  }

  // Changed-file allowlist. diff --git headers cover all patch types,
  // including binary patches that have no --- a/ / +++ b/ lines.
  const changed = new Set();
  for (const line of patch.split(/\r?\n/)) {
    let m = line.match(/^diff --git a\/(.*) b\//);
    if (m) {
      changed.add(m[1]);
      continue;
    }
    m = line.match(/^(?:--- a\/|\+\+\+ b\/)(.*)$/);
    if (m && m[1] !== "/dev/null") changed.add(m[1]);
  }
  const unexpected = [...changed].filter((p) => p !== "data/releases.ts");
  if (unexpected.length > 0)
    fail(
      "patch modifies files other than data/releases.ts: " + unexpected.join(", "),
    );
  if (!changed.has("data/releases.ts"))
    fail("patch does not modify data/releases.ts");

  // Added lines (content lines starting with "+", excluding "+++" headers).
  const added = patch
    .split(/\r?\n/)
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"));

  // Extract values from added JSON object properties. The insertion script
  // writes JSON.stringify'd entries ("key": "value"), but hand-written
  // unquoted keys (key: "value") are matched too so a rogue edit that
  // rewrites an existing entry is still bound to the trusted event.
  function addedValues(key) {
    const values = [];
    const re = new RegExp('^\\+\\s*"' + key + '"\\s*:\\s*"([^"]*)"');
    const reBare = new RegExp('^\\+\\s*' + key + '\\s*:\\s*"([^"]*)"');
    for (const line of added) {
      let m = line.match(re);
      if (!m) m = line.match(reBare);
      if (m) values.push(m[1]);
    }
    return values;
  }

  const addedVersions = addedValues("version");
  const addedStatuses = addedValues("status");
  const addedDates = addedValues("date");
  const addedReleaseUrls = addedValues("githubReleaseUrl");
  const addedNpmUrls = addedValues("npmUrl");

  if (addedVersions.length === 0)
    fail("patch adds no release version entry");
  for (const v of addedVersions) {
    if (v !== version)
      fail(
        "patch adds version " + v + " but the dispatch event is for " + version,
      );
  }

  if (addedStatuses.length === 0)
    fail("patch adds no release status entry");
  for (const s of addedStatuses) {
    if (s !== expectedStatus)
      fail(
        "patch adds status " +
          s +
          " but the dispatch payload prerelease metadata " +
          payload.prerelease +
          " requires " +
          expectedStatus,
      );
  }

  if (addedDates.length === 0)
    fail("patch adds no release date entry");
  for (const d of addedDates) {
    if (d !== expectedDate)
      fail(
        "patch adds date " + d + " but the dispatch payload published_at is " + payload.published_at,
      );
  }

  if (addedReleaseUrls.length === 0)
    fail("patch adds no githubReleaseUrl entry");
  for (const u of addedReleaseUrls) {
    if (u !== payload.release_url)
      fail("patch adds githubReleaseUrl " + u + " but the dispatch payload release_url is " + payload.release_url);
  }

  if (addedNpmUrls.length === 0)
    fail("patch adds no npmUrl entry");
  for (const u of addedNpmUrls) {
    if (u !== expectedNpmUrl)
      fail("patch adds npmUrl " + u + " but the expected package version URL is " + expectedNpmUrl);
  }
}

console.log(
  "Patch validation passed: only data/releases.ts is modified and the inserted entry matches the trusted dispatch event (tag " +
    tag +
    ", status " +
    expectedStatus +
    ").",
);
