import fs from "node:fs";
import path from "node:path";

export const RELEASES_FILE = path.resolve(__dirname, "../data/releases.ts");

export function readBaselineReleases(): string {
  return fs.readFileSync(RELEASES_FILE, "utf8");
}

export function addDays(isoDate: string, days: number): string {
  const date = new Date(isoDate + "T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function newestReleaseDate(source = readBaselineReleases()): string {
  const dates = [...source.matchAll(/date\s*:\s*"(\d{4}-\d{2}-\d{2})"/g)].map((m) => m[1]);
  if (!dates.length) return "2026-01-01";
  return dates.sort().at(-1)!;
}

// Generates deterministic fixture dates that stay newer than whatever is
// currently in data/releases.ts, so the suite also passes immediately after a
// genuine release entry has been inserted by the release workflow.
export function futureReleaseDate(source = readBaselineReleases(), offsetDays = 30): string {
  return addDays(newestReleaseDate(source), offsetDays);
}
