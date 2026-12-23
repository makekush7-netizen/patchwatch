# NightShift Audit Core v2

Nine-scope audit package for an Omega/Tirion orchestrator. This release consolidates the team's existing plugins, keeps the shared v0.1.0 contract byte-for-byte unchanged, and adds an agent-facing audit/receipt layer. **This is an audit subsystem, not an autonomous merge or deployment system.** No release gate passes based on this report.

## Install and verify

Node 22.18+ and Python 3.11+ are required. Git is recommended for history. The npm lockfile pins exact package versions and integrity hashes; clean npm ci was verified from a populated offline cache. On a connected machine:

```powershell
npm ci --ignore-scripts
npm run check
npm test
npm run audit -- C:\path\to\repo --list-tasks
npm run audit -- C:\path\to\repo
```

Scanner-only is the default. The stand-alone scanner never installs target project dependencies, executes project scripts, or sends dependency metadata to a registry unless explicitly opted in.

For an owned and trusted local repository only, approve exact task IDs discovered by --list-tasks:

```powershell
npm run audit -- C:\path\to\repo --trusted-local --approve 'frontend:build' --approve '.:test:combat'
```

Runs use fresh disposable copies, exclude common credential files, omit npm pre/post lifecycle scripts, and reuse copied installed dependencies. Report mode is installed-copy, NOT clean-isolated. This is **not** an OS security boundary. For unknown/untrusted repos, use an externally confined container/VM runner, no host credentials, controlled filesystem and network, and clean lockfile installs. Never configure unattended trusted-local execution for arbitrary repos.

## Agent integration

```ts
import { audit, inventory, plugins } from "./src/audit/index.ts";

const discovered = await inventory(repo);
const report = await audit(repo, {
  workDir: isolatedScratchOutsideRepo,
  approvedTasks: approvedTaskIds,
  runner: myIsolatedRunner, // implements run(task, repo, workDir, signal)
  sonar: mySonarClient,     // optional contract-compatible findings adapter
  allowRegistry: false,   // explicit opt-in only
  signal: abortController.signal
});
```

Use audit() as the read-only audit stage in Omega. Preserve the returned report and each scope receipt in the run journal. Each scope has status completed / partial / blocked / failed / not-applicable, findings, limitations, tool calls, and duration. Targets may contain multiple packages; commands are discovered, not guessed. Execution receipts identify approved task id, outcome, duration, exit code, mode, and optional build artifacts. A passed receipt without a valid zero exit code is rejected. An audit never claims the release gate is verified and never declares automatic fixes eligible. Plugin finding.fixable remains a detector hint, not permission to act. The original plugin plan()/verify() hooks remain available to a shared, locked Fixer gate.

Use the new unified audit interface instead of old independent runners. Per-scope CLI wrappers are scan-only and return the corresponding receipt.

## External toolchain

| Tool | Required for | Status on Kush's machine |
|---|---|---|
| TypeScript compiler API | JS/TS local static detection | Tested |
| Python AST | Python local static detection | Tested |
| Git | Local history | Tested on Chronicler |
| Semgrep CE CLI | Expanded static security/code coverage | Not installed; adapter exists |
| Gitleaks v8 CLI | Credential pattern/history coverage | Not installed; adapter exists |
| OSV-Scanner v2 CLI | Non-npm lockfile advisories | Not installed; adapter exists |
| npm audit | npm advisory results | Registry access blocked here |
| SonarQube Cloud | Sonar findings and the eventual shared quality gate | Network/config unavailable here |

Install the external tools on the **team runner** using their official installation instructions:
- https://semgrep.dev/docs/getting-started/
- https://github.com/gitleaks/gitleaks
- https://google.github.io/osv-scanner/usage/
- https://docs.sonarsource.com/sonarqube-cloud/

Semgrep uses the bundled local rules, no auto-config downloads and no metrics. Rule metadata must identify nightshift_scope. Gitleaks uses redacted JSON and a trusted default-extending config. npm/OSV advisory lookup requires --allow-registry or allowRegistry:true because dependency metadata may be sent to the provider; do not enable it for confidential repositories without authorization. External tool outputs are normalized; raw scanner evidence is not copied to receipts. Gitleaks and OSV parsers were tested using synthetic JSON, not live CLI executions.

## Verified on Chronicler

- Repo project discovery: 2 Node package roots, 2 build scripts, 4 named test scripts, plus Python source.
- Approved frontend build passed with copied installed dependencies. 6 JS artifacts measured; 2 >500 KB.
- Approved combat script passed 10 actions.
- Secret candidates reduced from 9 to 3 after filtering image-asset token names. Ignored .env classified separately from tracked exposure. Genuine credentials still require human verification.
- 2 lockfiles inventoried, 413 npm lock entries; advisory results not available.
- 30 review candidates total; no automatic repairs attempted.
- Git HEAD/status unchanged. This is a Git-state check, not a full filesystem integrity proof.
- Strict compiler check and 7 regression tests passed; clean npm ci from cached package archives passed.

## Remaining work / ownership

The existing three team packages supplied initial plugin logic. Codex integrated and modified it in this copy. Tirion could not launch because of Windows permission restrictions; disclose tool use in hackathon README and review/implement shared core with Tirion. This package does not claim a working Omega workflow, crash-recovery test, live Sonar exact-commit gate, six-hour unattended execution, universal language support, or complete vulnerability coverage. Those are mandatory team integration milestones. Scope findings remain candidates; verify suspicious auth, validation, credential and perf patterns. Python and other languages have narrower depth than JS/TS.
