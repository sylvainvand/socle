# Events

The runtime (`lib/socle/analytics.ts`) only sends events from a closed catalogue: the common events below, plus the ones a site declares (`<SocleAnalytics events={…} />`). Any other name is refused and never reaches your tool. A typo cannot create a new event.

## Common catalogue

| Event | Sent when | Keys | Sent by |
|---|---|---|---|
| `cta_clicked` | A call to action is clicked. | `cta`, `location` | `Button` with `cta` |
| `cta_viewed` | Half of the call to action is visible for 1 s, tab in front, once per page. | `cta`, `location` | `Button` with `cta` (`trackView={false}` to skip) |
| `nav_link_clicked` | A navigation link is clicked (menu, footer). | `target`, `location` | `NavigationMenuLink` with `navTarget` |
| `option_selected` | An option is picked, by click or keyboard. Nothing on first render. | `group`, `option`, `source` | `Tabs`, `Select`, `RadioGroup`, `ToggleGroup`, `Switch` with `group` |
| `faq_opened` | A question opens (not when it closes). | `question`, `location` | `Accordion` with `location` |
| `section_viewed` | A quarter of a `data-section` element is visible, once per id and page. | `section` | `data-section="pricing"` on any element |
| `scroll_depth_reached` | The page is scrolled to 25, 50, 75 and 100 %, once each per page. | `percent` | the runtime (`scrollDepth={false}` to turn off) |
| `promotion_viewed` | Half of a promotional block is visible for 1 s, once per page. | `promotion_id`, `creative`, `location`, `position`, `destination`, `destination_type` | `data-track-view` |
| `promotion_clicked` | The promotional block's button is clicked. | same as above | `data-track` |
| `form_started` | First change in a form, once until it is submitted. | `form`, `location` | `Form` with `name`, `Input` with `trackForm` |
| `form_submitted` | The server accepted the form. Never on click. | `form`, `location` | `Form` with `name`, or `formSubmitted()` after the response |
| `form_failed` | A submit did not go through: field errors (`invalid`) or the server said no (`refused`). | `form`, `location`, `reason`, `fields` | `Form` with `name`, or `formFailed()` |
| `dialog_opened` | A dialog opens, by its trigger or by code. Closing sends nothing. | `dialog`, `location` | `Dialog` with `dialog` |

## Keys

| Key | Meaning |
|---|---|
| `cta` | Code of the action offered: `start_trial`, `sign_up`, `book_demo`. |
| `location` | Where the element sits in the page: `hero`, `nav`, `pricing_plan`, `final_cta`. The same on view and click. |
| `target` | Code of the page a navigation link leads to: `pricing`, `docs`. |
| `group` | Code of the choice: `plan_period`, `use_case`, `language`. |
| `option` | Code of the option picked: `yearly`. For a Switch: `on` or `off`. |
| `source` | How or where the choice was made: `pricing_page`, `onboarding`. |
| `question` | Stable code of the FAQ item (the Accordion item `value`), never its text. |
| `section` | Id of the page section. |
| `percent` | Scroll step reached: 25, 50, 75 or 100. |
| `form` | Code of the form: `contact`, `newsletter`, `signup`. |
| `reason` | Why a submit failed: `invalid` (field errors) or `refused` (the server said no). |
| `fields` | Names of the fields in error, sorted, comma-separated: `email,password`. Names only, never values or messages. |
| `dialog` | Code of the dialog: `upgrade`, `book_demo`, `exit_offer`. |

## Naming rules

- Event names and keys in English, lowercase, `snake_case`: object then past-tense verb (`cta_clicked`, `form_submitted`).
- Values are stable codes, never labels: a copy change must not split a chart in two.
- Each key whose values repeat (`location`, `cta`, `target`) keeps a closed list per site. A new value is a decision, not a side effect.
- No personal data in properties: no email, no typed text, no URL with a query string.
- A conversion that matters (sign-up, payment) is sent from the server once it is certain, not from the click that starts it.

## Your own events

Declare them once, they join the catalogue:

```tsx
<SocleAnalytics
  capture={(e, p, o) => posthog.capture(e, p, o)}
  events={{ install_command_copied: { trigger: 'code', keys: { item: 'string', location: 'string' } } }}
/>
```

Then send them declaratively (`data-track="…"` plus `data-track-<key>` attributes, or the `trackAttrs()` helper) or from code with `track('install_command_copied', { item, location })`.
