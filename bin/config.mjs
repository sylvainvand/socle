// Site config: what socle needs to read any repo. `socle init` guesses it from the code; a person or an agent then checks it.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

// ---------------------------------------------------------------- defaults
// Calls that send an event, across the usual tools. The site's own wrappers are added by init (`tracking.calls`).
export const DEFAULT_CALLS = ['capture', 'captureWhenReady', 'track', 'trackEvent', 'trackDeclared', 'logEvent', 'sendEvent', 'plausible'];
export const DEFAULT_ATTRIBUTES = ['data-track'];
// Attributes some tools read straight from the HTML.
const KNOWN_ATTRIBUTES = ['data-track', 'data-umami-event', 'data-analytics', 'data-analytics-event', 'data-event', 'data-tracking', 'data-track-name', 'data-ph-capture-attribute'];
const TOOLS = {
  posthog: /^(posthog-js|posthog-node|posthog-react-native)$/,
  segment: /^(@segment\/analytics-next|@segment\/analytics-node|analytics-node)$/,
  amplitude: /^(@amplitude\/|amplitude-js)/,
  mixpanel: /^(mixpanel-browser|mixpanel)$/,
  ga4: /^(react-ga4|@next\/third-parties|ga-4-react)$/,
  gtm: /^(react-gtm-module|@next\/third-parties)$/,
  plausible: /^(plausible-tracker|next-plausible)$/,
  umami: /^(@umami\/)/,
  rudderstack: /^(@rudderstack\/)/,
  vercel: /^@vercel\/analytics$/,
};

