// Points git at .githooks (pre-commit secret scan). No-op outside a git checkout (e.g. Vercel builds).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

if (existsSync(".git")) {
  try {
    execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "ignore" });
  } catch {
    // git not available; skip
  }
}
