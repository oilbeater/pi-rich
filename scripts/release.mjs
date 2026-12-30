#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const PACKAGE_JSON = path.join(ROOT, "package.json");
const CHANGELOG_MD = path.join(ROOT, "CHANGELOG.md");

const USAGE = `Usage: npm run release -- <patch|minor|major|x.y.z> [options]

Options:
  --dry-run        Run checks and preview release without making changes
  --tag <tag>      npm dist-tag (default: latest, or next for prereleases)
  --otp <code>     npm one-time password for 2FA
  --allow-branch   Allow releasing from a branch other than main
  --no-github      Skip creating a GitHub release via gh
  -y, --yes        Skip confirmation prompt
  -h, --help       Show this help message`;

function fail(message) {
  console.error(`\nError: ${message}`);
  process.exit(1);
}

function capture(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trim();
}

function tryCapture(cmd, args) {
  try {
    return capture(cmd, args);
  } catch {
    return null;
  }
}

function run(cmd, args) {
  const result = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
  if (result.error) {
    fail(`Failed to run ${cmd}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function parseArgs(argv) {
  const opts = {
    bump: null,
    dryRun: false,
    tag: null,
    otp: null,
    allowBranch: false,
    noGithub: false,
    yes: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--allow-branch") {
      opts.allowBranch = true;
    } else if (arg === "--no-github") {
      opts.noGithub = true;
    } else if (arg === "-y" || arg === "--yes") {
      opts.yes = true;
    } else if (arg === "--tag") {
      opts.tag = argv[++i] ?? fail("--tag requires a value");
    } else if (arg === "--otp") {
      opts.otp = argv[++i] ?? fail("--otp requires a value");
    } else if (arg.startsWith("-")) {
      fail(`Unknown option: ${arg}`);
    } else if (!opts.bump) {
      opts.bump = arg;
    } else {
      fail(`Unexpected argument: ${arg}`);
    }
  }

  return opts;
}

function resolveVersion(current, bump) {
  const match = current.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) {
    fail(`Invalid current version in package.json: ${current}`);
  }
  const [major, minor, patch] = match.slice(1).map(Number);

  if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  if (bump === "major") return `${major + 1}.0.0`;

  const cleaned = bump.replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(cleaned)) {
    fail(`Invalid version or bump type: ${bump}`);
  }
  if (cleaned === current) {
    fail(`Target version ${cleaned} matches current version`);
  }
  return cleaned;
}

function extractUnreleasedNotes(changelog, nextVersion) {
  if (new RegExp(`^## \\[${nextVersion.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]`, "m").test(changelog)) {
    fail(`CHANGELOG.md already contains a section for ${nextVersion}`);
  }
  const headerMatch = changelog.match(/^## \[Unreleased\][ \t]*$/m);
  if (!headerMatch || headerMatch.index === undefined) {
    fail("CHANGELOG.md is missing an '## [Unreleased]' heading");
  }
  const bodyStart = headerMatch.index + headerMatch[0].length;
  const rest = changelog.slice(bodyStart);
  const nextSection = rest.search(/^## \[/m);
  const notes = (nextSection === -1 ? rest : rest.slice(0, nextSection)).trim();
  if (!notes) {
    fail("CHANGELOG.md has no entries under '## [Unreleased]'");
  }
  return notes;
}

function formatLocalDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function updateChangelog(changelog, nextVersion, date) {
  return changelog.replace(
    /^## \[Unreleased\][ \t]*$/m,
    `## [Unreleased]\n\n## [${nextVersion}] - ${date}`,
  );
}

async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.bump) {
    console.log(USAGE);
    process.exit(opts.help ? 0 : 1);
  }

  const pkg = JSON.parse(readFileSync(PACKAGE_JSON, "utf8"));
  const currentVersion = pkg.version;
  const nextVersion = resolveVersion(currentVersion, opts.bump);
  const tagName = `v${nextVersion}`;
  const isPrerelease = nextVersion.includes("-");
  const distTag = opts.tag ?? (isPrerelease ? "next" : "latest");
  const date = formatLocalDate();

  const branch = capture("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === "HEAD") {
    fail("Detached HEAD state. Checkout a branch before releasing.");
  }
  if (branch !== "main" && !opts.allowBranch) {
    fail(`Releases must run from 'main' (current: '${branch}'). Pass --allow-branch to override.`);
  }

  const dirty = capture("git", ["status", "--porcelain"]);
  if (dirty) {
    if (opts.dryRun) {
      console.warn("[dry-run] Warning: working tree has uncommitted changes (blocked on real release).");
    } else {
      fail("Working tree is not clean. Commit or stash changes first.");
    }
  }

  console.log("Fetching origin...");
  run("git", ["fetch", "origin", "--tags"]);

  const upstream = tryCapture("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  if (upstream) {
    const [, behind] = capture("git", ["rev-list", "--left-right", "--count", `HEAD...${upstream}`])
      .split(/\s+/)
      .map(Number);
    if (behind > 0) {
      fail(`Local branch '${branch}' is ${behind} commit(s) behind '${upstream}'. Pull or rebase first.`);
    }
  } else if (!opts.allowBranch) {
    fail(`Branch '${branch}' has no upstream configured.`);
  }

  if (tryCapture("git", ["rev-parse", "-q", "--verify", `refs/tags/${tagName}`])) {
    fail(`Git tag '${tagName}' already exists.`);
  }

  const changelog = readFileSync(CHANGELOG_MD, "utf8");
  const releaseNotes = extractUnreleasedNotes(changelog, nextVersion);

  const npmUser = tryCapture("npm", ["whoami"]);
  if (!npmUser) {
    if (opts.dryRun) {
      console.warn("[dry-run] Warning: not logged in to npm (run 'npm login' before releasing).");
    } else {
      fail("Not logged in to npm. Run 'npm login' first.");
    }
  }

  console.log("\nRunning test suite...");
  run("npm", ["test"]);

  console.log("\nPreviewing npm package contents...");
  run("npm", ["pack", "--dry-run"]);

  const hasGh = !opts.noGithub && tryCapture("gh", ["auth", "status"]) !== null;

  console.log("\nRelease summary");
  console.log(`  Package:      ${pkg.name}`);
  console.log(`  Version:      ${currentVersion} -> ${nextVersion}`);
  console.log(`  Branch:       ${branch}`);
  console.log(`  Git tag:      ${tagName}`);
  console.log(`  npm dist-tag: ${distTag}`);
  console.log(`  npm user:     ${npmUser ?? "(not logged in)"}`);
  console.log(`  GitHub rel:   ${hasGh ? "yes (via gh)" : "no"}`);
  console.log(`\nRelease notes (${date}):\n${releaseNotes}\n`);

  if (opts.dryRun) {
    console.log("[dry-run] Commands that would run:");
    console.log(`  npm version ${nextVersion} --no-git-tag-version`);
    console.log(`  update CHANGELOG.md ([Unreleased] -> [${nextVersion}] - ${date})`);
    console.log("  git add package.json package-lock.json CHANGELOG.md");
    console.log(`  git commit -m "chore: release ${tagName}"`);
    console.log(`  git tag -a ${tagName} -m "${tagName}"`);
    console.log(`  npm publish --access public --tag ${distTag}${opts.otp ? " --otp ***" : ""}`);
    console.log(`  git push origin ${branch} ${tagName}`);
    if (hasGh) {
      console.log(`  gh release create ${tagName} --title "${tagName}"${isPrerelease ? " --prerelease" : ""} --notes ...`);
    }
    return;
  }

  if (!opts.yes) {
    const ok = await confirm(`Proceed with publishing ${pkg.name}@${nextVersion}? [y/N] `);
    if (!ok) {
      console.log("Release cancelled.");
      process.exit(0);
    }
  }

  console.log(`\nBumping version to ${nextVersion}...`);
  run("npm", ["version", nextVersion, "--no-git-tag-version"]);

  writeFileSync(CHANGELOG_MD, updateChangelog(changelog, nextVersion, date));

  const filesToStage = ["package.json", "CHANGELOG.md"];
  if (existsSync(path.join(ROOT, "package-lock.json"))) {
    filesToStage.splice(1, 0, "package-lock.json");
  }

  console.log("\nCreating git commit and tag...");
  run("git", ["add", ...filesToStage]);
  run("git", ["commit", "-m", `chore: release ${tagName}`]);
  run("git", ["tag", "-a", tagName, "-m", tagName]);

  console.log("\nPublishing to npm...");
  const publishArgs = ["publish", "--access", "public", "--tag", distTag];
  if (opts.otp) {
    publishArgs.push("--otp", opts.otp);
  }
  const publishResult = spawnSync("npm", publishArgs, { cwd: ROOT, stdio: "inherit" });
  if (publishResult.error || publishResult.status !== 0) {
    console.error("\nnpm publish failed. Nothing was pushed to git.");
    console.error(`To roll back the local release commit and tag, run:\n  git tag -d ${tagName} && git reset --hard HEAD~1`);
    process.exit(publishResult.status ?? 1);
  }

  console.log("\nPushing commit and tag to origin...");
  run("git", ["push", "origin", branch, tagName]);

  if (hasGh) {
    console.log("\nCreating GitHub release...");
    const ghArgs = ["release", "create", tagName, "--title", tagName, "--notes", releaseNotes];
    if (isPrerelease) {
      ghArgs.push("--prerelease");
    }
    const ghResult = spawnSync("gh", ghArgs, { cwd: ROOT, stdio: "inherit" });
    if (ghResult.error || ghResult.status !== 0) {
      console.warn(`\nWarning: npm and git succeeded, but 'gh release create' failed. You can create the GitHub release manually.`);
    }
  }

  console.log(`\nReleased ${pkg.name}@${nextVersion} (${tagName}).`);
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
