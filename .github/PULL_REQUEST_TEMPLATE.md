## What this changes

<!-- One or two sentences, plus the issue it closes. -->

## How it was tested

<!-- The commands you ran and what you checked by hand. -->

## Checklist

- [ ] `bun run lint`, `bun run typecheck`, `bun run build`, `bun run check:packages` and `bun test` pass
- [ ] Tests cover the change in behaviour
- [ ] `bunx changeset` added, if a published package changed
- [ ] Docs in `apps/site/docs` updated, if this changes how something is used

## Security

<!-- Delete this section unless you changed packages/core, packages/providers, apps/gateway or enclave/. The rules are in CONTRIBUTING.md. -->

How this changes the [threat model](https://fiducy.dev/docs/security), and the new `PCR0` if you changed `enclave/`:

- [ ] No plaintext key is returned, logged or persisted, and none reaches the app server
- [ ] No new network destination for the enclave, or the reason is above
