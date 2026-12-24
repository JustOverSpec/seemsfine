# SeemsFine coding standards

These are the conventions specific to SeemsFine. See [Contributing to SeemsFine](CONTRIBUTING.md) for how to propose, build, test and review a change.

## Naming

| Use | Convention | Example |
| --- | --- | --- |
| Product name | SeemsFine | SeemsFine documentation |
| Package imports | Lowercase | `seemsfine`, `seemsfine/config` |
| Framework classes and types | `Fine` followed by the responsibility in PascalCase | `FineServer`, `FineConfig` |
| Environment variables | `FINE_` followed by uppercase words separated by underscores | `FINE_DEPLOYMENT_MODE` |
| Variables, functions and properties | camelCase | `app`, `config`, `deploymentMode` |

## Layout and public API

Keep server code in `src/server/` and configuration in `src/server/config/`. Declare package entry points in `package.json`. Export public APIs through each directory’s `index.ts`, except for `seemsfine/services`, which exposes the service getters directly from `src/server/services.ts`.

`FineServer` extends `Hono` directly. Use the inherited routing, middleware and request methods. Keep numbered [examples](examples/01-hello-world.ts) in `examples/` and import the package as a downstream app would.

Use the `#` subpath imports in `package.json` for shared modules in framework code and tests. Keep nearby imports relative. Use public package names in examples and tests of package exports.

Only one `FineServer` can be active per process. Await `app.close()` before opening another server. Import `getDatastore` from `seemsfine/services` and call `getDatastore()` after `await app.open()` to use its connection. The server closes connections it opens. Callers close connections they supply.

## Configuration

Import shared services (`getConfig`, `getLogger` and `getDatastore`) from `#services` inside the framework, including service providers, and from `seemsfine/services` in applications. The existing `config` exports from `seemsfine` and `seemsfine/config` remain supported. Read settings inside functions so importing the framework has no startup side effects. The first property read validates the whole environment with `new FineConfig()`, freezes the shared settings and prints the optional startup report. Define each deployment setting’s environment variable, property name, schema and default in [deployment.ts](src/server/config/configs/deployment.ts). Reserve function parameters for caller choices, request data and dependencies.

## TypeScript

Use strict TypeScript, indent with two spaces, use single quotes and target 120 columns. Omit optional semicolons. Separate type imports from value imports and put types first in each group. Group runtime and Hono imports, other packages, then local modules.

Prefer classes for framework objects such as `FineServer` and `FineConfig`. Keep the behaviour that manages an object’s state with that object. Use interfaces for capabilities such as `LoggerBackend` and type aliases for plain data.

## Tests

Follow the [testing rules](CONTRIBUTING.md#test-behavior-through-public-apis) and [run the checks](CONTRIBUTING.md#run-the-checks). Mirror `src/` under `tests/`. Exercise example routes with `app.request()` and cover invalid settings at startup.
