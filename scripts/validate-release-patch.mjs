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
import { fileURLToPath } from "node:url";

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

// --- Original data/releases.ts ---------------------------------------------
function resolveReleasesPath() {
  const cwdPath = path.resolve("data/releases.ts");
  if (fs.existsSync(cwdPath)) return cwdPath;
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  );
  return path.join(repoRoot, "data/releases.ts");
}

const releasesPath = resolveReleasesPath();
let originalSource;
try {
  originalSource = fs.readFileSync(releasesPath, "utf8");
} catch (error) {
  fail("could not read original data/releases.ts: " + error.message);
}

function splitLines(text) {
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

// --- Strict TS/JSON literal parser for data/releases.ts --------------------
// Parses only static array/object/string/boolean/number literals without
// ever evaluating code. Rejects duplicate keys in any object literal.
function tokenizeLiteral(input) {
  const tokens = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      while (i < input.length && input[i] !== "\n") i++;
      continue;
    }
    if (ch === "{" || ch === "}" || ch === "[" || ch === "]" || ch === ":" || ch === ",") {
      tokens.push({ type: ch, value: ch });
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = "";
      let closed = false;
      while (i < input.length) {
        const c = input[i];
        if (c === "\\") {
          i++;
          if (i >= input.length) fail("unterminated escape in string literal");
          const esc = input[i];
          if (esc === "n") str += "\n";
          else if (esc === "r") str += "\r";
          else if (esc === "t") str += "\t";
          else if (esc === "\\") str += "\\";
          else if (esc === '"') str += '"';
          else if (esc === "'") str += "'";
          else if (esc === "u") {
            const hex = input.slice(i + 1, i + 5);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("invalid unicode escape");
            str += String.fromCharCode(parseInt(hex, 16));
            i += 4;
          } else {
            str += esc;
          }
          i++;
        } else if (c === quote) {
          closed = true;
          i++;
          break;
        } else {
          str += c;
          i++;
        }
      }
      if (!closed) fail("unterminated string literal in data/releases.ts");
      tokens.push({ type: "string", value: str });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let ident = "";
      while (i < input.length && /[A-Za-z0-9_$]/.test(input[i])) {
        ident += input[i++];
      }
      if (ident === "true" || ident === "false") {
        tokens.push({ type: "boolean", value: ident === "true" });
      } else {
        tokens.push({ type: "ident", value: ident });
      }
      continue;
    }
    if (/[0-9-]/.test(ch)) {
      let num = ch;
      i++;
      while (i < input.length && /[0-9.]/.test(input[i])) {
        num += input[i++];
      }
      const parsed = Number(num);
      if (Number.isNaN(parsed)) fail("invalid number literal: " + num);
      tokens.push({ type: "number", value: parsed });
      continue;
    }
    fail("unexpected character in releases literal: " + JSON.stringify(ch));
  }
  return tokens;
}

