#!/usr/bin/env node
// socle: reads the code of a React or Next.js site and tells, page by page, what is measured and what is not.
//
//   socle init <root> [--app <dir>] [--site <id>]           → socle/<id>.json (app shape, tools, guessed funnel: check it)
//   socle scan [<root>] --site <id> [--commit <ref>]         → socle/reports/<id>/pages.json  (tracking plan deduced per page)
//   socle audit [<root>] --site <id> [--commit <ref>]        → socle/reports/<id>/audit.json  (unmeasured elements, off-theme values)
//   socle conversions [<root>] --site <id> [--commit <ref>]  → socle/reports/<id>/conversions.json (where each conversion is sent)
//   socle check [<file>…] [--json | --github | --sarif]       → findings with a rule id, file and line; exit 2 when there are some
//   socle hook install [--shared]                             → Claude Code hook: each file the agent writes is checked
//
// Everything is written under ./socle in the current directory. --config <file> replaces --site. A root passed as argument
// replaces the config's root (handy to read a copy of the repo at a given commit). Read-only: nothing is written in the site.
// Shapes read: Next App Router, Next Pages Router, React SPA.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_ATTRIBUTES, DEFAULT_CALLS, STEPS, aliasesFor, detect, globFiles, loadConfig, statOrNull, withDefaults } from './config.mjs';

const WORK = resolve(process.cwd(), 'socle');
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : def;
};

// ---------------------------------------------------------------- files and imports
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statOrNull(p);
    if (!st) continue;
    if (st.isDirectory()) walk(p, out);
    else if (/\.(tsx|ts|jsx|js)$/.test(name) && !/\.(test|spec|stories)\./.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

// Settings of the site being read (config.mjs): import aliases, measure functions and attributes, component library folder.
let ALIASES = [];
let CALLS = DEFAULT_CALLS;
let ATTRS = DEFAULT_ATTRIBUTES;
let UI_PATH = 'components/ui';
let TOKEN_CLASS = /$^/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let TRACK_CALL, EVENT_CALL;
function configure(cfg) {
  ALIASES = aliasesFor(cfg.src, cfg.root);
  CALLS = [...new Set([...DEFAULT_CALLS, ...cfg.tracking.calls])];
  ATTRS = cfg.tracking.attributes.length ? cfg.tracking.attributes : DEFAULT_ATTRIBUTES;
  UI_PATH = cfg.design.ui;
  const names = CALLS.map(esc).join('|');
  // A handler counts as measured if it calls the measure; track…( is always recognised.
  TRACK_CALL = new RegExp(`\\b(?:${names}|track[A-Za-z]*|capture[A-Za-z]*)\\(|\\bgtag\\(\\s*['"]event|dataLayer\\.push\\(`);
  // The literal event name passed to a measure function (first argument, or second after an identifier).
  EVENT_CALL = new RegExp(`\\b(?:[\\w$]+\\.)?(?:${names})\\(\\s*(?:[\\w$.]+,\\s*)?['"]([A-Za-z0-9_ :.-]{2,80})['"]|\\bgtag\\(\\s*['"]event['"]\\s*,\\s*['"]([^'"]{2,80})['"]|dataLayer\\.push\\(\\s*\\{[^}]*?\\bevent\\s*:\\s*['"]([^'"]{2,80})['"]`, 'g');
  const tokens = themeTokens(cfg.src);
  TOKEN_CLASS = new RegExp(`\\b(?:bg|text|border|ring|fill|stroke|outline|decoration|divide)-(?:${tokens.map(esc).join('|')})(?:\\/\\d+)?\\b`, 'g');
}

function resolveImport(src, from, spec) {
  let base;
  const alias = ALIASES.find(([prefix]) => spec.startsWith(prefix));
  if (alias) base = join(alias[1], spec.slice(alias[0].length));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  for (const ext of ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts']) {
    const p = base + ext;
    if (statOrNull(p)?.isFile()) return p;
  }
  return null;
}

const cache = new Map();
function read(p) {
  if (!cache.has(p)) cache.set(p, readFileSync(p, 'utf8'));
  return cache.get(p);
}

function importsOf(src, file) {
  const text = read(file);
  const out = [];
  for (const m of text.matchAll(/(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const r = resolveImport(src, file, m[1] ?? m[2]);
    if (r) out.push(r);
  }
  return out;
}

// Files reached from an entry, without walking into the measurement plumbing itself.
function reach(src, entry, skip) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || skip(f)) continue;
    seen.add(f);
    stack.push(...importsOf(src, f));
  }
  return [...seen];
}

// ---------------------------------------------------------------- JSX tags
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;

function jsxTags(text) {
  const tags = [];
  const re = /<([A-Za-z][A-Za-z0-9.]*)[\s/>]/g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index;
    const prev = text.slice(Math.max(0, start - 1), start);
    if (/[A-Za-z0-9_)\]]/.test(prev)) continue; // a comparison or a TS generic, not a tag
    let depth = 0;
    let quote = null;
    let i = start + 1;
    for (; i < text.length; i++) {
      const c = text[i];
      if (quote) {
        if (c === quote && text[i - 1] !== '\\') quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    if (i - start > 4000) continue;
    const raw = text.slice(start, i + 1);
    tags.push({ name: m[1], raw, index: start, line: lineOf(text, start), attrs: parseAttrs(raw.slice(m[1].length + 1, -1)) });
  }
  return tags;
}

