# SeemsFine

SeemsFine is an agent-first framework for building web applications. The goal is to migrate Hedra's core behaviour into this repository while making good defaults easy to use. See [README.md](README.md) for the current product direction.

Before designing, writing or reviewing code, read both [CONTRIBUTING.md](CONTRIBUTING.md), for how to propose, build, test and review a change, and [CODING_STANDARDS.md](CODING_STANDARDS.md), for SeemsFine's conventions.

## Migrating from Hedra

Before porting a feature, inspect the relevant source, tests and examples under `~/projects/authski/.archive/hedra/`. Follow Hedra's directory layout, naming conventions, public APIs, usage patterns and behaviour by default. Mirror its examples and tests, including relevant edge cases.

Have `FineServer` extend `Hono` directly so callers can use the inherited Hono API on the app itself.

Current SeemsFine requirements take precedence. Briefly explain meaningful departures from Hedra. For deployment, support only Solo (one tenant) and Multi (multiple tenants).

Treat all of `~/projects/authski/.archive/` as read-only. Leave it in place. Never edit, move or delete archived files or run commands that write there. Install dependencies, build and test only in the SeemsFine checkout.

Migrate only the feature requested. Verify its behaviour in SeemsFine without depending on the archive at runtime.
