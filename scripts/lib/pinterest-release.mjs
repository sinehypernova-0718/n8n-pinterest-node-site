import path from "node:path";

// Shared deterministic logic for the Pinterest release automation pipeline.
// Used by prepare-pinterest-release-source.mjs, deliver-pinterest-release.mjs,
// open-pinterest-release-pr.mjs, and the unit tests.

export const SOURCE_REPOSITORY = "sinehypernova-0718/n8n-nodes-pinterest";
export const DISPATCH_ACTION = "pinterest_release_published";
export const SOURCE_SCHEMA = "pinterest-release-source/v1";
export const SOURCE_DOC_FILENAME = "pinterest-release-source.json";
export const SOURCE_DOC_AGENT_PATH = "/tmp/gh-aw/agent/" + SOURCE_DOC_FILENAME;
export const SOURCE_DOC_SAFE_OUTPUT_RELATIVE_PATH = "agent/" + SOURCE_DOC_FILENAME;

export const MAX_SECTION_CHARS = 6000;
export const MAX_SOURCE_DOC_CHARS = 18000;
export const MAX_PRS = 8;
export const MAX_COMMITS = 10;
export const MAX_PR_LOOKUPS = 8;
export const MAX_TITLE_CHARS = 100;
export const MAX_SUMMARY_CHARS = 300;
export const MAX_HIGHLIGHT_CHARS = 300;
export const MAX_HIGHLIGHTS = 6;
export const MIN_HIGHLIGHTS = 2;
export const MAX_TAGS = 6;
export const MIN_TAGS = 2;
export const MAX_DESCRIPTION_CHARS = 2000;
export const MAX_ENTRY_JSON_CHARS = 8000;

export const SUPPORTED_TYPES = [
  "initial",
  "feature",
  "improvement",
  "maintenance",
  "security",
  "breaking",
];

// Deterministic release classification rules (Phase B preprocessing).
// The release type is derived from the trusted release metadata before the
// agent runs, so the agent never deliberates about it. Rules are evaluated in
// priority order: initial > breaking > security > feature > improvement >
// maintenance > fallback.
export const INITIAL_RELEASE_VERSIONS = ["0.1.0"];
export const FEATURE_CONVENTIONAL_TYPES = ["feat"];
export const IMPROVEMENT_CONVENTIONAL_TYPES = ["fix", "perf", "refactor"];
export const MAINTENANCE_CONVENTIONAL_TYPES = ["chore", "ci", "docs", "build", "test", "style", "deps"];
export const SECURITY_CONVENTIONAL_TYPES = ["security", "sec"];
// A conventional scope that describes repository plumbing marks the change as
// maintenance even when the type would otherwise be feat or fix (e.g. fix(ci)).
export const MAINTENANCE_CONVENTIONAL_SCOPES = ["chore", "ci", "build", "deps", "release", "repo", "docs", "test"];
export const FALLBACK_RELEASE_TYPE = "improvement";
export const BREAKING_CHANGE_RE = /\bBREAKING[ -]CHANGE\b/i;
export const MAX_CLASSIFICATION_TITLES = 100;
export const ENTRY_KEYS = [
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
];

export class ReleaseAutomationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ReleaseAutomationError";
  }
}

function fail(message) {
  throw new ReleaseAutomationError(message);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function expectedReleaseUrl(tag) {
  return `https://github.com/${SOURCE_REPOSITORY}/releases/tag/${tag}`;
}

export function expectedNpmUrl(version) {
  return `https://www.npmjs.com/package/@sinehypernova-0718/n8n-nodes-pinterest/v/${version}`;
}

export function isValidCalendarDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + "T00:00:00.000Z");
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function extractExistingVersions(releasesSource) {
  const versions = new Set();
  const re = /version\s*:\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(String(releasesSource || ""))) !== null) {
    versions.add(m[1]);
  }
  return versions;
}

