# Sachin’s plugins

Build with Node 22.18 or newer using npm ci and npm run build. Run npm test from the package root for the local fixture suite.

Run one scope from the package root. Replace TARGET with a checkout path.

    node dist/plugins/performance/cli.js TARGET
    node dist/plugins/dependencies/cli.js TARGET
    node dist/plugins/docs/cli.js TARGET

Each CLI prints a ScanReport and saves it under runs/<runId>/findings/. Registry or tool failures produce errors and a nonzero exit status. Dependency scans use npm audit and require an npm lockfile. The deterministic advisory fixture supplies a simulated registry response and build/test outcomes. The performance fixture runs actual behavior checks and measures five samples per revision.

Performance suggestions cover loop nesting, database calls inside loops, large top-level dist JavaScript files and repeated function bodies. For optimization plans the orchestrator supplies trusted file coverage in options.coveredFiles and a benchmark Command in options.benchmark. Its output must be a positive duration measured on the same workload and in the same units on both revisions. The default minimum reduction is 10 percent. The core must preserve the benchmark and the tests and enforce the tests-scope toggle.

Docs scan README.md, npm script instructions and process.env.NAME references. Generated environment examples use empty values. The dependencies plugin proposes same-major direct upgrades with an explicit target from npm. Other advisories go to review.

Codex implemented and checked these plugins against the supplied v0.1.0 contract. Team integration, Tirion build evidence and live SonarQube verification remain pending.
