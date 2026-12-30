# Work with a coding agent

Give your agent the SeemsFine instructions for the task and an observable result to check. The four skills work independently of the CLI and MCP.

## Choose a skill

In the [framework checkout](?page=start#install-from-a-clean-checkout), ask the agent to read `skills/<name>/SKILL.md`. For a separate app, copy the relevant skill directory into your coding tool’s project skills folder or give it access to the original file.

| Skill | When to use it |
| --- | --- |
| `seemsfine` | Compose a server, choose [collections](?page=collections) or [actions](?page=actions), and inspect metadata. |
| `seemsfine-collections` | Define models, relationships, uniqueness rules, controller overrides and hidden fields. |
| `seemsfine-tenancy` | Choose Solo or Multi, register tenants and check host-based isolation. |
| `seemsfine-testing` | Test HTTP requests in process, isolate storage and check saved state after failures. |

For an empty project, [generate a starter](?page=starters) first. For agents that only have the guide, provide `llms.txt` at the guide root. It links to the Markdown articles and the Orders OpenAPI document. To let a client call a running application, review [MCP tools and access](?page=mcp) separately.

## Check a booking rule

The Solo and Multi starters share the salon in `examples/salon/src/app.ts`. Try this request from the framework checkout.

> Read `skills/seemsfine-collections/SKILL.md` and `skills/seemsfine-testing/SKILL.md`. Trace how the salon prevents a second active booking for one stylist at the same UTC hour, even for a different service. Show the HTTP response for the conflict and verify that cancellation frees the slot without deleting the original record.

Run the existing tests from the installed checkout. They use in-process requests and need no running listener.

```bash
bun test examples/salon/tests tests/examples/salon.test.ts
```

In a generated app, run `bun test` from the app root. Look for the tests covering double booking and cancellation. Multi also checks tenant isolation. The second booking should fail with `409` while the original is active. After cancellation, the same stylist can accept a new booking at that hour. The saved history stays intact.