export function validateDispatchEvent(event, { releasesSource } = {}) {
  if (!isPlainObject(event)) fail("expected the GitHub dispatch event JSON object");
  if (event.action !== DISPATCH_ACTION)
    fail("unexpected dispatch action: " + JSON.stringify(event.action));
  const payload = event.client_payload;
  if (!isPlainObject(payload)) fail("missing client_payload in the dispatch event");
  if (payload.source_repository !== SOURCE_REPOSITORY)
    fail("unexpected dispatch source repository: " + JSON.stringify(payload.source_repository));

  const tag = payload.tag_name;
  if (typeof tag !== "string" || !/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag))
    fail("dispatch payload tag_name is invalid: " + JSON.stringify(tag));

  if (typeof payload.prerelease !== "boolean")
    fail("dispatch payload prerelease must be a boolean (true or false); it is never defaulted");

  const publishedAt = payload.published_at;
  if (
    typeof publishedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(publishedAt)
  )
    fail("dispatch payload published_at must be a UTC ISO-8601 timestamp");
  const date = publishedAt.slice(0, 10);
  if (!isValidCalendarDate(date)) fail("dispatch payload published_at is not a valid date");

  const expectedUrl = expectedReleaseUrl(tag);
  if (typeof payload.release_url !== "string" || !payload.release_url)
    fail("dispatch payload release_url is missing");
  if (payload.release_url !== expectedUrl)
    fail("dispatch payload release_url is not the canonical release URL for " + tag);

  if (typeof payload.release_body !== "string")
    fail("missing release metadata: release_body must be a string");
  if (typeof payload.changelog_section !== "string")
    fail("missing release metadata: changelog_section must be a string");

  const version = tag.slice(1);
  if (releasesSource !== undefined) {
    const existing = extractExistingVersions(releasesSource);
    if (existing.has(version)) fail("version " + version + " already exists in data/releases.ts");
  }

  return {
    version,
    tag,
    date,
    publishedAt,
    prerelease: payload.prerelease,
    status: payload.prerelease ? "prerelease" : "published",
    releaseUrl: expectedUrl,
    npmUrl: expectedNpmUrl(version),
    sourceRepository: SOURCE_REPOSITORY,
    releaseBody: payload.release_body,
    changelogSection: payload.changelog_section,
  };
}

export function parseChangelogSection(changelogText, tag) {
  const lines = String(changelogText || "").split(/\r?\n/);
  const startPrefix = `## [${tag}]`;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith(startPrefix)) {
      let end = i + 1;
      while (end < lines.length && !/^##\s/.test(lines[end])) end++;
      return lines.slice(i, end).join("\n").trim();
    }
  }
  return "";
}

export function truncateText(text, maxChars) {
  const value = String(text || "");
  if (value.length <= maxChars) return { text: value, truncated: false };
  return { text: value.slice(0, maxChars) + "\n[... truncated ...]", truncated: true };
}

function firstLine(value) {
  return String(value || "").split(/\r?\n/)[0].trim();
}

function createGitHubClient(fetchImpl, token) {
  const base = "https://api.github.com";
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "n8n-pinterest-site-release-automation",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return {
    async getJson(path) {
      const response = await fetchImpl(base + path, { headers });
      if (!response.ok) throw new ReleaseAutomationError(`GitHub API ${path} failed with HTTP ${response.status}`);
      const text = await response.text();
      return JSON.parse(text);
    },
    async getText(path) {
      const response = await fetchImpl(base + path, {
        headers: { ...headers, Accept: "application/vnd.github.raw" },
      });
      if (!response.ok) throw new ReleaseAutomationError(`GitHub API ${path} failed with HTTP ${response.status}`);
      return response.text();
    },
  };
}

function cleanChangeTitle(raw) {
  let text = String(raw || "").trim();
  text = text.replace(/\s+by\s+@[A-Za-z0-9-]+\s+in\s+https?:\/\/\S+\s*$/i, "");
  text = text.replace(/\s*\[\s*`?#\d+`?\s*\]\([^)]*\)\s*$/g, "");
  text = text.replace(/\s*\[`?[0-9a-f]{7,40}`?\]\([^)]*\)\s*$/i, "");
  text = text.replace(/\s+\(#\d+\)\s*$/, "");
  return text.trim();
}

function collectBulletChangeTitles(text) {
  const titles = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = /^\s*[-*]\s+(.+)$/.exec(line);
    if (!match) continue;
    const cleaned = cleanChangeTitle(match[1]);
    if (cleaned) titles.push(cleaned);
  }
  return titles;
}

const CONVENTIONAL_TITLE_RE = /^([a-zA-Z][a-zA-Z0-9-]*)(?:\(([^)]+)\))?(!)?:\s+\S/;

