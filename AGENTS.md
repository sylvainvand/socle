# Socle — rules for agents

Socle puts the measure inside the components: a shadcn/ui component wrapped by the overlay sends its events itself, and the tracking plan is read from the code.

## Source of truth

| What | File |
|---|---|
| Runtime and its common catalogue (`CATALOG`) | `src/analytics.ts` |
| Overlay components | `registry/shadcn/` |
| Registry items | `registry.json` → `public/r/` (built by `npm run registry`, committed) |
| Events, keys, naming rules | `docs/events.md` |
| Audit CLI | `bin/socle.mjs`, `bin/config.mjs` |

## Rules

1. An overlay component keeps the shadcn API and styling: it wraps the site's own `components/ui/<name>`, never reinstalls it, and adds optional measure props. Without them it sends nothing.
2. Measure props that go together are typed together (a `cta` without its `location` does not compile).
3. A new event goes into `CATALOG` and `docs/events.md` before any component sends it. Names and keys in English, lowercase, snake_case; values are stable codes, never labels.
4. No personal data in a property: no email, no typed text, no URL with a query string.
5. A change to the CLI keeps `examples/next-shadcn` and `test/smoke.mjs` passing; a new behaviour gets a case in the example.
6. `npm run check` passes before any PR.