function parseAttrs(s) {
  const attrs = {};
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /\s|\//.test(s[i])) i++;
    if (s[i] === '{') {
      // {...spread}
      let d = 0;
      const st = i;
      for (; i < s.length; i++) {
        if (s[i] === '{') d++;
        else if (s[i] === '}' && --d === 0) break;
      }
      attrs['...'] = (attrs['...'] ?? '') + s.slice(st, i + 1);
      i++;
      continue;
    }
    const nm = /^[A-Za-z_:][-A-Za-z0-9_:.]*/.exec(s.slice(i));
    if (!nm) {
      i++;
      continue;
    }
    const name = nm[0];
    i += name.length;
    if (s[i] !== '=') {
      attrs[name] = true;
      continue;
    }
    i++;
    if (s[i] === '"' || s[i] === "'") {
      const q = s[i];
      const end = s.indexOf(q, i + 1);
      attrs[name] = { lit: s.slice(i + 1, end) };
      i = end + 1;
    } else if (s[i] === '{') {
      let d = 0;
      const st = i;
      for (; i < s.length; i++) {
        if (s[i] === '{') d++;
        else if (s[i] === '}' && --d === 0) break;
      }
      const expr = s.slice(st + 1, i).trim();
      const lit = /^(['"`])([^'"`$]*)\1$/.exec(expr);
      attrs[name] = lit ? { lit: lit[2] } : { expr };
      i++;
    }
  }
  return attrs;
}

// ---------------------------------------------------------------- reading one file
const val = (a) => (a === undefined ? undefined : a === true ? 'true' : a.lit !== undefined ? a.lit : `{${a.expr}}`);

// Socle overlay on shadcn/ui (registry/shadcn, imported from components/socle): it measures only when its props are set.
const choice = (a) => (a.group ? [{ event: 'option_selected', props: { group: val(a.group), source: val(a.source) } }] : []);
const OVERLAY = {
  Button: (a) => (a.cta ? ['cta_clicked', ...(val(a.trackView) === 'false' || val(a.trackView) === '{false}' ? [] : ['cta_viewed'])].map((event) => ({ event, props: { cta: val(a.cta), location: val(a.location) } })) : []),
  NavigationMenuLink: (a) => (a.navTarget ? [{ event: 'nav_link_clicked', props: { target: val(a.navTarget), location: val(a.location) } }] : []),
  Accordion: (a) => (a.location ? [{ event: 'faq_opened', props: { location: val(a.location) } }] : []),
  Form: (a) => (a.name ? ['form_started', 'form_submitted', 'form_failed'].map((event) => ({ event, props: { form: val(a.name), location: val(a.location) } })) : []),
  Input: (a) => (a.trackForm ? [{ event: 'form_started', props: { form: val(a.trackForm), location: val(a.location) } }] : []),
  Dialog: (a) => (a.dialog ? [{ event: 'dialog_opened', props: { dialog: val(a.dialog), location: val(a.location) } }] : []),
  Tabs: choice,
  Select: choice,
  RadioGroup: choice,
  ToggleGroup: choice,
  Switch: choice,
};
// Clickable components of a library (shadcn/ui or the overlay): counted like <button> and <a>.
const LIBRARY_INTERACTIVE = new Set(['Button', 'NavigationMenuLink']);
// What should be measured: links, buttons, accordions, form submission. Fields are not measured one by one (the
// measure is the submission, never the typing), and a submit button is covered by its <form>.
const INTERACTIVE = new Set(['a', 'button', 'Link', 'summary', 'form']);

// Theme colours: shadcn/ui's, plus every --color-* the site declares in an @theme block.
const SHADCN_TOKENS = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground', 'primary', 'primary-foreground',
  'secondary', 'secondary-foreground', 'muted', 'muted-foreground', 'accent', 'accent-foreground', 'destructive',
  'destructive-foreground', 'border', 'input', 'ring', 'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'sidebar',
  'sidebar-foreground', 'sidebar-primary', 'sidebar-primary-foreground', 'sidebar-accent', 'sidebar-accent-foreground',
  'sidebar-border', 'sidebar-ring',
];
function cssFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statOrNull(p)?.isDirectory()) cssFiles(p, out);
    else if (name.endsWith('.css')) out.push(p);
  }
  return out;
}
function themeTokens(src) {
  const names = new Set(SHADCN_TOKENS);
  if (!existsSync(src)) return [...names];
  for (const f of cssFiles(src)) {
    for (const block of read(f).matchAll(/@theme[^{]*\{([^}]*)\}/g)) {
      for (const [, name] of block[1].matchAll(/--color-([a-z0-9-]+)\s*:/g)) names.add(name);
    }
  }
  return [...names].sort((a, b) => b.length - a.length);
}
const TW_PALETTE = /\b(?:bg|text|border|ring|fill|stroke|from|to|via|outline|decoration|divide|placeholder)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)(?:-\d{2,3})?(?:\/\d+)?\b/g;
const ARBITRARY = /\b[a-z][a-z-]*-\[[^\]\s]+\]/g;
const HEX = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g;

function importedNames(text, pathRe, originalOf) {
  const names = new Set();
  for (const m of text.matchAll(new RegExp(`import\\s+(?:(\\w+)\\s*,?\\s*)?(?:\\{([^}]*)\\})?\\s*from\\s*['"]([^'"]*${pathRe}\\/[^'"]*)['"]`, 'g'))) {
    if (m[1]) names.add(m[1]);
    for (const part of (m[2] ?? '').split(',')) {
      const [orig, alias] = part.trim().split(/\s+as\s+/);
      if (!orig || orig.startsWith('type ')) continue;
      names.add((alias ?? orig).trim());
      if (alias) originalOf.set(alias.trim(), orig.trim());
    }
  }
  return names;
}

// Deliberate exceptions, written in the code next to what they waive:
//   {/* socle-ignore untracked-element: in-page anchor */}   → its own line and the next one
//   // socle-ignore-file off-theme-value: generated email template  → the whole file
// Several rules: `socle-ignore untracked-element, off-theme-value`. The reason after `:` is for the reader.
function ignoresOf(text) {
  const list = [];
  for (const m of text.matchAll(/socle-ignore(-file)?[ \t]+([a-z-]+(?:[ \t]*,[ \t]*[a-z-]+)*)/g)) {
    const line = lineOf(text, m.index);
    for (const rule of m[2].split(',').map((r) => r.trim())) list.push({ rule, line, file: Boolean(m[1]), used: false });
  }
  return {
    list,
    covers(rule, line) {
      const hit = list.filter((i) => i.rule === rule && (i.file || i.line === line || i.line + 1 === line));
      hit.forEach((i) => (i.used = true));
      return hit.length > 0;
    },
  };
}

// Comments blanked out (same length, same lines), so a `<button>` in a comment is not read as an element.
const blankComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/^([ \t]*)\/\/.*$/gm, (c, indent) => indent + ' '.repeat(c.length - indent.length));

