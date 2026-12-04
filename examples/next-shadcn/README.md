# Example: Next.js with shadcn/ui

A tiny Next.js App Router site for the audit, not a runnable app: two pages, a layout, a stand-in shadcn Button, the Socle overlay and runtime installed, and an API route that sends a conversion from the server. `test/smoke.mjs` runs the CLI on it.

```bash
node bin/socle.mjs init examples/next-shadcn --site example
node bin/socle.mjs audit --site example
node bin/socle.mjs conversions --site example
```
