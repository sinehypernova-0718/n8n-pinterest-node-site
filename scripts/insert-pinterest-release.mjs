#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const inputPath = process.argv[2];
if (!inputPath) {
  console.error(
    "Usage: node scripts/insert-pinterest-release.mjs <release-entry.json>",
  );
  process.exit(2);
}

const releasePath = path.resolve("data/releases.ts");
const entry = JSON.parse(fs.readFileSync(path.resolve(inputPath), "utf8"));
const allowedKeys = new Set([
  "version",
  "date",
  "title",
  "summary",
  "type",
  "highlights",
  "githubReleaseUrl",
  "npmUrl",
  "tags",
  "status",
  "prerelease",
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
  "prerelease",
];

function fail(message) {
  console.error("Release entry rejected: " + message);
  process.exit(1);
}

if (!entry || typeof entry !== "object" || Array.isArray(entry))
  fail("expected one JSON object");
for (const key of Object.keys(entry)) {
  if (!allowedKeys.has(key)) fail("unexpected field: " + key);
}
for (const key of requiredKeys) {
  if (!(key in entry)) fail("missing required field: " + key);
}

if (
  typeof entry.version !== "string" ||
  !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(entry.version)
) {
  fail("version must be SemVer without leading v");
}
if (typeof entry.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) {
  fail("date must use YYYY-MM-DD");
}
const parsedDate = new Date(entry.date + "T00:00:00.000Z");
if (
  Number.isNaN(parsedDate.getTime()) ||
  parsedDate.toISOString().slice(0, 10) !== entry.date
) {
  fail("date is invalid");
}
if (
  typeof entry.title !== "string" ||
  !entry.title.trim() ||
  entry.title.length > 100
) {
  fail("title must be 1–100 characters");
}
if (
  typeof entry.summary !== "string" ||
  !entry.summary.trim() ||
  entry.summary.length > 300
) {
  fail("summary must be 1–300 characters");
}
const types = [
  "initial",
  "feature",
  "improvement",
  "maintenance",
  "security",
  "breaking",
];
if (!types.includes(entry.type)) fail("unsupported release type");
if (
  !Array.isArray(entry.highlights) ||
  entry.highlights.length < 1 ||
  entry.highlights.length > 8
) {
  fail("highlights must contain 1–8 items");
}
if (
  entry.highlights.some(
    (item) => typeof item !== "string" || !item.trim() || item.length > 300,
  )
) {
  fail("each highlight must be a nonempty string of at most 300 characters");
}
if (
  !Array.isArray(entry.tags) ||
  entry.tags.length < 1 ||
  entry.tags.length > 8 ||
  entry.tags.some(
    (tag) => typeof tag !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag),
  )
) {
  fail("tags must contain 1–8 kebab-case strings");
}
const supportedStatuses = ["published", "prerelease"];
if (!supportedStatuses.includes(entry.status)) {
  fail("unsupported release status: " + entry.status + " (expected " + supportedStatuses.join(" or ") + ")");
}
// The GitHub release `prerelease` boolean is the authoritative source of
// truth. Missing, malformed, or non-boolean metadata is rejected; it is never
// defaulted to a published release.
if (typeof entry.prerelease !== "boolean") {
  fail("prerelease metadata must be a boolean (true or false)");
}
const expectedStatus = entry.prerelease ? "prerelease" : "published";
if (entry.status !== expectedStatus) {
  fail(
    "status " + entry.status +
    " conflicts with authoritative prerelease metadata " + entry.prerelease +
    " (expected " + expectedStatus + ")",
  );
}

const version = entry.version;
const tag = "v" + version;
const expectedReleaseUrl =
  "https://github.com/sinehypernova-0718/n8n-nodes-pinterest/releases/tag/" +
  tag;
const expectedNpmUrl =
  "https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/" +
  version;
if (entry.githubReleaseUrl !== expectedReleaseUrl) {
  fail("githubReleaseUrl does not match the expected node release URL");
}
if (entry.npmUrl !== expectedNpmUrl) {
  fail("npmUrl does not match the expected package version URL");
}

const source = fs.readFileSync(releasePath, "utf8");
if (
  source.includes('version: "' + version + '"') ||
  source.includes("version: '" + version + "'") ||
  source.includes('"version": "' + version + '"') ||
  source.includes("\"version\": '" + version + "'")
) {
  fail("version " + version + " already exists in data/releases.ts");
}

const firstEntry = source.match(
  /version\s*:\s*["'][^"']+["'][\s\S]*?date\s*:\s*["'](\d{4}-\d{2}-\d{2})["']/,
);
if (firstEntry && entry.date < firstEntry[1]) {
  fail(
    "release date " +
      entry.date +
      " is older than the current newest entry " +
      firstEntry[1],
  );
}

const insertionPoint = /export const releases: Release\[\] = \[\r?\n/;
if (!insertionPoint.test(source)) {
  fail("could not find the releases array insertion point");
}

const formattedEntry = JSON.stringify(entry, null, 2)
  .split("\n")
  .map((line) => "  " + line)
  .join("\n");

const updated = source.replace(
  insertionPoint,
  (match) => match + formattedEntry + ",\r\n",
);
fs.writeFileSync(releasePath, updated, "utf8");
console.log("Inserted release " + tag + " (" + entry.status + ") into data/releases.ts");
