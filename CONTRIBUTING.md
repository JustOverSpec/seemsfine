# Contributing to SeemsFine

This guide covers how to propose, build, test and review a change, whether you write the code yourself or work with a coding agent. The [SeemsFine coding standards](CODING_STANDARDS.md) cover naming, layout, configuration, TypeScript and where tests go. Read both before you start.

## Propose structural changes first

For a new area or substantial restructuring, propose and agree on these before implementing:

- **Directory layout:** where the new or moved files go.
- **Responsibilities:** what each part owns.
- **Dependency direction:** which parts may import which.

Routine changes need no proposal.

## Reuse before you add

Check the nearest existing implementation first and reuse what fits. Where the coding standards are silent, follow the nearest established pattern.

Before adding a non-obvious file, abstraction or second source of truth, ask what would be worse if you extended the existing code instead. If there is a concrete downside, explain it in the change description. If there isn't, extend the existing code.

## Test behavior through public APIs

Every behavior change needs tests that:

- exercise the behavior through a public API
- cover the relevant failure cases
- take expected values from an independent source, such as a specification or worked example, instead of repeating the implementation's logic

We recommend writing the test first, one behavior at a time. You don't need to prove that it failed before you wrote the code.

For documentation or mechanical changes, use checks that suit the change, such as opening the links you edited.

## Run the checks

With [Bun](https://bun.sh) installed, run these from the repository root:

```sh
bun install --frozen-lockfile
bun run check
```

`bun run check` runs TypeScript, Biome and the Bun tests. All three must pass.

## Describe the change

Include:

- what changed and why
- the agreed proposal, if there was one, and any departures from it
- the reason for any non-obvious new file, abstraction or source of truth
- how you tested it, including anything you couldn't check

## Review a change

Check that:

- it does what was agreed
- its structure and dependencies match any proposal, with departures explained
- it reuses existing code, and additions have a concrete reason
- its tests meet the [testing rules](#test-behavior-through-public-apis)
- it follows the [coding standards](CODING_STANDARDS.md)
- the [required checks](#run-the-checks) pass
