# SeemsFine

SeemsFine is an agent-first framework for building web applications. The goal is to migrate Hedra's core behaviour into this repository while making good defaults easy to use. See [README.md](README.md) for the current product direction.

## Migrating from Hedra

Before porting a feature, inspect the relevant source, tests and examples under `~/projects/authski/.archive/hedra/`. Use them to understand the behaviour and edge cases. Follow current SeemsFine requirements where they differ. For deployment, support only Solo (one tenant) and Multi (multiple tenants).

Treat all of `~/projects/authski/.archive/` as read-only. Leave it in place. Never edit, move or delete archived files or run commands that write there. Install dependencies, build and test only in the SeemsFine checkout.

Migrate only the feature requested. Verify its behaviour in SeemsFine without depending on the archive at runtime.