function analyzeFile(src, file) {
  const text = read(file);
  const rel = relative(src, file);
  // A .ts file cannot hold JSX: a `<button>` there is HTML in a string (an email template), not an element of the page.
  const tags = /\.(tsx|jsx|js)$/.test(file) ? jsxTags(blankComments(text)) : [];
  const ignores = ignoresOf(text);
  const ignored = [];
  // Local name → original name, for a renamed import (import { Button as UiButton }).
  const originalOf = new Map();
  const uiNames = importedNames(text, esc(UI_PATH), originalOf);
  const overlayNames = importedNames(text, 'components\\/socle', originalOf);
  const uiUses = {};
  const events = [];
  const sections = [];
  let interactive = 0;
  let tracked = 0;
  const untracked = [];
  const trackedEls = [];
  const styling = { token: 0, offTheme: 0, findings: [] };
  // Ranges covered by a measured overlay component: a <form> inside a measured Form is measured by it (start, success,
  // failure); a button inside the DialogTrigger of a measured Dialog is measured by dialog_opened.
  const rangeOf = (t) => {
    const close = t.raw.endsWith('/>') ? -1 : text.indexOf('</' + t.name + '>', t.index);
    return [t.index, close < 0 ? t.index + t.raw.length : close];
  };
  const isOverlay = (t, name) => overlayNames.has(t.name) && (originalOf.get(t.name) ?? t.name) === name;
  const inside = (ranges, t) => ranges.some(([from, to]) => t.index > from && t.index < to);
  const formRanges = tags.filter((t) => isOverlay(t, 'Form') && t.attrs.name).map(rangeOf);
  const dialogRanges = tags.filter((t) => isOverlay(t, 'Dialog') && t.attrs.dialog).map(rangeOf);
  const triggerRanges = tags.filter((t) => isOverlay(t, 'DialogTrigger') && inside(dialogRanges, t)).map(rangeOf);

  // A clickable element inside another one (<a><Button>…</Button></a>) is one click: only the outer one is counted, and
  // it is measured when either of them is.
  const clicks = [];

  for (const t of tags) {
    const a = t.attrs;
    // Declarative attribute: data-track by default, or the site tool's own (data-umami-event…), keys as `<attribute>-<key>`.
    const attr = ATTRS.find((n) => a[n]) ?? 'data-track';
    const dt = a[attr];
    if (dt) {
      const props = {};
      for (const [k, v] of Object.entries(a)) if (k.startsWith(attr + '-') && k !== 'data-track-view') props[k.slice(attr.length + 1).replace(/-/g, '_')] = val(v);
      events.push({ event: val(dt), kind: 'click', via: attr, props, file: rel, line: t.line });
      if (a['data-track-view']) events.push({ event: val(a['data-track-view']), kind: 'view', via: 'data-track-view', props, file: rel, line: t.line });
    } else if (a['data-track-view']) {
      const props = {};
      for (const [k, v] of Object.entries(a)) if (k.startsWith('data-track-') && k !== 'data-track-view') props[k.slice(11).replace(/-/g, '_')] = val(v);
      events.push({ event: val(a['data-track-view']), kind: 'view', via: 'data-track-view', props, file: rel, line: t.line });
    }
    if (a['data-section']) sections.push({ id: val(a['data-section']), file: rel, line: t.line });
    const original = originalOf.get(t.name) ?? t.name;
    if (overlayNames.has(t.name) && OVERLAY[original]) {
      for (const e of OVERLAY[original](a)) events.push({ ...e, kind: 'component', via: 'socle/' + original, file: rel, line: t.line });
    }
    if (uiNames.has(t.name)) uiUses[original] = (uiUses[original] ?? 0) + 1;
    const libraryEl = LIBRARY_INTERACTIVE.has(original) && (uiNames.has(t.name) || overlayNames.has(t.name));
    const isInteractive = (INTERACTIVE.has(t.name) || libraryEl) && !((t.name === 'button' || original === 'Button') && val(a.type) === 'submit');
    const measured = isInteractive && Boolean(dt || (overlayNames.has(t.name) && (a.cta || a.navTarget)) || (t.name === 'form' && inside(formRanges, t)) || inside(triggerRanges, t) || (a['...'] && /track/i.test(a['...'])) || handlerTracks(text, a));
    const outer = isInteractive && t.name !== 'form' ? clicks.find((c) => t.index > c.range[0] && t.index < c.range[1]) : null;
    if (outer) {
      const i = untracked.indexOf(outer.rec);
      if (measured && i >= 0) {
        untracked.splice(i, 1);
        tracked++;
        trackedEls.push({ tag: outer.rec.tag, line: outer.rec.line });
      }
    } else if (isInteractive) {
      if (measured) {
        interactive++;
        tracked++;
        trackedEls.push({ tag: t.name, line: t.line });
        if (t.name !== 'form') clicks.push({ range: rangeOf(t), rec: null });
      } else if (ignores.covers('untracked-element', t.line)) {
        // Left unmeasured on purpose: neither counted against the page nor reported.
        ignored.push({ rule: 'untracked-element', tag: t.name, line: t.line });
      } else {
        interactive++;
        const rec = { tag: t.name, line: t.line, href: val(a.href) };
        untracked.push(rec);
        if (t.name !== 'form') clicks.push({ range: rangeOf(t), rec });
      }
    }
    for (const cls of classStrings(t)) {
      styling.token += (cls.match(TOKEN_CLASS) ?? []).length;
      for (const re of [TW_PALETTE, ARBITRARY]) {
        for (const m of cls.match(re) ?? []) {
          if (ignores.covers('off-theme-value', t.line)) continue;
          styling.offTheme++;
          styling.findings.push({ kind: re === TW_PALETTE ? 'palette' : 'arbitrary', value: m, line: t.line });
        }
      }
    }
    if (a.style && a.style !== true && a.style.expr) {
      for (const m of a.style.expr.match(HEX) ?? []) {
        if (ignores.covers('off-theme-value', t.line)) continue;
        styling.offTheme++;
        styling.findings.push({ kind: 'colour', value: m, line: t.line });
      }
    }
  }
  for (const m of text.matchAll(EVENT_CALL)) {
    events.push({ event: m[1] ?? m[2] ?? m[3], kind: 'code', via: 'track()', props: {}, file: rel, line: lineOf(text, m.index) });
  }
  return { file: rel, events, sections, interactive, tracked, untracked, trackedEls, styling, uiUses, ignored, ignores };
}