function parseReleasesArray(source) {
  const startMatch = source.match(/export const releases: Release\[\] = \[/);
  if (!startMatch) fail("could not locate releases array declaration");
  const startIdx = startMatch.index + startMatch[0].length - 1;
  const endMarker = "\n];";
  const endIdx = source.indexOf("];", startIdx);
  if (endIdx === -1) fail("could not locate end of releases array");

  const prefix = source.slice(0, startIdx).replace(/\r\n/g, "\n");
  const arrayText = source.slice(startIdx, endIdx + 1);
  const suffix = source.slice(endIdx + 1).replace(/\r\n/g, "\n");
  if (!arrayText.endsWith("]")) fail("malformed releases array");

  const tokens = tokenizeLiteral(arrayText);
  let pos = 0;

  function peek() {
    return tokens[pos];
  }
  function next() {
    return tokens[pos++];
  }
  function expectToken(type) {
    const tok = next();
    if (!tok || tok.type !== type) {
      fail("expected " + type + " in releases array, got " + (tok ? tok.type : "EOF"));
    }
    return tok;
  }

  function parseValue() {
    const tok = peek();
    if (!tok) fail("unexpected end of releases array");
    if (tok.type === "string" || tok.type === "boolean" || tok.type === "number") {
      next();
      return tok.value;
    }
    if (tok.type === "[") return parseArray();
    if (tok.type === "{") return parseObject();
    fail("unexpected token in releases array: " + tok.type);
  }

  function parseArray() {
    expectToken("[");
    const arr = [];
    while (peek() && peek().type !== "]") {
      arr.push(parseValue());
      if (peek() && peek().type === ",") {
        next();
      } else {
        break;
      }
    }
    expectToken("]");
    return arr;
  }

  function parseObject() {
    expectToken("{");
    const obj = {};
    while (peek() && peek().type !== "}") {
      const keyTok = next();
      if (!keyTok || (keyTok.type !== "string" && keyTok.type !== "ident")) {
        fail("expected object key in release entry");
      }
      const key = String(keyTok.value);
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        fail("duplicate key in release entry: " + key);
      }
      expectToken(":");
      obj[key] = parseValue();
      if (peek() && peek().type === ",") {
        next();
      } else {
        break;
      }
    }
    expectToken("}");
    return obj;
  }

  const releases = parseArray();
  if (pos !== tokens.length) {
    fail("unexpected trailing tokens in releases array");
  }
  return { releases, prefix, suffix, endMarkerUsed: endMarker };
}

const originalParsed = parseReleasesArray(originalSource);
const originalLines = splitLines(originalSource);

