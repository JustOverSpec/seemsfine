# Working on SeemsFine

Solve the current problem with one small, reliable path that keeps application code easy to read. Give developers and agents as few concepts to learn as possible.

Before designing, implementing or reviewing a change, read the [contribution guide](CONTRIBUTING.md) for the process and the [coding standards](CODING_STANDARDS.md) for architecture and conventions. Use the [README](README.md) to see how developers build applications.

## Design choices

- Reuse existing code and native Bun, Hono, Zod and SQLite features. Delete code the change makes unnecessary.
- Application developers own business decisions, keep refinements pure and control access. SeemsFine protects tenant scope, data integrity and field visibility on registered routes.
- Support only Solo (one tenant) and Multi (multiple tenants).

## Using the archives

SeemsFine’s requirements take precedence over both references.

- **For relevant design work**, consult Multi21 (`~/projects/zArchive/round2/hailmary/multi21/`) for examples of simple models, collections, controllers and routes. Skip it for unrelated changes.
- **For migrations only**, inspect the relevant Hedra source, examples and tests in `~/projects/authski/.archive/hedra/`. Migrate only the requested feature. Preserve its behavior and guarantees, including edge cases. Adapt the examples and tests to SeemsFine and explain meaningful departures.

Keep all of `~/projects/authski/.archive/` and the Multi21 archive read-only and in place. Never edit, move or delete archived files or run commands that write there. Install dependencies, build and test only in the SeemsFine checkout. Verify that building, testing and running SeemsFine require neither archive.
