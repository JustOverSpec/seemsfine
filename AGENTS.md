# Working on SeemsFine

Solve the current problem with one small, reliable path that keeps application code easy to read. Give developers and agents as few concepts to learn as possible.

Before designing, implementing or reviewing a change, read the [contribution guide](CONTRIBUTING.md) for the process and the [coding standards](CODING_STANDARDS.md) for architecture and conventions. Use the [README](README.md) to see how developers build applications.

## Design choices

- Reuse existing code and native Bun, Hono, Zod and SQLite features. Delete code the change makes unnecessary.
- Application developers own business decisions, keep refinements pure and control access. SeemsFine protects tenant scope, data integrity and field visibility on registered routes.
- Support only Solo (one tenant) and Multi (multiple tenants).

## Keep SeemsFine consistent

For every change, check all three areas for dependencies on the affected behavior, defaults, contracts or guidance. Update and verify affected components and their tests in the same task. Where output is generated, change the source and verify the result. Leave unaffected components alone.

- **Framework** covers public APIs, configuration, persistence, HTTP, application descriptions and OpenAPI.
- **Tooling** covers MCP discovery and execution, CLI commands and help, Solo and Multi starters, shared templates, generation scripts and generated `AGENTS.md`.
- **Developer experience** covers the README, developer guide, API browser, sample API, `llms.txt`, agent skills and references, numbered examples and the salon application.

Update the contribution guide and coding standards when the process, architecture or conventions change.

Use applicable skills and run the [relevant checks](CONTRIBUTING.md#run-the-checks). Review the whole change for duplicated rules and unnecessary work across components. Support performance claims with measurements. Report which components changed, what you verified and any remaining gaps.

## Work in parallel

The architect defines the agreed behavior and public contracts before assigning work. Use one `engineer` for small or tightly coupled changes. When areas have independent work, split them across two or three concurrent `engineer` agents. Give each file and its tests one owner, including files shared by examples and starters.

Flag proposed contract changes to the architect immediately. Pause dependent work until the architect resolves the change and updates affected agents. The architect verifies the integrated result, arranges independent review of the whole change and handles approval and publication.

## Using the archives

SeemsFine’s requirements take precedence over both references.

- **For relevant design work**, consult Multi21 (`~/projects/zArchive/round2/hailmary/multi21/`) for examples of simple models, collections, controllers and routes. Skip it for unrelated changes.
- **For migrations only**, inspect the relevant Hedra source, examples and tests in `~/projects/authski/.archive/hedra/`. Migrate only the requested feature. Preserve its behavior and guarantees, including edge cases. Adapt the examples and tests to SeemsFine and explain meaningful departures.

Keep all of `~/projects/authski/.archive/` and the Multi21 archive read-only and in place. Never edit, move or delete archived files or run commands that write there. Install dependencies, build and test only in the SeemsFine checkout. Verify that building, testing and running SeemsFine require neither archive.