function parseConventionalTitle(title) {
  const match = CONVENTIONAL_TITLE_RE.exec(String(title || "").trim());
  if (!match) return null;
  return { type: match[1].toLowerCase(), scope: (match[2] || "").toLowerCase(), breaking: Boolean(match[3]) };
}

export function collectReleaseChangeTitles({
  releaseNotes = "",
  changelogSection = "",
  relatedPullRequests = [],
  commits = [],
} = {}) {
  const titles = [
    ...collectBulletChangeTitles(releaseNotes),
    ...collectBulletChangeTitles(changelogSection),
  ];
  for (const pr of Array.isArray(relatedPullRequests) ? relatedPullRequests : []) {
    if (isPlainObject(pr) && typeof pr.title === "string" && pr.title.trim()) titles.push(cleanChangeTitle(pr.title));
  }
  for (const commit of Array.isArray(commits) ? commits : []) {
    if (isPlainObject(commit) && typeof commit.title === "string" && commit.title.trim()) {
      titles.push(cleanChangeTitle(commit.title));
    }
  }
  const seen = new Set();
  const unique = [];
  for (const title of titles) {
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(title);
    if (unique.length >= MAX_CLASSIFICATION_TITLES) break;
  }
  return unique;
}

// Deterministic classification from trusted release metadata and the project's
// conventional change-title conventions:
// - initial: the first release version (0.1.0)
// - breaking: any conventional "!" marker or a BREAKING CHANGE notice
// - security: security type/scope, CVE, vulnerability, or security fix reference
// - feature: at least one conventional "feat" change (non-maintenance scope)
// - improvement: only fix/perf/refactor changes (non-maintenance scope)
// - maintenance: only chore/ci/docs/build/test/style/deps changes or maintenance scopes
// - fallback: improvement when no conventional change title is present
export function classifyReleaseType({
  version = "",
  releaseNotes = "",
  changelogSection = "",
  relatedPullRequests = [],
  commits = [],
} = {}) {
  const normalizedVersion = String(version || "").trim().replace(/^v/i, "");
  if (INITIAL_RELEASE_VERSIONS.includes(normalizedVersion)) {
    return { type: "initial", rule: "first-release-version", signals: ["version:" + normalizedVersion] };
  }
  const notes = String(releaseNotes || "");
  const changelog = String(changelogSection || "");
  const titles = collectReleaseChangeTitles({
    releaseNotes: notes,
    changelogSection: changelog,
    relatedPullRequests,
    commits,
  });
  const parsed = titles
    .map((title) => parseConventionalTitle(title))
    .filter(Boolean);
  const fullText = [notes, changelog, ...titles].join("\n");

  const breakingSignals = new Set();
  if (parsed.some((entry) => entry.breaking)) breakingSignals.add("conventional-breaking-marker");
  if (BREAKING_CHANGE_RE.test(fullText)) breakingSignals.add("breaking-change-notice");
  // Commit messages are reduced to their first line in the source document, so
  // a conventional-commit BREAKING CHANGE footer is carried as an explicit flag.
  if ((Array.isArray(commits) ? commits : []).some((commit) => commit?.breaking === true)) {
    breakingSignals.add("commit-breaking-change-footer");
  }
  if (breakingSignals.size > 0) {
    return { type: "breaking", rule: "breaking-change-marker", signals: [...breakingSignals].sort() };
  }

  const securitySignals = new Set();
  for (const { type, scope } of parsed) {
    if (SECURITY_CONVENTIONAL_TYPES.includes(type)) securitySignals.add("type:" + type);
    if (SECURITY_CONVENTIONAL_TYPES.includes(scope)) securitySignals.add("scope:" + scope);
  }
  if (/\bCVE-\d{4}-\d{4,}\b/i.test(fullText)) securitySignals.add("cve-reference");
  if (/\bvulnerabilit(?:y|ies)\b/i.test(fullText)) securitySignals.add("vulnerability-reference");
  if (/\bsecurity (?:fix|fixes|issue|issues|advisory|hardening|patch)\b/i.test(fullText)) {
    securitySignals.add("security-fix-reference");
  }
  if (securitySignals.size > 0) {
    return { type: "security", rule: "security-signal", signals: [...securitySignals].sort() };
  }

  const featureSignals = new Set();
  const improvementSignals = new Set();
  const maintenanceSignals = new Set();
  for (const { type, scope } of parsed) {
    if (scope && MAINTENANCE_CONVENTIONAL_SCOPES.includes(scope)) {
      maintenanceSignals.add("scope:" + scope);
      continue;
    }
    if (FEATURE_CONVENTIONAL_TYPES.includes(type)) featureSignals.add("type:" + type);
    else if (IMPROVEMENT_CONVENTIONAL_TYPES.includes(type)) improvementSignals.add("type:" + type);
    else if (MAINTENANCE_CONVENTIONAL_TYPES.includes(type)) maintenanceSignals.add("type:" + type);
  }
  if (featureSignals.size > 0) {
    return { type: "feature", rule: "conventional-feature", signals: [...featureSignals].sort() };
  }
  if (improvementSignals.size > 0) {
    return { type: "improvement", rule: "conventional-improvement", signals: [...improvementSignals].sort() };
  }
  if (maintenanceSignals.size > 0) {
    return { type: "maintenance", rule: "conventional-maintenance", signals: [...maintenanceSignals].sort() };
  }
  return { type: FALLBACK_RELEASE_TYPE, rule: "fallback-no-conventional-signal", signals: [] };
}

