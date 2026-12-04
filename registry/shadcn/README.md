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
| `Form` | `name`, `location` | `form_started`, `form_submitted`, `form_failed` | first change; submit without errors; submit with field errors (`invalid`) or refused (`refused`) |
| `Input` | `trackForm`, `location` | `form_started` | first change, for a form without the measured `Form` |
| `Dialog` | `dialog`, `location` | `dialog_opened` | opens, by trigger or by code (not on close) |

The site's own handlers (`onClick`, `onValueChange`, `onCheckedChange`, `onChange`, `onOpenChange`) still run. TypeScript refuses a `cta` without its `location`, and the same for every pair.

### Forms

The measured `Form` reads react-hook-form's state (7.55+, `form.subscribe`), so the site's `onSubmit` stays as it is. A submit counts as accepted when it ends without any error. When the server says no, the handler must say it too: throw, or `form.setError('root.server', …)`, and the form sends `form_failed` with `reason: "refused"`. Validation errors send `reason: "invalid"` and the names of the fields in error (`fields: "email,password"`), never their values. A `reset()` inside the handler counts as accepted.

A form without react-hook-form (a server action, a plain `fetch`) uses the measured `Input` with `trackForm` for the start, then the helpers once the server answered:

```tsx
import { formFailed, formSubmitted } from '@/components/socle/form-measure';

const res = await fetch('/api/newsletter', { method: 'POST', body });
if (res.ok) formSubmitted('newsletter', 'footer');
else formFailed('newsletter', 'footer', 'refused');
```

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

- Sheet, DropdownMenu and Command: no event in the common catalogue yet.

## Notes

- Tested with TypeScript against shadcn/ui new-york-v4 (function components) and the older forwardRef style, in a simulated DOM, and installed with the shadcn CLI on a production codebase: the wrappers and the runtime created, no existing file touched, no prompt, `package.json` unchanged.
- `data-track` attributes are read on click, after React has re-rendered: a value that changes on that same click (open/close) is sent with its new value. Keep measured values stable.