function classStrings(tag) {
  const out = [];
  for (const key of ['className', 'class']) {
    const a = tag.attrs[key];
    if (!a || a === true) continue;
    if (a.lit !== undefined) out.push(a.lit);
    else for (const m of a.expr.matchAll(/(['"`])([^'"`]*)\1/g)) out.push(m[2]);
  }
  return out;
}

// A handler counts as measured if it calls the measure (TRACK_CALL), directly or through a function of the same file.
function bodyOf(text, name) {
  const def = new RegExp(`(?:function\\s+${name}\\b|\\b(?:const|let)\\s+${name}\\s*=)`).exec(text);
  if (!def) return '';
  const open = text.indexOf('{', def.index);
  const arrow = text.indexOf('=>', def.index);
  // const f = () => capture(...): body without braces
  if (arrow >= 0 && (open < 0 || arrow < open) && !/^\s*\{/.test(text.slice(arrow + 2))) return text.slice(arrow, text.indexOf('\n', arrow));
  let d = 0;
  for (let i = open; i < text.length && i - open < 20000; i++) {
    if (text[i] === '{') d++;
    else if (text[i] === '}' && --d === 0) return text.slice(open, i);
  }
  return '';
}
// What a callback received as a prop is worth where it is passed in the same file: <StickyBanner onCta={() => handleCtaClick('sticky')} />.
function propValues(text, name) {
  const out = [];
  for (const m of text.matchAll(new RegExp(`\\b${name}=\\{`, 'g'))) {
    let d = 0;
    const st = m.index + m[0].length - 1;
    for (let i = st; i < text.length && i - st < 2000; i++) {
      if (text[i] === '{') d++;
      else if (text[i] === '}' && --d === 0) {
        out.push(text.slice(st + 1, i));
        break;
      }
    }
  }
  return out;
}
function exprTracks(text, expr, depth = 0) {
  if (TRACK_CALL.test(expr)) return true;
  if (depth > 2) return false;
  for (const [, name] of expr.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
    if (/^(?:e|ev|event|true|false|null|undefined|void|async|await|return|props)$/.test(name)) continue;
    const body = bodyOf(text, name);
    if (body ? exprTracks(text, body, depth + 1) : propValues(text, name).some((v) => v !== expr && exprTracks(text, v, depth + 1))) return true;
  }
  return false;
}
function handlerTracks(text, a) {
  for (const key of ['onClick', 'onChange', 'onToggle', 'onSubmit', 'onValueChange', 'onSelect']) {
    const h = a[key];
    if (h && h !== true && h.expr && exprTracks(text, h.expr)) return true;
  }
  return false;
}

// ---------------------------------------------------------------- pages
function routeOf(src, pageFile) {
  const r = relative(join(src, 'app'), dirname(pageFile)).split(sep);
  const parts = r.filter((p) => p && p !== '.' && p !== '[locale]' && !/^\(.*\)$/.test(p));
  return '/' + parts.join('/');
}

function layoutsFor(src, pageFile) {
  const out = [];
  let d = dirname(pageFile);
  const app = join(src, 'app');
  while (d.startsWith(app)) {
    const l = ['layout.tsx', 'layout.ts', 'template.tsx'].map((n) => join(d, n)).find(existsSync);
    if (l) out.unshift(l);
    if (d === app) break;
    d = dirname(d);
  }
  return out;
}

// Neither the measurement plumbing nor the overlay itself: their internal calls are not page events.
const SKIP = (f) => /[\\/](analytics|lib[\\/]analytics|lib[\\/]socle|components[\\/]socle)[\\/]/.test(f) || /\.(test|spec)\./.test(f);

function aggregate(results) {
  const agg = { events: [], sections: [], interactive: 0, tracked: 0, untracked: [], trackedEls: [], ignored: [], styling: { token: 0, offTheme: 0, findings: [] } };
  for (const r of results) {
    agg.events.push(...r.events);
    agg.ignored.push(...r.ignored.map((u) => ({ ...u, file: r.file })));
    agg.sections.push(...r.sections);
    agg.interactive += r.interactive;
    agg.tracked += r.tracked;
    agg.untracked.push(...r.untracked.map((u) => ({ ...u, file: r.file })));
    agg.trackedEls.push(...r.trackedEls.map((u) => ({ ...u, file: r.file })));
    agg.styling.token += r.styling.token;
    agg.styling.offTheme += r.styling.offTheme;
    agg.styling.findings.push(...r.styling.findings.map((f) => ({ ...f, file: r.file })));
  }
  return agg;
}

// Pages by app shape: Next App Router (app/**/page), Next Pages Router (pages/**), SPA (screen files or the entry point).
function pagesOf(cfg) {
  const src = cfg.src;
  const noExt = (f) => relative(src, f).split(sep).join('/').replace(/\.(tsx|ts|jsx|js)$/, '');
  if (cfg.framework === 'next-app') {
    return walk(join(src, 'app')).filter((f) => /[\\/]page\.(tsx|ts|jsx|js)$/.test(f)).sort()
      .map((file) => ({ file, route: routeOf(src, file), layouts: layoutsFor(src, file) }));
  }
  if (cfg.framework === 'next-pages') {
    const dir = join(src, 'pages');
    const appFile = ['_app.tsx', '_app.jsx', '_app.ts', '_app.js'].map((n) => join(dir, n)).find(existsSync);
    return walk(dir).filter((f) => !/[\\/]_(app|document|error)\.|[\\/]pages[\\/]api[\\/]/.test(f)).sort().map((file) => ({
      file,
      route: '/' + relative(dir, file).split(sep).join('/').replace(/\.(tsx|ts|jsx|js)$/, '').replace(/(^|\/)index$/, '').replace(/\[\.\.\.(\w+)\]/g, ':$1*').replace(/\[(\w+)\]/g, ':$1'),
      layouts: appFile ? [appFile] : [],
    }));
  }
  if (cfg.framework === 'spa') {
    const screens = cfg.pages.length ? globFiles(src, cfg.pages) : [];
    if (screens.length) return screens.sort().map((file) => ({ file, route: '/' + noExt(file), layouts: [] }));
    const entry = ['main.tsx', 'main.jsx', 'index.tsx', 'index.jsx', 'App.tsx', 'app.tsx', 'App.jsx'].map((n) => join(src, n)).find(existsSync);
    return entry ? [{ file: entry, route: '/', layouts: [] }] : [];
  }
  throw new Error(`Unsupported app shape: ${cfg.framework ?? 'unknown'} (next-app, next-pages or spa).`);
}

function scanSite(cfg) {
  const src = cfg.src;
  const byFile = new Map();
  const analyzed = (f) => {
    if (!byFile.has(f)) byFile.set(f, analyzeFile(src, f));
    return byFile.get(f);
  };
  const layoutFiles = new Set();
  const out = [];
  for (const { file: p, route, layouts } of pagesOf(cfg)) {
    const layoutReach = new Set(layouts.flatMap((l) => reach(src, l, SKIP)));
    layoutReach.forEach((f) => layoutFiles.add(f));
    const files = reach(src, p, SKIP).filter((f) => !layoutReach.has(f));
    const agg = aggregate(files.map(analyzed));
    out.push({ route, file: relative(src, p), files: files.map((f) => relative(src, f)).sort(), ...agg });
  }
  const layout = aggregate([...layoutFiles].map(analyzed));
  return { pages: out, layout: { files: [...layoutFiles].map((f) => relative(src, f)).sort(), ...layout }, files: [...byFile.values()] };
}

function writeReport(site, name, data) {
  const dir = join(WORK, 'reports', site);
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  writeFileSync(p, JSON.stringify(data, null, 1) + '\n');
  return relative(process.cwd(), p);
}

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 100);

// ---------------------------------------------------------------- conversions
// The whole repo (browser, API, workers): the conversions that matter are often sent from the server.
function codeFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || ['node_modules', 'dist', 'build', 'coverage', 'out'].includes(name)) continue;
    const p = join(dir, name);
    if (statOrNull(p)?.isDirectory()) codeFiles(p, out);
    else if (/\.(tsx?|jsx?|mjs|cjs)$/.test(name) && !/\.(test|spec|d)\.|\.stories\./.test(name)) out.push(p);
  }
  return out;
}

// Top-level keys of an object literal starting at text[start] === '{'. An expression instead: '(expression)'.
function literalKeys(text, start) {
  if (text[start] !== '{') return ['(expression)'];
  const keys = [];
  let depth = 0, quote = null, expectKey = true;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if ('{[('.includes(ch)) { depth++; if (depth === 1) expectKey = true; continue; }
    if ('}])'.includes(ch)) { depth--; if (depth === 0) break; continue; }
    if (depth !== 1) continue;
    if (ch === ',') { expectKey = true; continue; }
    if (!expectKey || /\s/.test(ch)) continue;
    const m = /^(\.\.\.)?\s*([A-Za-z_$][\w$]*)/.exec(text.slice(i, i + 80));
    if (m) { keys.push(m[1] ? '…' + m[2] : m[2]); i += m[0].length - 1; }
    expectKey = false;
  }
  return keys;
}

const SERVER_PATH = /(^|[\\/])(api|server|workers?|webhooks?|functions)([\\/]|\.|-)|route\.[jt]s$|posthog-server/;
const MONEY = /amount|price|value|cents|eur|usd|revenue|total/i;