function buildNormalizedSource({
  context,
  releaseNotes,
  changelogSection,
  relatedPullRequests = [],
  commits = [],
  missingSources = [],
}) {
  const notes = truncateText(releaseNotes, MAX_SECTION_CHARS);
  const changelog = truncateText(changelogSection, MAX_SECTION_CHARS);
  if (!notes.text.trim() && !changelog.text.trim()) {
    fail("insufficient source material: release notes and changelog section are both empty");
  }
  const boundedPullRequests = relatedPullRequests.slice(0, MAX_PRS);
  const boundedCommits = commits.slice(0, MAX_COMMITS);
  const classification = classifyReleaseType({
    version: context.version,
    releaseNotes: notes.text,
    changelogSection: changelog.text,
    relatedPullRequests: boundedPullRequests,
    commits: boundedCommits,
  });
  const doc = {
    schema: SOURCE_SCHEMA,
    classification,
    trusted: {
      version: context.version,
      tag: context.tag,
      date: context.date,
      publishedAt: context.publishedAt,
      prerelease: context.prerelease,
      status: context.status,
      releaseUrl: context.releaseUrl,
      npmUrl: context.npmUrl,
      sourceRepository: context.sourceRepository,
    },
    releaseNotes: notes.text,
    changelogSection: changelog.text,
    relatedPullRequests: boundedPullRequests,
    commits: boundedCommits,
    missingSources,
    truncated: { releaseNotes: notes.truncated, changelogSection: changelog.truncated },
  };
  if (JSON.stringify(doc).length > MAX_SOURCE_DOC_CHARS) {
    fail("normalized source document exceeds the size limit of " + MAX_SOURCE_DOC_CHARS + " characters");
  }
  return doc;
}

