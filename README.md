# Socle

Your site has shadcn/ui. Somewhere, a tracking plan lists `cta_clicked` on the hero button. Three redesigns later, the button is still there, the event is not, and nobody noticed.

Socle puts the measure inside the components. A shadcn `Button` becomes:

```tsx
<Button cta="start_trial" location="hero">Start free trial</Button>
```

Same component, same API, same styling. It now sends `cta_clicked` on click and `cta_viewed` when seen, to the analytics tool you already use. The tracking plan is no longer a spreadsheet next to the code: it is read from the code.

Two parts:

- **The overlay**: measured versions of the shadcn/ui components you already have, installed with the shadcn CLI.
- **The audit**: a CLI that reads your repo and tells, page by page, which buttons and links are measured, which events are sent and where from, and where your funnel has holes.

## Install the overlay

Add the registry to your `components.json`:

```json
"registries": {
  "@socle": "https://raw.githubusercontent.com/sylvainvand/socle/main/public/r/{name}.json"
}
```

Then install the provider and one measured item per shadcn component you have:

```bash
npx shadcn@latest add @socle/tracked-provider @socle/tracked-button @socle/tracked-tabs
```

This adds `lib/socle/analytics.ts` and `components/socle/*`. It never touches your `components/ui` files: each measured component wraps your own.

Start the measure once, in the root layout, with your tool's capture function:

```tsx
import { SocleAnalytics } from '@/components/socle/analytics-provider';

<SocleAnalytics capture={(event, props, opts) => posthog.capture(event, props, opts)} />
```

Then switch imports from `@/components/ui/<name>` to `@/components/socle/<name>` where something matters, and name it:

```tsx
<Button cta="start_trial" location="hero">           // cta_clicked, cta_viewed
<Tabs group="plan_period" source="pricing">          // option_selected
<Accordion location="pricing_faq">                    // faq_opened
<Form {...form} name="signup" location="pricing">     // form_started, form_submitted, form_failed
<Dialog dialog="upgrade" location="nav">              // dialog_opened
<NavigationMenuLink navTarget="docs" location="nav">  // nav_link_clicked
```

Without those props, a component behaves exactly like the original and sends nothing. TypeScript refuses a `cta` without its `location`.

| Item | Wraps | Props | Event |
|---|---|---|---|
| `tracked-button` | Button | `cta`, `location`, `trackView` | `cta_clicked`, `cta_viewed` |
| `tracked-navigation-menu` | NavigationMenuLink | `navTarget`, `location` | `nav_link_clicked` |
| `tracked-tabs`, `tracked-select`, `tracked-radio-group`, `tracked-toggle-group`, `tracked-switch` | Tabs, Select, RadioGroup, ToggleGroup, Switch | `group`, `source` | `option_selected` |
| `tracked-accordion` | Accordion | `location` | `faq_opened` |
| `tracked-form` | Form (react-hook-form) | `name`, `location` | `form_started`, `form_submitted`, `form_failed` |
| `tracked-input` | Input, for forms without the measured Form | `trackForm`, `location` | `form_started` |
| `tracked-dialog` | Dialog | `dialog`, `location` | `dialog_opened` |

Events, keys and naming rules: [docs/events.md](docs/events.md). Component details: [registry/shadcn/README.md](registry/shadcn/README.md).

Works with any tool that takes an event name and properties: PostHog, Segment, Amplitude, Mixpanel, GA4 (`gtag('event', …)`), Plausible, Umami.

## Audit a repo

```bash
npx github:sylvainvand/socle init .                 # → socle/<site>.json: app shape, tools, guessed funnel
npx github:sylvainvand/socle audit --site <site>     # → socle/reports/<site>/audit.json
npx github:sylvainvand/socle scan --site <site>      # → socle/reports/<site>/pages.json
npx github:sylvainvand/socle conversions --site <site>
```

Everything is written under `./socle`. Nothing is written in your app.

`init` reads the repo (monorepos too: pick the app with `--app apps/web`) and writes a config: Next App Router, Next Pages Router or React SPA, the analytics tool found in dependencies or code, your own tracking wrappers, and a funnel guessed from your event names. Read it and fix it before going further: it is the file you and your agents maintain.

- **`audit`**: clickable elements (links, buttons, shadcn Buttons, forms) that send nothing, with file and line; colours and sizes written outside your theme (`text-gray-500`, `bg-[#ff6600]`); and, if the config lists a `plan`, events sent but not planned and planned events missing from the code.
- **`scan`**: the tracking plan deduced from the code, page by page: each event, its keys, where it is declared.
- **`conversions`**: for each funnel step (visit, intent, sign-up, activation, revenue, retention), whether its event is sent, from the browser or the server, with which keys. It reads the whole repo, API routes and workers included, and warns about a payment counted only in the browser, revenue without an amount, or an email sent as the user id.

An element counts as measured when it carries `data-track`, when it is a measured overlay component, or when its handler calls the measure (`capture(`, `track…(`, your own wrappers), directly or through a function of the same file.

Try it on the example in this repo:

```bash
node bin/socle.mjs init examples/next-shadcn --site example
node bin/socle.mjs audit --site example
```

### Limits

- React and Next.js only: Vue, Svelte and Astro are not read.
- Static reading: a dynamic value (`location={place}`) is seen as an expression, not its possible values. Elements rendered by a third-party library are not seen.
- The theme check reads Tailwind classes and inline styles, not plain CSS or CSS modules.
- Server-side measure is seen by `conversions`, not by `audit`: a form measured from its API route shows as unmeasured in the audit.

## For agents

`AGENTS.md` holds the rules for building with the overlay, and `.claude/skills/socle-audit/` teaches an agent to run the audit and turn it into fixes.

## Status

v0. The overlay covers Button, NavigationMenu, Tabs, Select, RadioGroup, ToggleGroup, Switch, Accordion, Form, Input and Dialog. Sheet, DropdownMenu and Command come next. Tested with shadcn/ui new-york-v4 and the older forwardRef style, and installed with the shadcn CLI on a production codebase.

## Develop

```bash
npm ci
npm run check   # types, registry up to date, smoke test on examples/next-shadcn
```

`public/r/` is built from `registry.json` and the sources by `npm run registry`, and committed: the shadcn CLI reads it from GitHub.

MIT licence.
