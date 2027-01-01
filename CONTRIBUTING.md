# Contributing to SeemsFine

Read the [coding standards](CODING_STANDARDS.md) before designing, implementing or reviewing a change. For routine work, think through the steps privately and raise only choices that materially affect the result.

[Report suspected vulnerabilities privately](SECURITY.md). Keep details out of public issues and pull requests.

## Submit a pull request

Work on a branch from `main`. Fork the repository if you don’t have write access. Keep one task per pull request (PR) and target `main`.

The **PR title** check expects a Conventional Commits title such as `fix(cli): preserve the selected tenant`. Start with `build`, `chore`, `ci`, `deps`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style` or `test`. Add an optional scope in parentheses and `!` for a breaking change. Follow the colon with a space and a summary.

Explain the problem, what changes for users and how you [verified the change](#run-the-checks). Flag breaking changes and explain how to migrate.

**Maintainers using Strict** must verify the full change, complete independent review and obtain Stephen’s explicit approval before staging. Then commit, push the branch and open the PR.

For outside contributions, a maintainer must record approval on the PR. Once the relevant checks pass and review is complete, squash-merge the PR into one commit on `main` using the PR title. Deployment requires separate approval.

## Work through a real example

Start with the developer’s problem. Show the simplest application code that solves it. What works by default? What must the developer declare or override? What must the framework guarantee?

A salon needs to store a booking reference privately. The [booking controller](README.md#customize-a-controller) declares `static readonly omit = ['reference']`. SeemsFine accepts the reference on creation, omits it from registered responses and rejects `GET /bookings?fields=reference` with `422`. Developers calling the controller directly choose what their own handlers return.

Trace startup and one request. What can the server resolve once? What must it check each time? When something fails, what does the caller see and what has already been saved?

## Choose the smallest change

Check nearby SeemsFine code, call sites, tests and examples. For relevant designs and migrations, consult the [supplied archives](AGENTS.md#using-the-archives). Look for an existing extension point or a native Hono or Zod feature. Identify what you can reuse or delete and what falls outside the request.

For a new area or substantial restructuring, agree on the directory layout, what each part owns and which parts may import each other before implementing. Routine changes need no proposal. Revisit settled decisions only when new evidence changes the tradeoff.

## Test behavior through public APIs

Cover each changed behavior and its failure cases at the public API that owns it. Derive expected results independently from a specification or worked example. When a failed write could leave data behind, verify the stored result through a subsequent read.

Mirror `src/` under `tests/`. Exercise example routes through `app.request()` and test invalid startup settings through initialization. Add tests at another level only when they catch a distinct failure.

In Strict, take one public behavior at a time. Run the test and confirm it fails for the intended reason. Make the smallest change that passes it, then repeat. Report the failing and passing results.

## Review for simplicity

Both the implementer and the independent reviewer should check the agreed behavior and look for [simpler ways to preserve it](CODING_STANDARDS.md#simplicity-and-responsibility).

- Trace each addition to a requirement or a failure it prevents. What would get worse if you deleted it, extended existing code or used a native feature?
- Can a reader follow the main path without chasing unrelated helpers? Look for duplicated rules and repeated work that one declaration or startup check could replace.
- Can defaults cover the current case? Challenge abstractions for future features and safeguards against hypothetical application mistakes.
- Challenge the tests too. If a test expects a `500` because validation failed after a save, question the order of work. Validate before saving and check that rejection leaves the record unchanged.

## Run the checks

During development, use `*` for direct Bun registry dependencies and dev dependencies so `bun update` can pick up major releases. Commit the refreshed lockfiles. Before releasing 0.1.0, pin those dependencies to the tested versions in the framework, docs, salon starter and Studio template.

For every code change, run both commands from the repository root with Bun installed.

```sh
bun install --frozen-lockfile
bun run check
```

TypeScript, Biome and the Bun tests must pass. For mechanical code changes, also check that behavior stayed the same, for example by comparing generated output.

For documentation-only changes, follow edited links and verify the affected commands or examples.

To reproduce the GitHub Actions checks locally, keep Bun on your path and run the relevant commands.

| Check | Directory | Commands |
| --- | --- | --- |
| Framework and starters | Repository root | `bun install --frozen-lockfile` then `bun run check:all` |
| Rust CLI | `cli/` | `cargo fmt --check`, `cargo build --locked` then `cargo test --locked` |
| Documentation | `docs/` | `bun install --frozen-lockfile` then `bun run check` with [Chrome or Chromium](docs/README.md#edit-and-check-the-documentation) |

### Spanner benchmark

Keep local benchmark orchestration and reporting in [benchmark/](benchmark/README.md) and the shared task, scenario instructions and independent browser checks in [benchmark/spanner/](benchmark/spanner/). Framework and application code must not import the runner. Cover runner behavior in `tests/benchmark/` and follow the [evaluator check](benchmark/README.md#check-the-evaluator) for browser changes. Live runs consume account usage and stay outside CI.

### Salon starter

- `bun run check:templates` creates temporary Solo and Multi apps with `bun run new`, installs their dependencies and runs each app’s `bun run check`. It exercises the offline `describe` and `openapi` commands in both apps and local `tenant:create` and `tenant:list` in Multi, then removes the temporary apps. `bun install` uses Git to fetch the pinned revision from the public `JustOverSpec/seemsfine` repository over HTTPS. No GitHub credentials are required.
- `bun run check:all` runs the framework’s `bun run check` first, then `bun run check:templates`. The documentation and CLI checks remain separate.

The Biome spacing plugin (`spacing.ts`) and `check-templates.ts` belong in `scripts/framework/`. Keep `new.ts` and the scripts it ships in `scripts/application/`. The generator copies each selected script unchanged into the app’s `scripts/` directory. Use public SeemsFine exports and import the generated app through `#app`.

