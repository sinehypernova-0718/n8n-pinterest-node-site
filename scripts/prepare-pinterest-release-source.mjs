#!/usr/bin/env node
// Phase A + B (host runner, before the AI agent): validate the trusted
// repository_dispatch event, reject duplicates, collect authoritative release
// material, and write one bounded normalized source document.
import fs from "node:fs";
import path from "node:path";
import { collectReleaseSource } from "./lib/pinterest-release.mjs";

const eventPath = process.argv[2];
const outputPath = process.argv[3];
if (!eventPath || !outputPath) {
  console.error("Usage: node scripts/prepare-pinterest-release-source.mjs <github-event.json> <source-output.json>");
  process.exit(2);
}

try {
  const event = JSON.parse(fs.readFileSync(path.resolve(eventPath), "utf8"));
  const releasesPath = path.resolve("data/releases.ts");
  const releasesSource = fs.existsSync(releasesPath) ? fs.readFileSync(releasesPath, "utf8") : "";
  const source = await collectReleaseSource({ event, releasesSource });
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.writeFileSync(path.resolve(outputPath), JSON.stringify(source, null, 2), "utf8");
  console.log(
    `Prepared release source for v${source.trusted.version}: ` +
      `notes=${source.releaseNotes.length}ch changelog=${source.changelogSection.length}ch ` +
      `prs=${source.relatedPullRequests.length} commits=${source.commits.length} ` +
      `type=${source.classification.type} missing=${source.missingSources.length}`,
  );
} catch (error) {
  console.error("Release preparation failed: " + (error?.message || String(error)));
  process.exit(1);
}