// Object form of server SDKs: posthog.capture({ distinctId, event: 'x', properties: {…} }), analytics.track({ userId, event }).
const OBJECT_CALL = /\b([\w$.]*(?:capture|track))\s*\(\s*\{/g;
function objectCalls(text) {
  const out = [];
  for (const m of text.matchAll(OBJECT_CALL)) {
    const open = m.index + m[0].length - 1;
    let d = 0, end = open;
    for (let i = open; i < text.length && i - open < 4000; i++) {
      if (text[i] === '{') d++;
      else if (text[i] === '}' && --d === 0) { end = i; break; }
    }
    const body = text.slice(open, end + 1);
    const ev = /\bevent\s*:\s*['"]([A-Za-z0-9_ :.-]{2,80})['"]/.exec(body);
    if (!ev) continue;
    const id = /\b(distinctId|distinct_id|userId|anonymousId)\s*:\s*([^,}\n]+)/.exec(body);
    const props = /\bproperties\s*:\s*\{/.exec(body);
    out.push({ index: m.index, fn: m[1], event: ev[1], id: id ? id[2].trim() : null, keys: props ? literalKeys(body, props.index + props[0].length - 1) : [] });
  }
  return out;
}

// Every event sent in the repo, with its keys: the basis of the deduced plan (init) when the site has no plan yet.
function eventsOf(files, calls) {
  const names = calls.map(esc).join('|');
  const re = new RegExp(String.raw`\b(?:[\w$]+\.)?(?:${names})\s*\(\s*(?:([^'"()]{1,80}?),\s*)?['"]([A-Za-z0-9_ :.-]{2,80})['"]\s*(,\s*)?`, 'g');
  const by = {};
  for (const file of files) {
    const text = read(file);
    for (const m of text.matchAll(re)) {
      const e = (by[m[2]] ??= { name: m[2], count: 0, keys: new Set(), files: new Set() });
      e.count++;
      e.files.add(file);
      if (m[3]) literalKeys(text, m.index + m[0].length).forEach((k) => e.keys.add(k));
    }
    for (const o of objectCalls(text)) {
      const e = (by[o.event] ??= { name: o.event, count: 0, keys: new Set(), files: new Set() });
      e.count++;
      e.files.add(file);
      o.keys.forEach((k) => e.keys.add(k));
    }
  }
  return Object.values(by).sort((a, b) => a.name.localeCompare(b.name)).map((e) => ({ name: e.name, count: e.count, keys: [...e.keys], files: e.files.size }));
}

function conversionsReport(root, rows) {
  const names = [...new Set(rows.map((r) => r.event).filter((n) => !n.startsWith('$')))];
  const found = Object.fromEntries(names.map((n) => [n, []]));
  const call = new RegExp(String.raw`\b([A-Za-z_$][\w$.]*)\s*\(\s*(?:([^'"()]{1,80}?),\s*)?['"](${names.map(esc).join('|')})['"]\s*(,\s*)?`, 'g');
  for (const file of codeFiles(root)) {
    const text = read(file);
    if (!names.some((n) => text.includes(n)) && !text.includes('components/socle/')) continue;
    const rel = relative(root, file);
    for (const m of text.matchAll(call)) {
      const [whole, fn, firstArg, event, comma] = m;
      if (!/capture|track|emit|send|log/i.test(fn) && !CALLS.includes(fn.split('.').pop())) continue;
      found[event].push({
        file: rel,
        line: lineOf(text, m.index),
        via: fn,
        side: SERVER_PATH.test(rel) || /server/i.test(fn) ? 'server' : 'browser',
        id: firstArg ? firstArg.trim() : null,
        keys: comma ? literalKeys(text, m.index + whole.length) : [],
      });
    }
    for (const o of objectCalls(text)) {
      if (!found[o.event]) continue;
      found[o.event].push({ file: rel, line: lineOf(text, o.index), via: o.fn, side: SERVER_PATH.test(rel) || /server|node/i.test(o.fn) ? 'server' : 'browser', id: o.id, keys: o.keys });
    }
    // Measure declared in JSX: data-track / data-track-view, and overlay components (cta, group… props).
    if (!/\.(tsx|jsx)$/.test(file)) continue;
    const originalOf = new Map();
    const overlay = importedNames(text, 'components\\/socle', originalOf);
    for (const t of jsxTags(text)) {
      const a = t.attrs;
      const original = originalOf.get(t.name) ?? t.name;
      const declared = [a['data-track'], a['data-track-view']].filter(Boolean).map((v) => ({ event: val(v), via: 'data-track' }));
      if (overlay.has(t.name) && OVERLAY[original]) declared.push(...OVERLAY[original](a).map((e) => ({ event: e.event, via: 'socle/' + original, props: e.props })));
      for (const d of declared) {
        if (!found[d.event]) continue;
        const keys = d.props ? Object.keys(d.props) : Object.keys(a).filter((k) => k.startsWith('data-track-') && k !== 'data-track-view').map((k) => k.slice(11).replace(/-/g, '_'));
        found[d.event].push({ file: rel, line: t.line, via: d.via, side: 'browser', id: null, keys });
      }
    }
  }
  const events = rows.map((r) => {
    const builtIn = r.event.startsWith('$');
    const sent = builtIn ? [] : found[r.event];
    const status = builtIn ? 'built_in' : sent.length ? 'sent' : 'missing';
    const warnings = [];
    const keys = [...new Set(sent.flatMap((e) => e.keys))];
    if (r.step === 'revenue' && status === 'sent') {
      const opaque = keys.some((k) => k.startsWith('…') || k === '(expression)');
      if (r.value && !keys.includes(r.value) && !opaque) warnings.push(`No call sends the amount key "${r.value}".`);
      if (!r.value && !opaque && !keys.some((k) => MONEY.test(k))) warnings.push('No amount sent: revenue is counted, not measured.');
      if (r.role === 'primary' && sent.every((e) => e.side === 'browser')) warnings.push('Payment counted in the browser only: lost when the success page does not show (blocker, closed tab). Send it from the server too.');
    }
    for (const e of sent) if (e.id && /email/i.test(e.id)) warnings.push(`${e.file}:${e.line}: the id sent to the tool is an email (${e.id}), which is personal data.`);
    return { ...r, status, keys, sent, warnings: [...new Set(warnings)] };
  });
  const steps = STEPS.map((s) => {
    const ls = events.filter((l) => l.step === s.id);
    const ok = (l) => l.status !== 'missing';
    const status = ls.some((l) => l.role === 'primary' && ok(l)) ? 'measured' : ls.some(ok) ? 'partial' : 'gap';
    return { id: s.id, name: s.name, status, primary: ls.filter((l) => l.role === 'primary').map((l) => l.event) };
  });
  return { steps, events };
}

// ---------------------------------------------------------------- check: findings file by file, for agents and CI
// The audit reads a whole site and writes a report; check reads the files it is given and prints findings, each with a
// stable rule id, so a hook can hand them to an agent right after an edit and a CI can annotate a pull request.
const RULES = {
  'untracked-element': 'A link, button or form that sends no event.',
  'off-plan-event': 'An event sent in the code that the plan of the site config does not list.',
  'off-theme-value': 'A colour or size written outside the theme. Opt-in: "check": { "on": ["off-theme-value"] }.',
  'unused-ignore': 'A socle-ignore comment that waives nothing.',
};
const CODE_FILE = (f) => /\.(tsx|jsx|ts|js)$/.test(f) && !/\.(test|spec|stories)\.|\.d\.ts$/.test(f) && !SKIP(f);

function untrackedMessage(u) {
  const what = u.href ? `<${u.tag} href="${u.href}">` : `<${u.tag}>`;
  const fix =
    u.tag === 'form' ? 'wrap it in the overlay Form (components/socle/form) with name and location'
    : ['a', 'Link', 'NavigationMenuLink'].includes(u.tag) ? 'add data-track="nav_link_clicked" with data-track-target and data-track-location, or use the overlay NavigationMenuLink with navTarget'
    : u.tag === 'summary' ? 'use the overlay Accordion with location, or add data-track'
    : 'use the overlay Button (components/socle/button) with cta and location, add data-track, or call the measure in its handler';
  return `${what} sends no event: ${fix}.`;
}

function checkFile(cfg, file, { unusedIgnores }) {
  const r = analyzeFile(cfg.src, file);
  // off-theme-value is opt-in: on a site whose design system is the raw Tailwind palette, every class would be a finding.
  const off = new Set([...(cfg.check?.off ?? []), ...(cfg.check?.on?.includes('off-theme-value') ? [] : ['off-theme-value'])]);
  const plan = Array.isArray(cfg.plan) && cfg.plan.length ? new Set(cfg.plan) : null;
  const out = new Map();
  const add = (rule, line, message) => {
    if (!off.has(rule)) out.set(`${rule}:${line}:${message}`, { rule, site: cfg.site, file, line, message });
  };
  for (const u of r.untracked) add('untracked-element', u.line, untrackedMessage(u));
  for (const f of r.styling.findings) add('off-theme-value', f.line, `${f.value} is outside the theme: use a theme token, or add the value to @theme if it repeats.`);
  if (plan) {
    for (const e of r.events) {
      if (e.event.startsWith('{') || e.event.startsWith('$') || plan.has(e.event) || r.ignores.covers('off-plan-event', e.line)) continue;
      add('off-plan-event', e.line, `"${e.event}" is sent but not in the plan of socle/${cfg.site}.json: add it to "plan", or stop sending it.`);
    }
  }
  if (unusedIgnores) {
    for (const i of r.ignores.list) {
      if (!RULES[i.rule]) add('unused-ignore', i.line, `socle-ignore names an unknown rule "${i.rule}" (${Object.keys(RULES).join(', ')}).`);
      else if (!i.used && !off.has(i.rule)) add('unused-ignore', i.line, `socle-ignore ${i.rule} waives nothing any more: remove it.`);
    }
  }
  return [...out.values()];
}

// Site configs of a project: --config <file>, --site <id>, else every socle/*.json in the directory.
function configsIn(dir) {
  const work = join(dir, 'socle');
  const file = opt('config') ? resolve(opt('config')) : opt('site') ? join(work, opt('site') + '.json') : null;
  if (file) return [loadConfig(file)];
  if (!existsSync(work)) return [];
  return readdirSync(work)
    .filter((n) => n.endsWith('.json'))
    .flatMap((n) => {
      try {
        const c = loadConfig(join(work, n));
        return c.site ? [c] : [];
      } catch {
        return [];
      }
    });
}
const siteOf = (configs, file) => configs.filter((c) => file.startsWith(c.src + sep)).sort((a, b) => b.src.length - a.src.length)[0];

function runCheck(configs, files, opts) {
  const groups = new Map();
  const skipped = [];
  for (const f of files) {
    const cfg = siteOf(configs, f);
    // The component library itself (components/ui): its <button> is measured where it is used, not where it is defined.
    const library = cfg && f.split(sep).join('/').includes('/' + cfg.design.ui.replace(/^\/|\/$/g, '') + '/');
    if (!cfg || library || !CODE_FILE(f) || !existsSync(f)) skipped.push(f);
    else groups.set(cfg, [...(groups.get(cfg) ?? []), f]);
  }
  const findings = [];
  let checked = 0;
  for (const [cfg, list] of groups) {
    configure(cfg);
    for (const f of list) {
      findings.push(...checkFile(cfg, f, opts));
      checked++;
    }
  }
  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { findings, skipped, checked };
}

// Path for display and annotations: relative to the directory, or absolute when the file is outside it.
const posix = (base, f) => {
  const r = relative(base, f);
  return (r.startsWith('..') ? f : r).split(sep).join('/');
};
const ghData = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const ghProp = (s) => ghData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

function sarifLog(findings, base) {
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'socle',
          informationUri: 'https://github.com/sylvainvand/socle',
          rules: Object.entries(RULES).map(([id, text]) => ({ id, shortDescription: { text } })),
        },
      },
      invocations: [{ executionSuccessful: true }],
      results: findings.map((f) => ({
        ruleId: f.rule,
        level: 'warning',
        message: { text: f.message },
        locations: [{ physicalLocation: { artifactLocation: { uri: relative(base, f.file).startsWith('..') ? pathToFileURL(f.file).href : posix(base, f.file) }, region: { startLine: f.line } } }],
      })),
    }],
  };
}

