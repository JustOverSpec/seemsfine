---
name: seemsfine-collections
description: Build SeemsFine CRUD routes from Zod models, register collections, select MCP operations, scope children and references, enforce conditional uniqueness, or customize controllers and field visibility.
---

# Register a resource

If you need implementation details, use the SeemsFine developer MCP `get` tool directly for `collections`, `validation`, `relationships`, `crud`, `controllers` or `errors`. Request `section: "example"` for runnable code. Skip lookups for known details. Without MCP, use `docs/pages/collections.md`, `docs/pages/models.md` and `mcp/examples/controllers.ts` in the installed `seemsfine` package before inspecting framework internals.

Extend `Resource` to keep server IDs, timestamps and the inherited `enabled` default. Use declared JSON types and pure refinements. Coercion, normalization such as `.trim()` and transforms in models or controller inputs fail declaration checks. Send writable fields directly in the JSON body. PATCH preserves omitted top-level fields.

## Nest records and constrain writes

Register collections for CRUD instead of writing HTTP handlers or SQL. Use a parent when the URL supplies ownership and a reference for other links. Register the exact target instances before opening. New links require enabled targets in the same owner scope. Check expansion and visibility with `include` and `fields`.

Declare uniqueness on the model so SQLite checks competing writes per owner. Include the parent key for a per-parent compound rule. Verify duplicate writes return 409 without changing stored data.

To release a unique value while keeping history in default lists, keep the record enabled and use a domain status in the constraint, such as `where: { status: 'active' }`. Setting `enabled: false` hides the record from default lists and frees a key only when its constraint explicitly excludes disabled records.

All `where` conditions match exactly. Missing or null keys are exempt. For ASCII case-insensitive comparison use `unique: { caseSensitive: false }` to preserve stored spelling.

## Choose MCP tools

MCP uses the model's `description` for each tool. By default, a collection offers `list`, `get`, `create` and `update`, plus `delete` only with `deletable: true`.

Select operations with `mcpOperations` or omit all tools with `mcp: false` at registration. HTTP writes remain available. Tool results respect `omit`. Enforce caller access separately.

## Keep writes and visibility separate

- Narrow writable fields with static `createInput` or `updateInput` schemas. Check business rules before `super.update(c, id, input, parents)`. Forward all ancestor IDs on direct calls and overrides. Keep request state on `c` because the controller is shared.
- Registered responses omit top-level `password` and fields in `omit`. Check that POST returns 201 without hidden fields and GET selecting one returns 422. Nested values remain intact. Direct controller calls return full records, so select safe fields in custom handlers.
- Disabled records remain readable by ID. DELETE requires `deletable: true`. Linked targets default to restricted deletion (409).

Close the app after local requests with `await app.close()`.
