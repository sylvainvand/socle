# Socle

**When anything can be built, the hard part is knowing what to build, what to keep and what to delete.**

An agent ships a new pricing page in an afternoon. Whether anyone uses it is still answered by a tracking plan in a spreadsheet, written once and never updated. Somewhere, it lists `cta_clicked` on the hero button. Three redesigns later, the button is still there, the event is not, and nobody noticed. The page stays because nobody can prove it does nothing.

Socle puts the measure inside the components, so every page arrives measured the day it ships. A shadcn `Button` becomes:

```tsx
<Button cta="start_trial" location="hero">Start free trial</Button>
```

Same component, same API, same styling. It now sends `cta_clicked` on click and `cta_viewed` when seen, to the analytics tool you already use: PostHog, GA4, Segment, Amplitude, Mixpanel, Plausible, Umami. The tracking plan is no longer a spreadsheet next to the code: it is read from the code. Whether to keep a page or delete it is then a question your analytics answer.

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

Start the measure once, in the root layout, with your tool's capture function (one line per tool: [Your analytics tool](#your-analytics-tool)):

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

## Your analytics tool

Socle sends nothing by itself. The components decide what is measured and when; the runtime checks each event against the catalogue (an unknown name or a typo never leaves the page); then one function, `capture`, hands it to your tool. The overlay bundles no SDK and adds no dependency. Changing tools means changing that line, not the components.

`capture` receives the event name, its properties (`{ cta: 'start_trial', location: 'hero' }`), and `{ transport: 'sendBeacon' }` when the click leaves the site, so the event survives the page unload where the tool supports it.

**PostHog**

```tsx
<SocleAnalytics capture={(e, p, o) => posthog.capture(e, p, o)} />
```

Turn autocapture off (`autocapture: false` in `posthog.init`) if you want only the events you named, not every click.

**Google Analytics 4 (gtag.js)**

```tsx
<SocleAnalytics capture={(e, p) => window.gtag('event', e, p)} />
```

Register `cta`, `location`, `group`, `form`… as custom dimensions in GA4, or they will not show in reports.

**Google Tag Manager**

```tsx
<SocleAnalytics capture={(e, p) => window.dataLayer.push({ event: e, ...p })} />
```

In GTM, a Custom Event trigger on each event name, and Data Layer Variables for its keys.

**Segment**

```tsx
<SocleAnalytics capture={(e, p) => analytics.track(e, p)} />
```

**Amplitude**

```tsx
import * as amplitude from '@amplitude/analytics-browser';

<SocleAnalytics capture={(e, p) => amplitude.track(e, p)} />
```

**Mixpanel**

```tsx
<SocleAnalytics capture={(e, p, o) => mixpanel.track(e, p, o)} />
```

**Plausible**

```tsx
<SocleAnalytics capture={(e, p) => plausible(e, { props: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) })} />
```

Plausible takes string values only, hence the `String(v)`. Add each event as a goal in Plausible to see it in reports.

**Umami**

```tsx
<SocleAnalytics capture={(e, p) => umami.track(e, p)} />
```

**Several tools at once**, during a migration for instance:

```tsx
<SocleAnalytics capture={(e, p, o) => { posthog.capture(e, p, o); window.gtag('event', e, p); }} />
```

Good to know:

- Without `capture`, the runtime calls `window.posthog.capture` if it exists. Any other tool needs the line.
- Events sent before `SocleAnalytics` starts are queued (up to 50) and handed to `capture` when it does.
- Every event is also dispatched in the page as a `socle:track` DOM event: `window.addEventListener('socle:track', (e) => console.log(e.detail))` shows what leaves, whatever the tool.
- The overlay measures the browser. A conversion that must be certain (a payment, a sign-up confirmed by the server) is sent from your server with your tool's server SDK: `posthog-node`, GA4 Measurement Protocol, Segment's Node library. Socle does not send it, but `socle conversions` checks that it is there and warns when a payment is counted in the browser only.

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

## Check while you build

`audit` reads a whole site and writes a report. `check` reads files and prints findings, each with a rule, a file and a line, so an agent or a CI can act on them:

```bash
node bin/socle.mjs check                          # every code file of the sites in socle/*.json
node bin/socle.mjs check src/app/pricing/page.tsx # only these files
```

| Rule | Finding |
|---|---|
| `untracked-element` | A link, button or form that sends no event. The component library itself (`components/ui`) is not checked: a button is measured where it is used. |
| `off-plan-event` | An event sent in the code that the config's `plan` does not list. Only when the config has a plan. |
| `off-theme-value` | A colour or size written outside the theme. Off unless the config says `"check": { "on": ["off-theme-value"] }`: on a site built on the raw Tailwind palette, nearly every class would be a finding. `audit` always reports them. |
| `unused-ignore` | A `socle-ignore` comment that waives nothing. Only with `--report-unused-ignores`. |

Exit code `0` means clean, `2` findings, `1` nothing could be checked. Turn a rule off for a site with `"check": { "off": ["off-plan-event"] }` in its config.

When an element is left unmeasured on purpose, say so where it is, with the reason:

```tsx
{/* socle-ignore untracked-element: anchor to the plans on the same page */}
<a href="#plans">See the plans</a>
```

The comment covers its own line and the next one; `socle-ignore-file <rule>` covers the file. `audit` honours the same comments.

### In your agent

```bash
node bin/socle.mjs hook install            # .claude/settings.local.json, with this copy of socle
node bin/socle.mjs hook install --shared   # .claude/settings.json, with an npx command for the whole team
```

Run it at the root of the site's repo, where `socle init .` wrote `socle/<site>.json`. Every file Claude Code writes or edits is then checked, and the findings go straight back to the agent before it calls the work done. The hook stays silent when the project has no Socle config, when the file is outside a site, or when it is clean. The same findings on the same file are given once: an agent that leaves them on purpose is not told again until they change. Reload Claude Code after installing.

### In CI

```bash
node bin/socle.mjs check --github           # GitHub Actions annotations on the pull request
node bin/socle.mjs check --sarif > socle.sarif
```

With code scanning, upload the SARIF log so alerts stay on the pull request and only new ones show:

```yaml
- run: npx -y github:sylvainvand/socle check --sarif > socle.sarif || test $? -eq 2
- uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: socle.sarif
    category: socle
```

Run it from the repository root, with `socle/<site>.json` committed.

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