// Deterministic Phase B: collect authoritative release material from the GitHub
// API and normalize it into one small document. Fails closed when the release
// metadata is missing or conflicts with the trusted dispatch event, or when no
// release notes or changelog material is available at all.
export async function collectReleaseSource({
  event,
  releasesSource,
  fetchImpl = globalThis.fetch,
  token = process.env.GITHUB_TOKEN,
}) {
  const context = validateDispatchEvent(event, { releasesSource });
  const client = createGitHubClient(fetchImpl, token);
  const missingSources = [];

  let release;
  try {
    release = await client.getJson(`/repos/${SOURCE_REPOSITORY}/releases/tags/${context.tag}`);
  } catch (error) {
    fail("missing release metadata: " + error.message);
  }
  if (!isPlainObject(release)) fail("missing release metadata: empty release response");
  if (release.draft === true) fail("release metadata is a draft release");
  if (release.tag_name !== context.tag) fail("release metadata tag_name conflicts with the dispatch event");
  if (release.html_url !== context.releaseUrl) fail("release metadata html_url conflicts with the dispatch event");
  if (release.published_at !== context.publishedAt)
    fail("release metadata published_at conflicts with the dispatch event");
  if (release.prerelease !== context.prerelease)
    fail("release metadata prerelease conflicts with the dispatch event");
  const releaseNotes = typeof release.body === "string" ? release.body : "";

  let changelogSection = "";
  try {
    const changelogText = await client.getText(
      `/repos/${SOURCE_REPOSITORY}/contents/CHANGELOG.md?ref=${encodeURIComponent(context.tag)}`,
    );
    changelogSection = parseChangelogSection(changelogText, context.tag);
    if (!changelogSection) missingSources.push("changelogSection:missingFromTaggedChangelog");
  } catch {
    missingSources.push("changelogSection:fetchFailed");
  }
  if (!changelogSection && context.changelogSection.trim()) {
    changelogSection = context.changelogSection;
  }

  let commits = [];
  let relatedPullRequests = [];
  try {
    const releases = await client.getJson(`/repos/${SOURCE_REPOSITORY}/releases?per_page=30`);
    const previous = (Array.isArray(releases) ? releases : [])
      .filter(
        (r) =>
          isPlainObject(r) &&
          r.draft !== true &&
          typeof r.tag_name === "string" &&
          r.tag_name !== context.tag &&
          typeof r.published_at === "string" &&
          r.published_at < context.publishedAt,
      )
      .sort((a, b) => (a.published_at < b.published_at ? 1 : -1))[0];
    if (!previous) {
      missingSources.push("compare:previousReleaseUnavailable");
    } else {
      const compare = await client.getJson(
        `/repos/${SOURCE_REPOSITORY}/compare/${encodeURIComponent(previous.tag_name)}...${encodeURIComponent(context.tag)}`,
      );
      const rawCommits = Array.isArray(compare?.commits) ? compare.commits : [];
      commits = rawCommits.slice(0, MAX_COMMITS).map((c) => {
        const message = String(c?.commit?.message || "");
        const entry = {
          sha: String(c.sha || "").slice(0, 12),
          title: truncateText(firstLine(message), 200).text,
        };
        // Source documents keep only the commit title; preserve a breaking
        // change footer signal from the full commit message for classification.
        if (BREAKING_CHANGE_RE.test(message)) entry.breaking = true;
        return entry;
      });
      const seen = new Set();
      for (const c of rawCommits.slice(0, MAX_PR_LOOKUPS)) {
        if (relatedPullRequests.length >= MAX_PRS) break;
        if (!c?.sha) continue;
        try {
          const prs = await client.getJson(`/repos/${SOURCE_REPOSITORY}/commits/${c.sha}/pulls`);
          for (const pr of Array.isArray(prs) ? prs : []) {
            if (relatedPullRequests.length >= MAX_PRS) break;
            if (!isPlainObject(pr) || typeof pr.number !== "number" || seen.has(pr.number)) continue;
            seen.add(pr.number);
            relatedPullRequests.push({
              number: pr.number,
              title: truncateText(firstLine(pr.title), 200).text,
              url: typeof pr.html_url === "string" ? pr.html_url : "",
            });
          }
        } catch {
          if (!missingSources.includes("pullRequests:lookupFailed")) {
            missingSources.push("pullRequests:lookupFailed");
          }
        }
      }
    }
  } catch {
    missingSources.push("compare:fetchFailed");
  }

  return buildNormalizedSource({
    context,
    releaseNotes,
    changelogSection,
    relatedPullRequests,
    commits,
    missingSources,
  });
}

export function resolveSourceDocPath(agentOutputPath, explicitSourcePath) {
  if (typeof explicitSourcePath === "string" && explicitSourcePath.trim()) {
    return path.resolve(explicitSourcePath);
  }
  return path.join(path.dirname(path.resolve(agentOutputPath)), "agent", SOURCE_DOC_FILENAME);
}

