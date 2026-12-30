# Work on this application

Read [README.md](README.md) to start the app, discover its API or change configuration.

- Follow `src/collections/stylists.ts`. Keep one file per collection under `src/collections/`, mirroring the REST resource hierarchy. For example, put bookings under a location in `src/collections/locations/bookings.ts`. Register each collection explicitly in `src/app.ts` with `app.register()` before opening the server. Keep startup behind `import.meta.main` so offline commands can import `#app` without opening storage.
- Keep Zod refinements pure. Put business rules in the collection’s controller before calling `super`. Pass the request context and all parent IDs through. Use the resolved tenant in Multi and never take ownership from request data.
- Register actions in `src/app.ts` with `app.action()`. Supply a name, method, path, Zod input and output schemas and a handler. Check access before writes. Direct controller calls can return private fields, so select only intended output fields from the collection’s `visibleFields`.
- Create `src/actions/`, `src/middleware/`, `src/services/` and `src/lib/` only as needed.

Mirror `src/` under `tests/`. Follow `tests/collections/stylists.test.ts`. In each `test.serial`, call `const { app, origin } = await setup()` once using `tests/setup.ts`. It opens fresh in-memory SQLite storage, registers Blue in Multi and closes the app after the test. Exercise routes with `app.request()` using the returned origin. Cover failures, tenant isolation and hidden fields where relevant. Run `bun run check` before handing off.