const CODE_HINTS = {
  posthog: /posthog\.(init|capture)\(|i\.posthog\.com/,
  segment: /cdn\.segment\.com|analytics\.load\(/,
  amplitude: /amplitude\.(init|track)\(/,
  mixpanel: /mixpanel\.(init|track)\(/,
  ga4: /gtag\(\s*['"]config|googletagmanager\.com\/gtag/,
  gtm: /googletagmanager\.com\/gtm|dataLayer\.push\(/,
  plausible: /plausible\.io\/js/,
  umami: /umami\.(track|is)|data-website-id/,
};

// shadcn/ui components the Socle overlay can measure (registry/shadcn).
export const SHADCN_OVERLAY = ['button', 'tabs', 'select', 'radio-group', 'toggle-group', 'switch', 'accordion', 'navigation-menu', 'form', 'input', 'dialog'];

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'out', '.next', '.git', '.turbo', '.vercel', '.netlify']);

function files(dir, test, out = [], depth = 0) {
  if (depth > 12 || !existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = statOrNull(p);
    if (!st) continue;
    if (st.isDirectory()) files(p, test, out, depth + 1);
    else if (test(name, p)) out.push(p);
  }
  return out;
}

// A dangling symlink (a LICENSE linked into a folder that is not there) is skipped, not fatal.
export const statOrNull = (p) => {
  try {
    return statSync(p);
  } catch {
    return null;
  }
};

const readJSON = (p) => {
  try {
    // tsconfig allows comments and trailing commas.
    return JSON.parse(readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------- loading
export function loadConfig(file) {
  const cfg = readJSON(file);
  if (!cfg) throw new Error(`Unreadable config: ${file}`);
  return withDefaults(cfg, dirname(resolve(file)));
}

export function withDefaults(cfg, base) {
  const root = resolve(base, cfg.root ?? '.');
  return {
    ...cfg,
    root,
    src: resolve(root, cfg.src ?? 'src'),
    framework: cfg.framework ?? 'next-app',
    pages: cfg.pages ?? [],
    tracking: { calls: [], attributes: [], ...cfg.tracking },
    design: { ui: 'components/ui', ...cfg.design },
  };
}

// Import aliases from the nearest tsconfig/jsconfig (`"@/*": ["./src/*"]`), falling back to `@/` = src.
export function aliasesFor(src, root) {
  for (let d = src; d.startsWith(root) || d === root; d = dirname(d)) {
    for (const name of ['tsconfig.json', 'jsconfig.json']) {
      const ts = readJSON(join(d, name));
      const paths = ts?.compilerOptions?.paths;
      if (paths) {
        const baseUrl = resolve(d, ts.compilerOptions.baseUrl ?? '.');
        const out = [];
        for (const [k, v] of Object.entries(paths)) {
          if (!k.endsWith('/*') || !v?.[0]?.endsWith('/*')) continue;
          out.push([k.slice(0, -1), resolve(baseUrl, v[0].slice(0, -1)) + sep]);
        }
        if (out.length) return out.sort((a, b) => b[0].length - a[0].length);
      }
    }
    if (d === root || d === dirname(d)) break;
  }
  return [['@/', src + sep]];
}

// Simple globs relative to src: `ui/*.tsx`, `screens/**`, `routes/**/*.tsx`.
export function globFiles(src, patterns) {
  const all = files(src, (n) => /\.(tsx|jsx|ts|js)$/.test(n) && !/\.(test|spec|stories|d)\./.test(n));
  const toRe = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*') + '$');
  const res = patterns.map(toRe);
  return all.filter((f) => res.some((re) => re.test(relative(src, f).split(sep).join('/'))));
}

// ---------------------------------------------------------------- detection (init)
function appCandidates(root) {
  const pkgs = files(root, (n) => n === 'package.json');
  const out = [];
  for (const p of pkgs) {
    const pkg = readJSON(p);
    if (!pkg) continue;
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const dir = dirname(p);
    const ui = deps.next ? 'next' : deps.react && (deps['react-dom'] || deps.vite || deps['react-scripts'] || deps['@remix-run/react'] || deps['react-router-dom'] || deps['react-router']) ? 'react' : deps.vue ? 'vue' : deps.svelte ? 'svelte' : deps.astro ? 'astro' : null;
    if (ui) out.push({ dir, name: pkg.name ?? (relative(root, dir) || basename(root)), ui, deps });
  }
  return out;
}

function frameworkOf(app) {
  const { dir, ui } = app;
  if (ui === 'next') {
    for (const src of [join(dir, 'src'), dir]) {
      if (existsSync(join(src, 'app')) && files(join(src, 'app'), (n) => /^page\.(tsx|jsx|ts|js)$/.test(n)).length) return { framework: 'next-app', src };
      if (existsSync(join(src, 'pages'))) return { framework: 'next-pages', src };
    }
  }
  if (ui === 'react') {
    const src = existsSync(join(dir, 'src')) ? join(dir, 'src') : dir;
    // Usual screen folders; without them, a single page from the entry point (main.tsx), to refine in `pages`.
    const pagesDir = ['pages', 'routes', 'screens', 'views'].find((d) => existsSync(join(src, d)));
    return { framework: 'spa', src, pages: pagesDir ? [`${pagesDir}/**`] : [] };
  }
  return { framework: null, src: join(dir, 'src') };
}

// The site's own tracking wrappers, called with a snake_case event literal: a name that says it (track…, capture…, …Event),
// or a function defined in an analytics file (lib/analytics.ts, tracking/, posthog-server.ts…).
const ANALYTICS_FILE = /(^|[\\/._-])(analytics|tracking|telemetry|posthog(-server)?|segment|amplitude|mixpanel|gtm|datalayer)([\\/._-]|$)/i;
function trackingCalls(codeFiles, read) {
  const counts = {};
  const re = /\b([A-Za-z_$][\w$]*)\(\s*(?:[^'"()\n]{1,60},\s*)?['"]([a-z][a-z0-9]*(?:_[a-z0-9]+)+)['"]/g;
  for (const f of codeFiles) for (const m of read(f).matchAll(re)) counts[m[1]] = (counts[m[1]] ?? 0) + 1;
  const definedInAnalytics = new Set();
  for (const f of codeFiles.filter((p) => ANALYTICS_FILE.test(p))) {
    for (const m of read(f).matchAll(/(?:function\s+|(?:const|let)\s+)([A-Za-z_$][\w$]*)/g)) definedInAnalytics.add(m[1]);
  }
  const named = (n) => /^(capture|track)/i.test(n);
  return Object.entries(counts)
    .filter(([n]) => named(n) || definedInAnalytics.has(n))
    .filter(([n]) => !/^(require|import|describe|it|test|expect|get|set|has|t|i18n|translate|useTranslations)$/.test(n))
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k);
}

// Step guesses work on whole words of the event name (presign_upload is not a sign-up).
const w = (alt) => new RegExp(`(^|_)(${alt})(_|$)`);
// The six common steps of a funnel. Each site names the event that measures each step.
export const STEPS = [
  { id: 'visit', name: 'Visit' },
  { id: 'intent', name: 'Intent' },
  { id: 'signup', name: 'Sign-up' },
  { id: 'activation', name: 'Activation' },
  { id: 'revenue', name: 'Revenue' },
  { id: 'retention', name: 'Retention' },
];
const STEP_GUESS = [
  ['revenue', w('purchased?|paid|payment_succeeded|order_completed|checkout_completed|subscription_(started|created|renewed)|invoice_paid|charged')],
  ['intent', w('pricing(_page)?_viewed|checkout_started|plan_selected|upgrade_clicked|add_to_cart|signup_started')],
  ['signup', w('sign_?up|signed_up|account_created|registered|user_created|onboarding_completed')],
  ['activation', w('activated|account_activated|first_[a-z_]+|onboarding_finished|setup_completed')],
  ['retention', w('renewed|recharged|returned|retained|churned|cancell?ed')],
];

export function guessConversions(events) {
  const out = [{ step: 'visit', event: '$pageview', role: 'primary', value: null, metric: 'Unique visitors per day', source: 'socle init (to check)' }];
  const taken = new Set();
  const ui = /_(clicked|viewed|shown|opened|seen|dismissed|hovered)$/;
  for (const [step, re] of STEP_GUESS) {
    // A click or a view on a purchase says intent, not revenue. Primary: the most concrete event, then the most sent.
    const hits = events
      .filter((e) => !taken.has(e.name) && (re.test(e.name) ? !(step === 'revenue' && ui.test(e.name)) : step === 'intent' && ui.test(e.name) && STEP_GUESS[0][1].test(e.name)))
      .sort((a, b) => ui.test(a.name) - ui.test(b.name) || b.count - a.count);
    hits.forEach((e, i) => {
      taken.add(e.name);
      const money = e.keys.find((k) => /amount|price|value|cents|total|revenue/i.test(k)) ?? null;
      out.push({ step, event: e.name, role: i === 0 ? 'primary' : 'secondary', value: step === 'revenue' ? money : null, metric: '', source: 'socle init (to check)' });
    });
  }
  return out;
}

export function detect(root, { app: appArg, read, eventsOf }) {
  const apps = appCandidates(root);
  if (!apps.length) return { error: 'No React, Next, Vue, Svelte or Astro app found (no package.json depends on one).' };
  let app;
  if (appArg) app = apps.find((a) => resolve(a.dir) === resolve(root, appArg));
  else if (apps.length === 1) app = apps[0];
  if (!app) return { apps: apps.map((a) => ({ dir: relative(root, a.dir) || '.', name: a.name, ui: a.ui })) };
  const fw = frameworkOf(app);
  const allDeps = Object.assign({}, ...apps.map((a) => a.deps), readJSON(join(root, 'package.json'))?.dependencies);
  // The Socle runtime and overlay installed in the site are plumbing, not the site's own measure.
  const code = files(root, (n) => /\.(tsx|jsx|ts|js|mjs)$/.test(n) && !/\.(test|spec|stories|d)\./.test(n)).filter((f) => !/[\\/](lib[\\/]socle|components[\\/]socle)[\\/]/.test(f));
  // Tool found from dependencies, or from the code when the site loads the script or calls the ingestion API itself.
  const tools = Object.entries(TOOLS).filter(([k, re]) => Object.keys(allDeps).some((d) => re.test(d)) || code.some((f) => CODE_HINTS[k]?.test(read(f)))).map(([k]) => k);
  const calls = trackingCalls(code, read).filter((c) => !DEFAULT_CALLS.includes(c));
  const attrs = KNOWN_ATTRIBUTES.filter((a) => code.some((f) => fw.src && f.startsWith(fw.src) && read(f).includes(a + '=')));
  const events = eventsOf(code, [...DEFAULT_CALLS, ...calls]);
  // The site's shadcn/ui: the measured items to install are those whose original is already in components/ui.
  const uiDir = fw.src ? join(fw.src, 'components', 'ui') : null;
  const shadcn = existsSync(join(app.dir, 'components.json')) && uiDir && existsSync(uiDir)
    ? SHADCN_OVERLAY.filter((n) => existsSync(join(uiDir, n + '.tsx')) || existsSync(join(uiDir, n + '.jsx')))
    : [];
  return {
    shadcn,
    app: { dir: relative(root, app.dir) || '.', name: app.name, ui: app.ui },
    supported: Boolean(fw.framework),
    config: {
      site: (app.name ?? 'site').replace(/^@[^/]+\//, '').replace(/[^a-z0-9-]/gi, '-').toLowerCase(),
      name: app.name,
      root: '.',
      src: relative(root, fw.src) || '.',
      framework: fw.framework,
      pages: fw.pages ?? [],
      tracking: { tools, calls, attributes: attrs.length ? attrs : DEFAULT_ATTRIBUTES },
      design: { ui: 'components/ui' },
      plan: null,
      conversions: guessConversions(events),
    },
    events,
  };
}