// The normalized source document is an artifact produced deterministically
// before the agent runs and carried into the safe-output job. Treat it as
// required and verify it still matches the trusted dispatch event before using
// it for reference validation.
export function validateNormalizedSource(doc, context) {
  if (!isPlainObject(doc)) fail("invalid release source artifact: expected one JSON object");
  if (doc.schema !== SOURCE_SCHEMA)
    fail("invalid release source artifact: unexpected schema " + JSON.stringify(doc.schema));
  const trusted = doc.trusted;
  if (!isPlainObject(trusted)) fail("invalid release source artifact: missing trusted metadata");
  const expected = {
    version: context.version,
    tag: context.tag,
    date: context.date,
    publishedAt: context.publishedAt,
    prerelease: context.prerelease,
    status: context.status,
    releaseUrl: context.releaseUrl,
    npmUrl: context.npmUrl,
    sourceRepository: context.sourceRepository,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (trusted[key] !== value)
      fail(`release source artifact ${key} does not match the trusted dispatch event`);
  }
  if (typeof doc.releaseNotes !== "string" || typeof doc.changelogSection !== "string")
    fail("invalid release source artifact: release notes and changelog section must be strings");
  if (!doc.releaseNotes.trim() && !doc.changelogSection.trim())
    fail("invalid release source artifact: no release notes or changelog section");
  if (!Array.isArray(doc.relatedPullRequests) || !Array.isArray(doc.commits))
    fail("invalid release source artifact: related pull requests and commits must be arrays");
  const classification = doc.classification;
  if (!isPlainObject(classification) || !SUPPORTED_TYPES.includes(classification.type))
    fail("invalid release source artifact: missing or invalid deterministic classification");
  const recomputed = classifyReleaseType({
    version: trusted.version,
    releaseNotes: doc.releaseNotes,
    changelogSection: doc.changelogSection,
    relatedPullRequests: doc.relatedPullRequests,
    commits: doc.commits,
  });
  if (classification.type !== recomputed.type)
    fail(
      `invalid release source artifact: classification "${classification.type}" does not match the deterministic classification "${recomputed.type}"`,
    );
  return doc;
}

export function isReviewerRequested(prInfo, reviewer) {
  const wanted = String(reviewer || "").toLowerCase();
  if (!isPlainObject(prInfo) || !Array.isArray(prInfo.reviewRequests)) return false;
  return prInfo.reviewRequests.some((entry) => {
    const login = typeof entry === "string" ? entry : entry?.login;
    return String(login || "").toLowerCase() === wanted;
  });
}

// Exported for deterministic fixture tests of normalization/bounds without GitHub.
export function normalizeReleaseSourceForTest(input) {
  return buildNormalizedSource(input);
}

function ensureSingleLine(value) {
  return typeof value === "string" && !/[\r\n]/.test(value) && !/[\u0000-\u001f\u007f]/.test(value);
}

// Strip Markdown inline-code delimiters only when they wrap the package
// segment of an npm version URL; the normalized URL must still match the
// trusted canonical URL exactly.
function normalizeNpmUrlBackticks(value) {
  if (typeof value !== "string") return value;
  const match = /^(https:\/\/www\.npmjs\.com\/package\/)`([^`]+)`(\/v\/[^/`]+)$/.exec(value);
  return match ? `${match[1]}${match[2]}${match[3]}` : value;
}

