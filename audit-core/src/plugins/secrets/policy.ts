import type { PluginPolicy } from "../contract.ts";

export const secretRules = {
  assignment: "secrets/credential-assignment",
  token: "secrets/access-token",
  privateKey: "secrets/private-key",
  incomplete: "secrets/incomplete-scan"
} as const;

export const secretsPolicy: PluginPolicy = {
  autoFixRules: [],
  reviewRules: Object.values(secretRules),
  forbiddenPaths: ["**"],
  maxFilesChanged: 0,
  maxLinesChanged: 0,
  minConfidence: 1
};
