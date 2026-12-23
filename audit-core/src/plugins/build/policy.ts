import type { PluginPolicy } from "../contract.ts";

export const policy: PluginPolicy = {
  autoFixRules: ["build/misspelled-build-script"],
  reviewRules: [
    "build/no-build-command", "build/no-install-command", "build/install-failed", "build/install-timeout",
    "build/build-failed", "build/build-timeout"
  ],
  forbiddenPaths: [
    ".git/**", ".github/**", "**/.env*", "**/node_modules/**", "**/tests/**",
    "**/*.test.*", "**/*.spec.*", "**/package-lock.json", "**/pnpm-lock.yaml",
    "**/yarn.lock", "**/npm-shrinkwrap.json"
  ],
  maxFilesChanged: 1,
  maxLinesChanged: 6,
  minConfidence: 0.95
};