export function validateReleaseEntry(rawEntry, context, {
  sourceText = "",
  relatedPullRequestNumbers = [],
  expectedType = "",
} = {}) {
  if (!isPlainObject(rawEntry)) fail("expected one JSON object for the release entry");
  const keys = Object.keys(rawEntry);
  for (const key of keys) {
    if (!ENTRY_KEYS.includes(key)) fail("unexpected field: " + key);
  }
  for (const key of ENTRY_KEYS) {
    if (!(key in rawEntry)) fail("missing required field: " + key);
  }

  const entry = rawEntry;
  if (typeof entry.version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(entry.version))
    fail("version must be SemVer without leading v");
  if (entry.version !== context.version)
    fail(`version mismatch: entry ${entry.version} does not equal trusted version ${context.version}`);
  if (!isValidCalendarDate(entry.date)) fail("date must be a valid YYYY-MM-DD calendar date");
  if (entry.date !== context.date)
    fail(`date mismatch: entry ${entry.date} does not equal trusted date ${context.date}`);
  if (entry.githubReleaseUrl !== context.releaseUrl)
    fail("githubReleaseUrl mismatch: entry does not equal the canonical release URL");
  const npmUrl = normalizeNpmUrlBackticks(entry.npmUrl);
  if (npmUrl !== context.npmUrl) fail("npmUrl mismatch: entry does not equal the expected npm version URL");
  if (!["published", "prerelease"].includes(entry.status)) fail("unsupported release status: " + entry.status);
  if (entry.status !== context.status)
    fail(`status mismatch: entry ${entry.status} conflicts with trusted prerelease ${context.prerelease}`);
  if (typeof entry.type !== "string" || !SUPPORTED_TYPES.includes(entry.type))
    fail("unsupported release type: " + JSON.stringify(entry.type));
  if (expectedType && entry.type !== expectedType)
    fail(`type mismatch: entry ${JSON.stringify(entry.type)} does not equal the deterministic classification ${JSON.stringify(expectedType)}`);

  if (typeof entry.title !== "string" || !ensureSingleLine(entry.title) || !entry.title.trim())
    fail("title must be a non-empty single-line string");
  if (entry.title.length > MAX_TITLE_CHARS)
    fail(`title exceeds ${MAX_TITLE_CHARS} characters`);
  if (typeof entry.summary !== "string" || !ensureSingleLine(entry.summary) || !entry.summary.trim())
    fail("summary must be a non-empty single-line string");
  if (entry.summary.length > MAX_SUMMARY_CHARS)
    fail(`summary exceeds ${MAX_SUMMARY_CHARS} characters`);

  if (!Array.isArray(entry.highlights) || entry.highlights.length < MIN_HIGHLIGHTS || entry.highlights.length > MAX_HIGHLIGHTS)
    fail(`highlights must contain ${MIN_HIGHLIGHTS}-${MAX_HIGHLIGHTS} items`);
  for (const item of entry.highlights) {
    if (typeof item !== "string" || !ensureSingleLine(item) || !item.trim())
      fail("each highlight must be a non-empty single-line string");
    if (item.length > MAX_HIGHLIGHT_CHARS)
      fail(`each highlight must be at most ${MAX_HIGHLIGHT_CHARS} characters`);
  }

  if (!Array.isArray(entry.tags) || entry.tags.length < MIN_TAGS || entry.tags.length > MAX_TAGS)
    fail(`tags must contain ${MIN_TAGS}-${MAX_TAGS} items`);
  for (const tag of entry.tags) {
    if (typeof tag !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag))
      fail("tags must be lowercase kebab-case strings: " + JSON.stringify(tag));
  }

  const descriptionLength =
    entry.title.length + entry.summary.length + entry.highlights.reduce((n, h) => n + h.length, 0);
  if (descriptionLength > MAX_DESCRIPTION_CHARS)
    fail(`description is oversized: ${descriptionLength} characters exceeds ${MAX_DESCRIPTION_CHARS}`);

  const text = [entry.title, entry.summary, ...entry.highlights].join("\n");
  const source = String(sourceText || "");
  const prSet = new Set(relatedPullRequestNumbers);

  for (const match of text.match(/https?:\/\/[^\s"'<>)\]]+/g) || []) {
    const url = match.replace(/[.,;:!?]+$/, "");
    if (url !== context.releaseUrl && url !== context.npmUrl && !source.includes(url))
      fail("unsupported reference: URL not present in trusted source material: " + url);
  }
  for (const match of text.matchAll(/(?:^|[^A-Za-z0-9])#(\d+)\b/g)) {
    const n = Number(match[1]);
    if (!prSet.has(n) && !source.includes("#" + n)) fail("unsupported reference: PR #" + n);
  }
  for (const match of text.match(/\bv?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/g) || []) {
    const bare = match.replace(/^v/, "");
    if (bare !== context.version && !source.includes(match))
      fail("unsupported reference: version " + match);
  }

  return {
    version: entry.version,
    date: entry.date,
    title: entry.title.trim(),
    summary: entry.summary.trim(),
    type: entry.type,
    highlights: entry.highlights.map((h) => h.trim()),
    githubReleaseUrl: entry.githubReleaseUrl,
    npmUrl,
    tags: entry.tags,
    status: entry.status,
  };
}

export function extractEntryFromAgentOutput(agentOutput, context, options = {}) {
  if (!isPlainObject(agentOutput) || !Array.isArray(agentOutput.items))
    fail("invalid agent output: expected an object with an items array");
  const matches = agentOutput.items.filter(
    (item) => isPlainObject(item) && item.type === "submit_release_entry",
  );
  if (matches.length !== 1)
    fail("invalid agent output: expected exactly one submit_release_entry item, found " + matches.length);
  const raw = matches[0].entry;
  if (typeof raw !== "string" || !raw.trim()) fail("invalid agent output: entry must be a JSON string");
  if (raw.length > MAX_ENTRY_JSON_CHARS)
    fail("invalid agent output: entry JSON string exceeds " + MAX_ENTRY_JSON_CHARS + " characters");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    fail("invalid agent output: entry is not valid JSON: " + error.message);
  }
  return validateReleaseEntry(parsed, context, options);
}