Both modes use the application and tests in [examples/salon/](examples/salon/). Keep the mode-specific README and `.env.example` in `solo/` and `multi/`. Keep `package.template.json` and `biome.template.json` in `examples/salon/` so root checks encounter neither a nested package boundary nor a second Biome configuration. The generator writes `package.json` and `biome.json` in the app. Preserve the slash after `.git` in the dependency pin (`.git/#<commit>`) for Bun’s Git HTTPS resolver.

## Walk through the change

For nontrivial changes, give one walkthrough in six parts. Group related functions by behavior.

1. **Consumer experience** — Show the problem and the application code that solves it.
2. **API** — Explain the defaults, extension points and failure cases.
3. **Execution** — Trace startup, request handling and persistence in order.
4. **Architecture** — Compare the layout, responsibilities and imports with the agreed design. Explain any departures.
5. **Complexity** — Show what you reused or removed and why any new file, abstraction or source of truth earns its place.
6. **Evidence and open decisions** — Connect the requirements to test results. Report gaps and any unresolved tradeoffs.

Batch related revisions where practical. Repeat the [checks and approvals](#submit-a-pull-request) for the revised change.

## Prepare a release

Keep patch releases backward compatible. During 0.x, put breaking changes in a minor release and include migration steps in the [changelog](CHANGELOG.md).

1. Align the framework and CLI versions in `package.json` and `cli/Cargo.toml`. Update the lockfiles and apply the [dependency pins](#run-the-checks). Merge through the [PR workflow](#submit-a-pull-request) and wait for CI to pass on `main`.
2. In a release PR, pin the [salon starter](examples/salon/package.template.json) to that public, tested commit’s full SHA. Move the highlights from Unreleased under the version heading. Run all three [local checks](#run-the-checks).
3. After the release PR merges and CI passes, [build the CLI](README.md#call-the-salon-api-from-the-command-line) from that exact merge commit. With empty caches and no GitHub credentials, use the binary to [generate both Solo and Multi apps](README.md#start-a-salon-app). In each app, run `bun install` and `bun run check`. Confirm the lockfile resolves the intended framework commit.
4. Draft the GitHub Release with the changelog highlights, installation steps, known limits and [authentication guidance](README.md#before-you-deploy-or-upgrade). Generate and review the PR list using the [release categories](.github/release.yml). With Stephen’s explicit release approval, tag the verified merge commit as `vX.Y.Z` and publish the release manually.
