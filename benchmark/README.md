# Benchmark Spanner

Compare three attempts to build the same [vehicle maintenance app](spanner/brief.md). Each round runs the following scenarios sequentially in random order.

| Scenario | Supplied to Codex |
| --- | --- |
| Codex | Bun, TypeScript, SQLite and React 19 as the requested stack |
| Codex + SeemsFine | The same stack plus SeemsFine Solo, its documentation and skills |
| Codex + SeemsFine + Smidge | Both products, their documentation and skills, and the Smidge MCP catalogue |

The [prompt](spanner/scenarios.ts) changes only the stack instruction. Codex can discover the supplied guidance on its own. This compares the whole product experience, including the libraries.

## Run locally

Use Bun, Git, a running local Docker engine and trusted Git checkouts of both projects. By default the runner looks for `smidge` next to the primary SeemsFine checkout. Use `--smidge PATH` to select another checkout. Product packages, guides and skills come from each checkout’s **committed HEAD**. Network access is needed to build the image and install packages.

From the SeemsFine repository root, check all three environments without signing in or starting a model turn.

```sh
bun install --frozen-lockfile
bun run benchmark --smoke
```

Expect a preflight pass for each scenario. Every attempt starts in a disposable container with a fresh project and home directory. The runner checks the workspace, model, instruction sources, enabled skills and MCP servers before submitting the prompt. Unexpected inventory stops that attempt.

**Live runs consume your ChatGPT allowance.** Use a file-backed ChatGPT login from `codex login` on the host. The runner reads `$CODEX_HOME/auth.json` (default `~/.codex/auth.json`) and sends the current access token and account ID to Codex in memory. It leaves the login file and refresh token on the host. Refresh an expired host login before retrying. Use a trusted local machine. Generated code can execute commands inside Docker and access the network.

```sh
bun run benchmark
```

One round generates three apps. Use `--repeat 5` for fifteen attempts. Set `--model`, `--effort` and `--timeout` to change the defaults of `gpt-6.3-astra`, `medium` and 1800 seconds per Codex session. Keep these settings fixed across comparisons.

## Compare results

Open `report.html` in the printed `.runtime/benchmark/<run>/` directory. Compare the screenshots and videos by anonymous label before selecting **Reveal scenarios**. The labels stay consistent across rounds. Blind mode hides names in the interface. The files contain the identities. Keep the report and its adjacent folders together.

- A one-shot success requires a completed turn, matching product dependencies, passing build, type check and tests, and a complete [independent browser assessment](spanner/acceptance.ts) with every check passing. The browser uses the shared accessible names and markers in the brief. Inspect failures against the recording. A missing marker can fail a working flow.
- Infrastructure failures are reported separately. Failed apps, exhausted context windows, generation budget limits and timeouts count against success. The tokens per success figure includes the tokens spent on failed scored attempts. Total tokens equal input plus output. Cached input and reasoning output are already included. Incomplete or missing usage leaves aggregate token figures unavailable.
- Skill reads are inferred from successful commands referencing skill files. Source size counts nonblank application and test lines in JavaScript, TypeScript, HTML, CSS and SQL. Dependency counts cover unique direct and development dependencies.

Use `summary.csv` and `summary.json` for analysis. Each run keeps its settings, evaluator and per-attempt evidence, including the prompt, activity log, metrics and any captured app and media. Inspect generated source before running it yourself. A saved app may reference container-only `/packages/*.tgz` paths. Each applicable attempt saves its package archives alongside the app. Adjust the paths in a copy to point to those archives.

## Check the evaluator

The normal repository checks do not run a live benchmark. To exercise screenshots, recordings, failures and persistence locally with a scripted fixture, install Playwright’s browser and video tools and run the opt-in test.

```sh
bunx playwright install chromium
SPANNER_BROWSER_TEST=1 bun test tests/benchmark/acceptance.test.ts
```

With an existing Chrome installation, set `CHROME_BIN` to its executable for the test. If Playwright reports a missing video encoder, run `bunx playwright install ffmpeg`.
