import type { PluginPolicy } from "../contract.ts";

export const policy: PluginPolicy = {
  autoFixRules: [],
  reviewRules: [
    "tests/no-test-command", "tests/no-test-evidence", "tests/no-install-command", "tests/install-failed",
    "tests/install-timeout", "tests/test-failed", "tests/test-timeout", "tests/coverage-review"
  ],
  forbiddenPaths: [
    ".git/**", ".github/**", "**/.env*", "**/node_modules/**", "**/package.json",
    "**/package-lock.json", "**/yarn.lock", "**/pnpm-lock.yaml", "**/npm-shrinkwrap.json"
  ],
  maxFilesChanged: 1,
  maxLinesChanged: 100,
  minConfidence: 0.95
};
