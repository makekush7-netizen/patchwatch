### Run an approved repair through Omega

Build with `npm run build`. Use a trusted local Git checkout and a JSON approval with
`repo` (the checkout path), `commit` (its full HEAD SHA), `approved: true`,
`testFile` (a tracked Node `.test.mjs` file), and `finding` with
`id`, `type` (`bug` or `performance`), `severity: "low"`, `confidence`
(at least 0.9), `file`, `rule`, and `evidence`. The source and test must be
different tracked files. Use only reviewed tests from repositories you control.

Configure Tirion's model profile and provide `SONAR_TOKEN`, `SONAR_ORGANIZATION`,
and `SONAR_PROJECT_KEY` securely. Install SonarScanner and use a SonarCloud
configuration that supports analysis of the candidate branch. Then run:

```sh
node scripts/repair-workflow.mjs approved-repair.json /absolute/path/to/new-repair-run
```

The workflow checks that the original test fails an assertion, requests a
single-file repair, reruns the original test, and checks Sonar on the candidate
commit. It saves the worktree, UTC JSONL events, a checkpoint and a result.
A passing outcome is retained for human review. The workflow never pushes.
Restart with the same approval and run directory. A hard-killed process can leave
an `.active` lock. Confirm the PID in that file has exited before clearing it.
An interrupted candidate is flagged for inspection without rerunning Tirion.