// --- Strict unified diff parser & applier ----------------------------------
function parseAndValidateDiff(patchText) {
  const lines = splitLines(patchText);
  const changed = new Set();
  const hunks = [];
  let inHunk = false;
  let currentHunk = null;
  let oldRemaining = 0;
  let newRemaining = 0;
  let sawFileHeader = false;
  let justFinishedHunk = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (inHunk) {
      if (line === "\\ No newline at end of file") {
        continue;
      }
      if (line.startsWith("-")) {
        fail(
          "patch deletes or modifies existing content in data/releases.ts: " +
            line,
        );
      }
      if (line.startsWith("+")) {
        if (newRemaining <= 0) {
          fail("malformed hunk: unexpected added line");
        }
        newRemaining--;
        currentHunk.lines.push({ type: "add", text: line.slice(1) });
      } else if (
        line.startsWith(" ") ||
        (line === "" && oldRemaining > 0 && newRemaining > 0)
      ) {
        if (oldRemaining <= 0 || newRemaining <= 0) {
          fail("malformed hunk: unexpected context line");
        }
        oldRemaining--;
        newRemaining--;
        currentHunk.lines.push({
          type: "context",
          text: line === "" ? "" : line.slice(1),
        });
      } else {
        fail("malformed line inside diff hunk: " + line);
      }

      if (oldRemaining === 0 && newRemaining === 0) {
        hunks.push(currentHunk);
        currentHunk = null;
        inHunk = false;
        justFinishedHunk = true;
      }
      continue;
    }

    if (justFinishedHunk && line === "\\ No newline at end of file") {
      justFinishedHunk = false;
      continue;
    }
    justFinishedHunk = false;

    if (
      line.startsWith("Binary files ") ||
      line === "GIT binary patch"
    ) {
      // Extract any file paths mentioned in binary diff header first
      const binMatch = line.match(/^Binary files (?:a\/(.*)|\/dev\/null) and (?:b\/(.*)|\/dev\/null) differ$/);
      if (binMatch) {
        if (binMatch[1]) changed.add(binMatch[1]);
        if (binMatch[2]) changed.add(binMatch[2]);
        const unexpected = [...changed].filter((p) => p !== "data/releases.ts");
        if (unexpected.length > 0) {
          fail(
            "patch modifies files other than data/releases.ts: " +
              unexpected.join(", "),
          );
        }
      }
      fail("binary patches are not permitted");
    }

    let m = line.match(/^diff --git a\/(.*) b\/(.*)$/);
    if (m) {
      changed.add(m[1]);
      changed.add(m[2]);
      const unexpected = [...changed].filter((p) => p !== "data/releases.ts");
      if (unexpected.length > 0) {
        fail(
          "patch modifies files other than data/releases.ts: " +
            unexpected.join(", "),
        );
      }
      sawFileHeader = true;
      continue;
    }

    if (
      line.startsWith("deleted file mode ") ||
      line.startsWith("new file mode ") ||
      line.startsWith("rename from ") ||
      line.startsWith("rename to ") ||
      line.startsWith("copy from ") ||
      line.startsWith("copy to ")
    ) {
      fail("file mode changes, creations, deletions, or renames are not permitted: " + line);
    }

    m = line.match(/^--- (?:a\/(.*)|(\/dev\/null))$/);
    if (m) {
      if (m[2] === "/dev/null") {
        fail("patch creates a new file instead of modifying data/releases.ts");
      }
      changed.add(m[1]);
      if (m[1] !== "data/releases.ts") {
        fail("patch modifies files other than data/releases.ts: " + m[1]);
      }
      sawFileHeader = true;
      continue;
    }

    m = line.match(/^\+\+\+ (?:b\/(.*)|(\/dev\/null))$/);
    if (m) {
      if (m[2] === "/dev/null") {
        fail("patch deletes data/releases.ts");
      }
      changed.add(m[1]);
      if (m[1] !== "data/releases.ts") {
        fail("patch modifies files other than data/releases.ts: " + m[1]);
      }
      sawFileHeader = true;
      continue;
    }

    if (
      line.startsWith("index ") ||
      line.startsWith("old mode ") ||
      line.startsWith("new mode ") ||
      line === ""
    ) {
      continue;
    }

    m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (m) {
      if (!sawFileHeader) {
        fail("diff hunk appeared before file header");
      }
      const oldStart = Number(m[1]);
      const oldCount = m[2] !== undefined ? Number(m[2]) : 1;
      const newStart = Number(m[3]);
      const newCount = m[4] !== undefined ? Number(m[4]) : 1;
      if (oldCount === 0 && newCount === 0) {
        fail("empty diff hunk is not permitted");
      }
      inHunk = true;
      oldRemaining = oldCount;
      newRemaining = newCount;
      currentHunk = { oldStart, oldCount, newStart, newCount, lines: [] };
      continue;
    }

    if (line.startsWith("-") || line.startsWith("+")) {
      fail("unexpected diff line outside hunk: " + line);
    }

    fail("unrecognized line in patch: " + line);
  }

  if (inHunk) {
    fail("truncated diff hunk in patch");
  }

  const unexpected = [...changed].filter((p) => p !== "data/releases.ts");
  if (unexpected.length > 0) {
    fail(
      "patch modifies files other than data/releases.ts: " +
        unexpected.join(", "),
    );
  }
  if (!changed.has("data/releases.ts")) {
    fail("patch does not modify data/releases.ts");
  }
  if (hunks.length === 0) {
    fail("patch contains no diff hunks");
  }

  return hunks;
}

function applyHunks(baseLines, hunks) {
  const result = [];
  let cursor = 0;

  for (const hunk of hunks) {
    const targetIdx = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
    if (targetIdx < cursor || targetIdx > baseLines.length) {
      fail(
        "hunk start line " +
          hunk.oldStart +
          " is out of bounds or overlaps previous hunk",
      );
    }
    while (cursor < targetIdx) {
      result.push(baseLines[cursor++]);
    }
    for (const entry of hunk.lines) {
      if (entry.type === "context") {
        if (cursor >= baseLines.length || baseLines[cursor] !== entry.text) {
          fail(
            "patch context mismatch at data/releases.ts line " + (cursor + 1),
          );
        }
        result.push(baseLines[cursor++]);
      } else if (entry.type === "add") {
        result.push(entry.text);
      }
    }
  }

  while (cursor < baseLines.length) {
    result.push(baseLines[cursor++]);
  }
  return result.join("\n") + "\n";
}

