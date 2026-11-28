#!/usr/bin/env node
/**
 * Pre-commit secret guard. Scans STAGED content (not the working tree) and blocks the
 * commit if it finds API-key-shaped strings or a committed .env file.
 *
 *   node scripts/check-secrets.mjs          # check staged files (used by the git hook)
 *   node scripts/check-secrets.mjs --all    # check every tracked file
 *
 * Installed by `npm install` via the "prepare" script (git config core.hooksPath .githooks).
 */
import { execFileSync } from "node:child_process";

const PATTERNS = [
  { name: "Anthropic API key", re: /sk-ant-[A-Za-z0-9_-]{20,}/ },
  { name: "Telegram bot token", re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/ },
  { name: "Postgres URL with password", re: /postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/]{6,}@/ },
  // CMC Pro API keys are 32 hex chars (with or without UUID dashes). Flag them next to a key-ish word.
  {
    name: "CoinMarketCap API key",
    re: /(?:CMC|API_KEY|apiKey)["'\s:=]{1,6}(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i,
  },
  // Any bare 32-hex token in a header assignment
  { name: "API key header value", re: /X-CMC_PRO_API_KEY["'\s:]{1,6}["'][0-9a-f]{32}["']/i },
  { name: "Generic secret assignment", re: /(?:SECRET|TOKEN|PASSWORD)\s*=\s*["']?[A-Za-z0-9_\-]{24,}/ },
];

const ALLOWED_ENV_FILES = new Set([".env.example"]);
const SKIP = [/^package-lock\.json$/, /\.(png|jpg|jpeg|gif|webp|ico|mp4|woff2?)$/i, /^scripts\/check-secrets\.mjs$/];

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

const all = process.argv.includes("--all");
const files = (all ? git(["ls-files"]) : git(["diff", "--cached", "--name-only", "--diff-filter=ACMR"]))
  .split("\n")
  .map((s) => s.trim())
  .filter(Boolean);

const problems = [];
for (const file of files) {
  const base = file.split("/").pop();
  if (/^\.env(\..*)?$/.test(base) && !ALLOWED_ENV_FILES.has(base)) {
    problems.push(`${file}: .env files must never be committed`);
    continue;
  }
  if (SKIP.some((re) => re.test(file))) continue;
  let content;
  try {
    content = all ? git(["show", `HEAD:${file}`]) : git(["show", `:${file}`]);
  } catch {
    continue;
  }
  const lines = content.split("\n");
  lines.forEach((line, i) => {
    for (const { name, re } of PATTERNS) {
      if (re.test(line) && !line.includes("secret-scan:allow")) {
        problems.push(`${file}:${i + 1}: possible ${name}`);
      }
    }
  });
}

if (problems.length) {
  console.error("\n✖ Secret scan blocked this commit:\n");
  for (const p of problems) console.error("  " + p);
  console.error("\nRemove the secret (use environment variables / .env.local). If this is a false positive,");
  console.error("append the comment `secret-scan:allow` to that line.\n");
  process.exit(1);
}
console.log(`✓ secret scan: ${files.length} file(s) clean`);
