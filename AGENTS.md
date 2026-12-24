# SeemsFine

See [README.md](README.md) for the product direction. Before designing, writing or reviewing code, read [CONTRIBUTING.md](CONTRIBUTING.md) for the change process and [CODING_STANDARDS.md](CODING_STANDARDS.md) for terminology, architecture and conventions.

## Migrating a feature

Migrate only the requested feature. SeemsFine requirements take precedence over both references. Support only Solo (one tenant) and Multi (multiple tenants).

- **Hedra** (`~/projects/authski/.archive/hedra/`). Inspect the relevant source, examples and tests. Preserve behavior and guarantees, including edge cases, and adapt the examples and tests to SeemsFine. Briefly explain meaningful departures.
- **Multi21** (`~/projects/zArchive/round2/hailmary/multi21/`). Consult its models, collections, controllers and routing for examples of simple architecture. Prefer readable application code using native Hono and Zod APIs over copying implementation details or adding speculative abstractions and parallel interfaces.

Keep all of `~/projects/authski/.archive/` and the Multi21 archive read-only and in place. Never edit, move or delete archived files or run commands that write there. Install dependencies, build and test only in the SeemsFine checkout. Verify the feature works without either archive at runtime.
