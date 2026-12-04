# Socle overlay for shadcn/ui

Measured versions of the shadcn/ui components a site already has. Each one wraps the site's own `components/ui/<name>`, keeps its exact API and styling, and adds a few optional measure props. Without those props it behaves exactly like the original and sends nothing.

| Component | Measure props | Event | Sent when |
|---|---|---|---|
| `Button` | `cta`, `location` (both or neither), `trackView` | `cta_clicked`, `cta_viewed` | click; seen on screen |
| `NavigationMenuLink` | `navTarget`, `location` | `nav_link_clicked` (`target` = navTarget) | click |
| `Tabs`, `Select`, `RadioGroup` | `group`, `source` | `option_selected` | a value is picked |
| `ToggleGroup` | `group`, `source` | `option_selected` | an item is pressed (not released) |
| `Switch` | `group`, `source` | `option_selected` (`on` / `off`) | toggled |
| `Accordion` | `location` | `faq_opened` (`question` = item `value`) | an item opens (not closes) |

The site's own handlers (`onClick`, `onValueChange`, `onCheckedChange`) still run. TypeScript refuses a `cta` without its `location`.

## Install

In the site's `components.json`:

```json
"registries": {
  "@socle": "https://raw.githubusercontent.com/sylvainvand/socle/main/public/r/{name}.json"
}
```

Install the provider and one measured item per shadcn component the site already has; `socle init` prints the exact command for a repo:

```bash
npx shadcn@latest add @socle/tracked-provider @socle/tracked-button @socle/tracked-select @socle/tracked-switch
```

This writes the runtime (`lib/socle/analytics.ts`) and the wrappers (`components/socle/*`), nothing else. A measured item never reinstalls the shadcn original: the CLI would ask to overwrite the site's customised `components/ui` file, which blocks an unattended install. A site that lacks a component adds the original first (`npx shadcn@latest add tabs`), then the measured item.

## Use

1. Start the measure once, in the root layout. Tool-agnostic: pass the site's capture function.

```tsx
import { SocleAnalytics } from '@/components/socle/analytics-provider';

<SocleAnalytics capture={(event, props, opts) => posthog.capture(event, props, opts)} />
```

2. Switch imports from `@/components/ui/<name>` to `@/components/socle/<name>`. Every other export of the file (`TabsList`, `SelectItem`…) is re-exported unchanged.
3. Name what matters: `<Button cta="start_trial" location="hero">`, `<Tabs group="plan_period">`, `<Accordion location="pricing_faq">`.

`socle audit` then counts shadcn Buttons as clickable elements and lists the ones still unmeasured.

## Not covered yet

- Forms (`form_submitted` must be sent after the server accepts, not on submit).
- Dialog, Sheet, DropdownMenu and Command: no event in the common catalogue yet.

## Notes

- Tested with TypeScript against shadcn/ui new-york-v4 (function components) and the older forwardRef style, in a simulated DOM, and installed with the shadcn CLI on a production codebase: the wrappers and the runtime created, no existing file touched, no prompt, `package.json` unchanged.
- `data-track` attributes are read on click, after React has re-rendered: a value that changes on that same click (open/close) is sent with its new value. Keep measured values stable.