// Claude Code hook (PostToolUse on Write|Edit|MultiEdit): checks the file the agent just wrote and hands the findings
// back to it. Silent when the project has no socle config, when the file is outside a site, or when it is clean. The same
// findings on the same file are given once: an agent that leaves them on purpose is not told again until they change.
async function hook() {
  let input = {};
  try {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    process.exit(0);
  }
  const dir = resolve(input.cwd ?? process.cwd());
  const target = input.tool_input?.file_path ?? input.tool_input?.path;
  if (!target) process.exit(0);
  const file = resolve(dir, target);
  const configs = configsIn(dir);
  if (!configs.length) process.exit(0);
  const { findings, checked } = runCheck(configs, [file], { unusedIgnores: true });
  if (!checked) process.exit(0);
  const cacheFile = join(tmpdir(), `socle-hook-${createHash('sha1').update(dir).digest('hex').slice(0, 12)}.json`);
  let seen = {};
  try {
    seen = JSON.parse(readFileSync(cacheFile, 'utf8'));
  } catch {}
  const sig = createHash('sha1').update(findings.map((f) => f.rule + ' ' + f.message).sort().join('\n')).digest('hex');
  const repeat = findings.length > 0 && seen[file] === sig;
  if (findings.length) seen[file] = sig;
  else delete seen[file];
  writeFileSync(cacheFile, JSON.stringify(seen));
  if (!findings.length || repeat) process.exit(0);
  const rules = [...new Set(findings.map((f) => f.rule))].join(', ');
  process.stderr.write([
    `Socle: ${posix(dir, file)} has ${findings.length} measurement finding${findings.length > 1 ? 's' : ''} (${rules}).`,
    ...findings.map((f) => `  line ${f.line}  ${f.rule}  ${f.message}`),
    'Fix them before calling the work done. When one is deliberate, say why on the line before it:',
    '  {/* socle-ignore <rule>: <reason> */}  in JSX, or  // socle-ignore <rule>: <reason>',
    'These findings are not repeated until they change.',
  ].join('\n') + '\n');
  process.exit(2);
}