function validateNewReleaseEntry(entry, existingReleases) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    fail("new release entry must be an object");
  }
  const allowedKeys = new Set([
    "version",
    "date",
    "title",
    "summary",
    "type",
    "highlights",
    "githubReleaseUrl",
    "npmUrl",
    "featured",
    "tags",
    "status",
  ]);
  const requiredKeys = [
    "version",
    "date",
    "title",
    "summary",
    "type",
    "highlights",
    "githubReleaseUrl",
    "npmUrl",
    "status",
  ];

  for (const key of Object.keys(entry)) {
    if (!allowedKeys.has(key)) {
      fail("unexpected field in release entry: " + key);
    }
  }
  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(entry, key)) {
      fail("missing required field in release entry: " + key);
    }
  }

  if (entry.version !== version) {
    fail(
      "patch adds version " +
        entry.version +
        " but the dispatch event is for " +
        version,
    );
  }
  if (existingReleases.some((r) => r.version === entry.version)) {
    fail("version " + entry.version + " already exists in data/releases.ts");
  }

  if (entry.status !== expectedStatus) {
    fail(
      "patch adds status " +
        entry.status +
        " but the dispatch payload prerelease metadata " +
        payload.prerelease +
        " requires " +
        expectedStatus,
    );
  }

  if (entry.date !== expectedDate) {
    fail(
      "patch adds date " +
        entry.date +
        " but the dispatch payload published_at is " +
        payload.published_at,
    );
  }
  const parsedDate = new Date(entry.date + "T00:00:00.000Z");
  if (
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== entry.date
  ) {
    fail("invalid calendar date in release entry: " + entry.date);
  }
  if (
    existingReleases.length > 0 &&
    entry.date < existingReleases[0].date
  ) {
    fail(
      "release date " +
        entry.date +
        " breaks newest-first ordering (newest existing is " +
        existingReleases[0].date +
        ")",
    );
  }

  if (entry.githubReleaseUrl !== payload.release_url) {
    fail(
      "patch adds githubReleaseUrl " +
        entry.githubReleaseUrl +
        " but the dispatch payload release_url is " +
        payload.release_url,
    );
  }
  if (entry.npmUrl !== expectedNpmUrl) {
    fail(
      "patch adds npmUrl " +
        entry.npmUrl +
        " but the expected package version URL is " +
        expectedNpmUrl,
    );
  }

  if (typeof entry.title !== "string" || entry.title.trim().length === 0) {
    fail("release entry title must be a non-empty string");
  }
  if (typeof entry.summary !== "string" || entry.summary.trim().length === 0) {
    fail("release entry summary must be a non-empty string");
  }
  const supportedTypes = [
    "initial",
    "feature",
    "improvement",
    "maintenance",
    "security",
    "breaking",
  ];
  if (!supportedTypes.includes(entry.type)) {
    fail("unsupported release type: " + entry.type);
  }
  if (!Array.isArray(entry.highlights) || entry.highlights.length === 0) {
    fail("release entry must have at least one highlight");
  }
  for (const h of entry.highlights) {
    if (typeof h !== "string" || h.trim().length === 0) {
      fail("each highlight must be a non-empty string");
    }
  }
  if (entry.tags !== undefined) {
    if (
      !Array.isArray(entry.tags) ||
      entry.tags.some((t) => typeof t !== "string" || t.trim().length === 0)
    ) {
      fail("release tags must be an array of non-empty strings");
    }
  }
  if (entry.featured !== undefined && typeof entry.featured !== "boolean") {
    fail("release featured field must be a boolean");
  }
}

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

  const hunks = parseAndValidateDiff(patch);
  const addedLines = hunks.flatMap((h) =>
    h.lines.filter((l) => l.type === "add").map((l) => "+" + l.text),
  );

  // Extract values from added object properties to check for missing or
  // duplicate metadata fields before/alongside structural validation.
  function addedValues(key) {
    const values = [];
    const re = new RegExp('^\\+\\s*"' + key + '"\\s*:\\s*"([^"]*)"');
    const reBare = new RegExp('^\\+\\s*' + key + '\\s*:\\s*"([^"]*)"');
    for (const line of addedLines) {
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

  if (addedVersions.length === 0) fail("patch adds no release version entry");
  if (addedVersions.length > 1)
    fail("patch adds multiple release version entries");
  if (addedVersions[0] !== version)
    fail(
      "patch adds version " +
        addedVersions[0] +
        " but the dispatch event is for " +
        version,
    );

  if (addedStatuses.length === 0) fail("patch adds no release status entry");
  if (addedStatuses.length > 1)
    fail("patch adds duplicate release status entries");
  if (addedStatuses[0] !== expectedStatus)
    fail(
      "patch adds status " +
        addedStatuses[0] +
        " but the dispatch payload prerelease metadata " +
        payload.prerelease +
        " requires " +
        expectedStatus,
    );

  if (addedDates.length === 0) fail("patch adds no release date entry");
  if (addedDates.length > 1) fail("patch adds duplicate release date entries");
  if (addedDates[0] !== expectedDate)
    fail(
      "patch adds date " +
        addedDates[0] +
        " but the dispatch payload published_at is " +
        payload.published_at,
    );

  if (addedReleaseUrls.length === 0)
    fail("patch adds no githubReleaseUrl entry");
  if (addedReleaseUrls.length > 1)
    fail("patch adds duplicate githubReleaseUrl entries");
  if (addedReleaseUrls[0] !== payload.release_url)
    fail(
      "patch adds githubReleaseUrl " +
        addedReleaseUrls[0] +
        " but the dispatch payload release_url is " +
        payload.release_url,
    );

  if (addedNpmUrls.length === 0) fail("patch adds no npmUrl entry");
  if (addedNpmUrls.length > 1) fail("patch adds duplicate npmUrl entries");
  if (addedNpmUrls[0] !== expectedNpmUrl)
    fail(
      "patch adds npmUrl " +
        addedNpmUrls[0] +
        " but the expected package version URL is " +
        expectedNpmUrl,
    );

  // Apply the hunks to the real data/releases.ts and verify the resulting file.
  const patchedSource = applyHunks(originalLines, hunks);
  const patchedParsed = parseReleasesArray(patchedSource);

  if (
    patchedParsed.prefix !== originalParsed.prefix ||
    patchedParsed.suffix !== originalParsed.suffix
  ) {
    fail("patch modifies code outside the releases array in data/releases.ts");
  }

  if (patchedParsed.releases.length !== originalParsed.releases.length + 1) {
    fail(
      "patch must insert exactly 1 release entry (found delta of " +
        (patchedParsed.releases.length - originalParsed.releases.length) +
        ")",
    );
  }

  const newEntry = patchedParsed.releases[0];
  const preservedEntries = patchedParsed.releases.slice(1);
  if (
    JSON.stringify(preservedEntries) !== JSON.stringify(originalParsed.releases)
  ) {
    fail(
      "patch does not preserve all pre-existing release entries at the tail of releases",
    );
  }

  validateNewReleaseEntry(newEntry, originalParsed.releases);
}

console.log(
  "Patch validation passed: only data/releases.ts is modified, " +
    "all existing release entries are preserved unchanged, and the single inserted entry matches the trusted dispatch event (tag " +
    tag +
    ", status " +
    expectedStatus +
    ").",
);
