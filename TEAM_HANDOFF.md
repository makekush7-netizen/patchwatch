# NightShift / Vibe to Production — team handoff

## Current integration checkpoint (21 December 2026)

The root package is Sachin's existing scanner, triage, guarded Tirion fixer, Sonar/GitHub adapters and Omega example. **Do not delete or replace it.** The independently verified nine-scope audit package is now available in [audit-core/](audit-core/README.md). Use its `audit()` entry point as the read-only audit stage, then adapt the root orchestration and fixer to consume the resulting contract. The two packages are deliberately isolated until the team reviews the integration.

### Run audit core
```powershell
cd audit-core
npm ci --ignore-scripts
npm run check
npm test
npm run audit -- C:\path\to\owned-repo --list-tasks
npm run audit -- C:\path\to\owned-repo
```
Scan-only is the default. Do not execute repository scripts unless they are explicitly approved and confined. For real unattended jobs, use a clean isolated runner, not the trusted-local convenience runner. See [audit-core README](audit-core/README.md).

## Next work — proposed ownership (confirm together)

| Priority | Proposed owner | Work | Acceptance test |
|---|---|---|---|
| P0 | Kush | Integrate audit() into the Omega workflow, unify status and findings schema | All nine scope receipts persisted, no duplicate IDs or false clean status; config frozen at start |
| P0 | Sachin | Adapt root guarded fixer to shared FixPlan and plugin policy; wire Tirion and Sonar | No unapproved changes or PRs; exact commit quality gate passes; failing gate blocks publication |
| P0 | Somya | Set up isolated team runner, scanner binaries and credentials | Preflight detects Semgrep, Gitleaks, OSV-Scanner, Git, Python, Node; live Sonar/advisory lookup confirmed; credentials never in logs |
| P0 | All | Run fixture end-to-end and recovery test | Kill during job, resume from last committed journal step without repeating external side effects |
| P1 | All | Dry run, full six-hour unattended run and morning report | Genuine timestamped log, exact commits/analysis receipts, human-review queue, report of skipped/blocked scopes |

The audit core currently preserves the shared v0.1.0 contract. Never change locked rules without agreement. A finding's fixable flag is just a hint, not permission to repair. Keep secrets and auth changes in human review. Do not merge automatically, weaken tests or bypass Sonar. Use branch/worktree isolation and a shared gate. No fabricated logs.

## Integration sequence

1. Run both independent package test suites independently; document the actual results.
2. Omega invokes audit() using a frozen target/config and isolated scratch; the audit returns one structured receipt per scope. Record unavailable tools explicitly.
3. Map findings into root triage without dropping scope, stable ID, evidence or confidence. Deduplicate and apply explicit allowlists. Plan only approved changes.
4. Tirion modifies only the plan's allowed files in a fresh branch/worktree. Verify allowed diff, original tests, build, no weakened checks, exact commit Sonar gate and plugin-specific verification before any PR.
5. Journal action IDs before/after side effects; make branch/PR creation idempotent. Test crash and restart before the six-hour run.
6. Run real external scanners and verify Sonar on the actual main/target commits. The audit-core release gate remains unverified by design; never treat partial as pass.

## Verification and disclosure

Audit Core v2 passed strict TypeScript checking, seven regression tests, and a clean npm ci from a populated offline cache. A real local project frontend build and ten combat-engine test cases passed in disposable copies; two large JS artifacts were detected. Those are not clean production build or security guarantees. Live Semgrep/Gitleaks/OSV/Sonar, full target test suites, integrated Omega repair flow and six-hour run remain unverified. Codex was used for the audit-core implementation; Tirion launch was blocked locally. Use Tirion as the main build tool for the hackathon and accurately disclose other tools in README. Follow live event requirements; deadline is Dec 23, 11:59 PM IST per team briefing.