// Writes the hook into the project's Claude Code settings. Personal by default (.claude/settings.local.json, with this
// copy of socle); --shared writes .claude/settings.json with an npx command any teammate can run.
function installHook() {
  const shared = args.includes('--shared');
  const self = fileURLToPath(import.meta.url);
  const command = opt('command') ?? (shared || /[\\/]_npx[\\/]/.test(self) ? 'npx -y github:sylvainvand/socle hook' : `node ${JSON.stringify(self)} hook`);
  const file = join(process.cwd(), '.claude', shared ? 'settings.json' : 'settings.local.json');
  let settings = {};
  if (existsSync(file)) {
    try {
      settings = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      console.error(`${file} is not valid JSON: fix it first, nothing was written.`);
      process.exit(1);
    }
  }
  const isSocle = (h) => typeof h.command === 'string' && h.command.includes('socle') && h.command.trim().endsWith(' hook');
  settings.hooks ??= {};
  const list = (settings.hooks.PostToolUse ?? []).map((e) => ({ ...e, hooks: (e.hooks ?? []).filter((h) => !isSocle(h)) })).filter((e) => e.hooks.length);
  list.push({ matcher: 'Write|Edit|MultiEdit', hooks: [{ type: 'command', command, timeout: 30 }] });
  settings.hooks.PostToolUse = list;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  const sites = configsIn(process.cwd()).map((c) => c.site);
  console.log([
    `Hook written in ${relative(process.cwd(), file)}: ${command}`,
    sites.length ? `It checks the files of ${sites.join(', ')} after each edit.` : 'No socle/*.json here yet: run `socle init .` first, the hook stays silent until then.',
    'Reload Claude Code (or open /hooks) for it to take effect.',
  ].join('\n'));
}

// ---------------------------------------------------------------- site config
// --config <file>, else socle/<site>.json in the current directory. A root passed as argument replaces the config's root.
function siteConfig() {
  const pos = args[1] && !args[1].startsWith('--') ? resolve(args[1]) : null;
  const site = opt('site');
  const file = opt('config') ?? (site && existsSync(join(WORK, site + '.json')) ? join(WORK, site + '.json') : null);
  if (!file) return null;
  const cfg = loadConfig(file);
  if (site && cfg.site !== site) throw new Error(`Config ${file} describes site ${cfg.site}, not ${site}.`);
  if (pos) {
    const srcRel = relative(cfg.root, cfg.src);
    cfg.root = pos;
    cfg.src = resolve(pos, srcRel);
  }
  return cfg;
}

const USAGE = (c) => `Usage: socle ${c} [<repo root>] --site <id> (socle/<id>.json, written by socle init) | --config <file> [--commit <ref>]`;

