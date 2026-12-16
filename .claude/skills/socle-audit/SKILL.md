---
name: socle-audit
description: Audit a React or Next.js site's measurement from its code — which clickable elements send nothing, which events are sent and from where, where the funnel has holes, which styles are written outside the theme — and turn it into a ranked list of fixes using the Socle overlay for shadcn/ui. Use before a page redesign, before wiring analytics on a site, or when asked "is this page tracked?".
---

# Socle audit

The audit reads the code, never the live site. It tells, page by page, what is measured and what is not.

## 1. Run it

On a copy of the site's main branch, not a local draft:

```bash
git -C <site repo> fetch -q origin
rm -rf /tmp/socle-src && mkdir -p /tmp/socle-src && git -C <site repo> archive origin/main | tar -x -C /tmp/socle-src
REF=$(git -C <site repo> rev-parse --short origin/main)
```

A site without a config gets one first. Read it before any audit: app shape, pages folder, the site's own tracking functions, the funnel guessed from event names. In a monorepo, `init` lists the apps and asks for `--app`.

```bash
npx github:sylvainvand/socle init /tmp/socle-src [--app apps/web] --site <id>     # → socle/<id>.json
```

Then:

```bash
npx github:sylvainvand/socle scan        /tmp/socle-src --site <id> --commit $REF   # → socle/reports/<id>/pages.json: plan deduced per page
npx github:sylvainvand/socle audit       /tmp/socle-src --site <id> --commit $REF   # → socle/reports/<id>/audit.json: gaps
npx github:sylvainvand/socle conversions /tmp/socle-src --site <id> --commit $REF   # → socle/reports/<id>/conversions.json: funnel
```

Shapes read: Next App Router (`next-app`), Next Pages Router (`next-pages`), React SPA (`spa`: screens listed in the config's `pages`, otherwise the entry point). Vue, Svelte and Astro are not read. Nothing is written in the site. Without a `plan` list in the config, there are no "off plan" events: the plan is what `pages.json` deduces from the code.

## 2. Read the report, in this order

1. **`findings.offPlan`** (only with a plan): events sent in the code but not planned. With the Socle runtime, they are refused and never sent. For each: add it to the plan and the site's `events`, or remove it from the code. The person who owns the plan decides.
2. **`findings.untracked`**: clickable elements (links, buttons, shadcn Buttons, forms) with no `data-track` and no handler calling the measure. A form measured from its API route shows here wrongly: check the route before instrumenting it. Sort them:
   - an action pushing to sign-up, purchase or trial → the overlay `Button` (`components/socle/button`) with `cta` and `location`;
   - a navigation link, menu, footer → `NavigationMenuLink` with `navTarget`, or `data-track="nav_link_clicked"` with `data-track-target` and `data-track-location`;
   - a choice (tabs, plan period, filters) → the overlay `Tabs`, `Select`, `RadioGroup`, `ToggleGroup` or `Switch` with `group`;
   - a form → the overlay `Form` with `name` and `location` (react-hook-form), or `Input` with `trackForm` plus `formSubmitted()` after the server answers;
   - a button that opens a dialog → the overlay `Dialog` with `dialog` and `location`: its trigger then counts as measured;
   - an internal anchor, a table of contents, an author link → can stay unmeasured: say so, do not instrument by principle.
3. **`conversions.json`**: each funnel step without a sent event (`status: "gap"`) and each warning (payment counted in the browser only, revenue without an amount, email as user id). These cost the most: fix them first, from the server.
4. **`findings.offTheme`**: colours and sizes written outside the theme (`text-gray-500`, `bg-[#ff6600]`). A value repeated more than 10 times is a theme token that is missing: propose it in the theme (`@theme`) rather than replacing it by hand. An isolated value is replaced by the closest token.
5. **`pages[].measure.rate`**: pages under 60 % go first.

## 3. Report

One table, by priority:

| Priority | Page | Gap | Where | Proposed fix |
|---|---|---|---|---|
| 1 | /pricing | `subscription_started` sent from the browser only | app/pricing/page.tsx:42 | Send it from the payment webhook |
| 2 | / | Hero button unmeasured | app/page.tsx:9 | `<Button cta="start_trial" location="hero">` |

Then, one line each: theme tokens that are missing, components the overlay does not cover yet.

## 4. Fix, only once agreed

- One PR per kind of gap (funnel, unmeasured elements, theme), never mixed.
- Install the overlay items the site needs (`init` prints the command), then switch imports from `components/ui/<name>` to `components/socle/<name>` only where something is measured.
- After a fix is live, run the audit again.

## Keep it measured afterwards

- An element left unmeasured on purpose gets a comment with its reason, on the line before it: `{/* socle-ignore untracked-element: <reason> */}`. The audit and `check` then skip it.
- `socle hook install`, at the root of the site's repo, makes Claude Code check every file it edits: a new button that sends nothing comes back to the agent right away.
- In CI, `socle check --github` annotates the pull request; `--sarif` feeds GitHub code scanning.

## What the audit does not see

- Dynamic values (`location={place}`): it sees the expression, not its possible values.
- Elements rendered by a third-party library or injected at runtime.
- Styles in plain CSS or CSS modules: the theme check reads Tailwind classes and inline styles only.
- What is actually received: for that, the runtime dispatches a `socle:track` DOM event for every event sent, and your tool has its own live view.
