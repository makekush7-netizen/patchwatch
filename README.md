# Patchwatch

Patchwatch reviews approved maintenance findings. Omega records each step, Tirion proposes a bounded patch, and the workflow runs the original tests before looking for a SonarQube Cloud analysis of the candidate commit.

## What ran on the laptop

- **Fulfillment repair.** Omega reproduced the failing assertion. Tirion used Azure Kimi-K3.1-Pro to change the dispatch fallback, and the original tests passed. The candidate's first Sonar review reported a failed gate, so it remained in a [draft pull request](https://github.com/makekush7-netizen/patchwatch/pull/1).
- **Inventory repair.** Tirion corrected the subtotal calculation, and the original test passed. The local candidate remained pending exact-commit analysis.
- **Triage repair.** The first proposal produced no diff and was held for review. A separately approved retry kept stronger evidence when findings duplicated each other and passed the original regression. The reviewed change is included in the [hardening changes](https://github.com/makekush7-netizen/patchwatch/pull/2).
- **Recovery rehearsal.** We killed a separate Omega process after it saved the security scan checkpoint. After restart the same scan completion timestamp appeared once, and the remaining workflow finished.

SonarQube Cloud reported a passing `main` gate for [commit `61bb6f4`](https://github.com/makekush7-netizen/patchwatch/commit/61bb6f46bb18ced7be71a6ff18b3066e31c22847). Check the [current project status](https://sonarcloud.io/summary/overall?id=makekush7-netizen_patchwatch&branch=main) for later revisions.

The six-hour repair queue started at **12:57:54 UTC on December 23**, with an expected finish around **18:57:54 UTC**. The completed log is pending. The queue logs idle time when there are no approved jobs and never treats a project-level gate as verification of a different candidate commit.

## Run locally

Use Node.js 22.18 or newer and Git. Run `npm ci`, then `npm run build`.

- [Approved repair and local queue guide](docs/repair-workflow.md)
- [Scanner and test guide](docs/agent-guide.md)

## Submission evidence

- [Timestamped run snapshot](runs/submission/night-shift.jsonl)
- [Morning report and run limitations](runs/submission/morning-report.md)

AI tools beyond Tirion: Codex for integration, tests and preparation; Azure Kimi-K3.1-Pro for repair inference; Cartesia for the ARIA demo voice.