// ---------------------------------------------------------------- commands
if (cmd === 'init') {
  const root = args[1] && !args[1].startsWith('--') ? resolve(args[1]) : null;
  if (!root || !existsSync(root)) {
    console.error('Usage: socle init <repo root> [--app <app folder>] [--site <id>] [--out <file>]');
    process.exit(2);
  }
  const found = detect(root, { app: opt('app'), read, eventsOf });
  if (found.error) {
    console.error(found.error);
    process.exit(1);
  }
  if (found.apps) {
    console.log(`Several apps in this repo, pick one with --app:\n${found.apps.map((a) => `  --app ${a.dir}   ${a.name} (${a.ui})`).join('\n')}`);
    process.exit(2);
  }
  const cfg = found.config;
  if (opt('site')) cfg.site = opt('site');
  const out = resolve(opt('out') ?? join(WORK, cfg.site + '.json'));
  cfg.root = relative(dirname(out), root) || '.';
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(cfg, null, 2) + '\n');
  const ev = found.events;
  console.log([
    `${cfg.site}: ${found.app.name} (${found.app.dir}), ${cfg.framework ?? 'shape not supported by the page scan'}, src ${cfg.src}.`,
    `Analytics tools: ${cfg.tracking.tools.join(', ') || 'none found in dependencies'}. Site functions: ${cfg.tracking.calls.join(', ') || 'none beyond the usual names'}. Attributes: ${cfg.tracking.attributes.join(', ')}.`,
    `${ev.length} events sent in the code, ${ev.filter((e) => e.keys.length).length} with keys.`,
    `Guessed funnel: ${STEPS.map((s) => `${s.id} ${cfg.conversions.filter((c) => c.step === s.id && c.role === 'primary').map((c) => c.event).join('') || '—'}`).join(' · ')}.`,
    found.shadcn.length
      ? `shadcn/ui: ${found.shadcn.join(', ')} can be measured. Install: npx shadcn@latest add @socle/tracked-provider ${found.shadcn.map((n) => '@socle/tracked-' + n).join(' ')}`
      : 'shadcn/ui: no measurable component found in components/ui.',
    `→ ${relative(process.cwd(), out)}. Check it: the funnel is guessed from event names.`,
  ].join('\n'));
} else if (cmd === 'scan' || cmd === 'audit') {
  const cfg = siteConfig();
  if (!cfg) {
    console.error(USAGE(cmd));
    process.exit(2);
  }
  configure(cfg);
  const site = cfg.site;
  const commit = opt('commit', 'local');
  const { pages, layout, files } = scanSite(cfg);
  // A plan is optional: the event names the site intends to send. Without it, the plan is what the code sends.
  const plan = Array.isArray(cfg.plan) && cfg.plan.length ? new Set(cfg.plan) : null;
  const shape = (x) => ({
    events: x.events.map(({ event, kind, via, props, file, line }) => ({ event, kind, via, props, file, line })),
    sections: x.sections,
    measure: { interactive: x.interactive, tracked: x.tracked, rate: pct(x.tracked, x.interactive) },
    styling: { token: x.styling.token, offTheme: x.styling.offTheme, rate: pct(x.styling.token, x.styling.token + x.styling.offTheme) },
    untracked: x.untracked.map(({ file, line, tag, href }) => ({ file, line, tag, href })),
    offThemeTop: Object.entries(x.styling.findings.reduce((acc, f) => ((acc[f.value] = (acc[f.value] ?? 0) + 1), acc), {}))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([value, count]) => ({ value, count })),
  });

  if (cmd === 'scan') {
    const report = {
      site,
      commit,
      scannedAt: new Date().toISOString(),
      layout: { files: layout.files, ...shape(layout) },
      pages: pages.map((p) => ({ route: p.route, file: p.file, files: p.files, ...shape(p) })),
    };
    const out = writeReport(site, 'pages.json', report);
    const evs = new Set(pages.flatMap((p) => p.events.map((e) => e.event)).concat(layout.events.map((e) => e.event)));
    console.log(`${site}: ${pages.length} pages, ${evs.size} distinct events, ${pages.reduce((n, p) => n + p.sections.length, 0)} sections → ${out}`);
  } else {
    const allEvents = pages.flatMap((p) => p.events).concat(layout.events);
    const inCode = new Set(allEvents.map((e) => e.event).filter((e) => !e.startsWith('{')));
    const offPlan = plan ? [...inCode].filter((e) => !plan.has(e)).sort() : [];
    const notInCode = plan ? [...plan].filter((e) => !e.startsWith('$') && !inCode.has(e)).sort() : [];
    const dedupe = (arr, key) => [...new Map(arr.map((x) => [key(x), x])).values()];
    const untracked = dedupe(pages.flatMap((p) => p.untracked).concat(layout.untracked), (u) => u.file + ':' + u.line);
    const off = dedupe(pages.flatMap((p) => p.styling.findings).concat(layout.styling.findings), (f) => f.file + ':' + f.line + ':' + f.value);
    const offByValue = {};
    for (const f of off) offByValue[f.value] = (offByValue[f.value] ?? 0) + 1;
    const ui = {};
    for (const f of files) for (const [n, c] of Object.entries(f.uiUses)) ui[n] = (ui[n] ?? 0) + c;
    const report = {
      site,
      commit,
      auditedAt: new Date().toISOString(),
      framework: cfg.framework,
      plan: Boolean(plan),
      summary: {
        pages: pages.length,
        interactive: untracked.length + dedupe(pages.flatMap((p) => p.trackedEls).concat(layout.trackedEls), (u) => u.file + ':' + u.line).length,
        untracked: untracked.length,
        ignored: dedupe(pages.flatMap((p) => p.ignored).concat(layout.ignored), (u) => u.file + ':' + u.line).length,
        offTheme: off.length,
        offPlan: offPlan.length,
        notInCode: notInCode.length,
      },
      pages: pages.map((p) => ({ route: p.route, measure: shape(p).measure, styling: shape(p).styling })),
      layout: { measure: shape(layout).measure, styling: shape(layout).styling },
      components: Object.fromEntries(Object.entries(ui).sort((a, b) => b[1] - a[1])),
      findings: {
        offPlan: offPlan.map((e) => ({ event: e, where: allEvents.filter((x) => x.event === e).slice(0, 3).map((x) => x.file + ':' + x.line) })),
        notInCode,
        untracked: untracked.sort((a, b) => (a.file + a.line).localeCompare(b.file + b.line)),
        offTheme: Object.entries(offByValue).sort((a, b) => b[1] - a[1]).map(([value, count]) => {
          const first = off.find((f) => f.value === value);
          return { value, count, kind: first.kind, example: first.file + ':' + first.line };
        }),
      },
    };
    const out = writeReport(site, 'audit.json', report);
    const s = report.summary;
    console.log(`${site}: ${s.untracked} of ${s.interactive} clickable elements unmeasured, ${s.offTheme} off-theme values, ${plan ? `${s.offPlan} events off plan, ${s.notInCode} planned events not found in the code` : 'no plan for this site (the deduced plan is in pages.json)'} → ${out}`);
  }
} else if (cmd === 'conversions') {
  const cfg = siteConfig();
  const rows = cfg?.conversions ?? [];
  if (!cfg || !existsSync(cfg.root) || !rows.length) {
    console.error(USAGE('conversions') + ' (the funnel is the `conversions` list of the site config)');
    process.exit(2);
  }
  configure(cfg);
  const site = cfg.site;
  const { steps, events } = conversionsReport(cfg.root, rows);
  const report = { site, commit: opt('commit', 'local'), checkedAt: new Date().toISOString(), steps, events };
  const out = writeReport(site, 'conversions.json', report);
  const measured = steps.filter((e) => e.status === 'measured').length;
  const missing = [...new Set(events.filter((l) => l.status === 'missing').map((l) => l.event))];
  const warnings = events.reduce((n, l) => n + l.warnings.length, 0);
  console.log(`${site}: ${measured}/${steps.length} steps measured, ${missing.length} funnel events missing from the code${missing.length ? ` (${missing.join(', ')})` : ''}, ${warnings} warnings → ${out}`);
} else if (cmd === 'check') {
  // Exit codes: 0 clean, 2 findings, 1 nothing could be checked.
  const VALUED = new Set(['--site', '--config']);
  const files = [];
  for (let i = 1; i < args.length; i++) {
    if (VALUED.has(args[i])) i++;
    else if (!args[i].startsWith('--')) files.push(resolve(args[i]));
  }
  let result;
  try {
    const configs = configsIn(process.cwd());
    if (!configs.length) {
      console.error('Usage: socle check [<file>…] [--site <id> | --config <file>] [--json | --github | --sarif] [--report-unused-ignores]\nNo socle/*.json here: run `socle init <root>` first.');
      process.exit(1);
    }
    const targets = files.length ? files : configs.flatMap((c) => (existsSync(c.src) ? walk(c.src) : []));
    result = runCheck(configs, targets, { unusedIgnores: args.includes('--report-unused-ignores') });
  } catch (e) {
    console.error(`socle check: ${e.message}`);
    process.exit(1);
  }
  const { findings, skipped, checked } = result;
  const base = process.cwd();
  if (files.length) for (const f of skipped) console.error(`skipped ${posix(base, f)}: not a code file of a site in socle/*.json`);
  if (!checked) {
    console.error('Nothing checked.');
    process.exit(1);
  }
  if (args.includes('--sarif')) console.log(JSON.stringify(sarifLog(findings, base), null, 1));
  else if (args.includes('--json')) console.log(JSON.stringify({ checked, findings: findings.map((f) => ({ ...f, file: posix(base, f.file) })) }, null, 1));
  else if (args.includes('--github')) for (const f of findings) console.log(`::warning file=${ghProp(posix(base, f.file))},line=${f.line},title=${ghProp('socle/' + f.rule)}::${ghData(f.message)}`);
  else {
    for (const f of findings) console.log(`${posix(base, f.file)}:${f.line}  ${f.rule}  ${f.message}`);
    const by = Object.entries(findings.reduce((acc, f) => ((acc[f.rule] = (acc[f.rule] ?? 0) + 1), acc), {})).map(([r, n]) => `${n} ${r}`);
    console.log(`${checked} file${checked > 1 ? 's' : ''} checked, ${findings.length ? `${findings.length} findings (${by.join(', ')})` : 'no findings'}.`);
  }
  process.exit(findings.length ? 2 : 0);
} else if (cmd === 'hook') {
  if (args[1] === 'install') installHook();
  else await hook();
} else {
  console.log('Commands: init <root> · scan [<root>] --site <id> · audit [<root>] --site <id> · conversions [<root>] --site <id> · check [<file>…] · hook install [--shared]');
  process.exit(cmd ? 2 : 0);
}
