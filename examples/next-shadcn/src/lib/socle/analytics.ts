/**
 * Socle measurement runtime: clicks and views declared in HTML (data-track, data-track-view), sections
 * (data-section), scroll depth, and events sent from code. Tool-agnostic: you pass the capture function.
 */

export type KeyType = 'string' | 'int' | 'number' | 'bool';
export interface EventSpec {
  trigger: 'click' | 'view' | 'code';
  keys: Record<string, KeyType>;
}
export type Capture = (event: string, properties: Record<string, unknown>, options?: { transport?: 'sendBeacon' }) => void;

export interface AnalyticsOptions {
  /** Adapter to your tool: (e, p, o) => posthog.capture(e, p, o). Defaults to window.posthog. */
  capture?: Capture;
  /** The site's own events, added to the common catalogue. A name outside the catalogue is refused. */
  events?: Record<string, EventSpec>;
  viewThreshold?: number;
  viewDelayMs?: number;
  sectionThreshold?: number;
  scrollDepth?: boolean;
  debug?: boolean;
  root?: Document;
}

/** Common catalogue: the events every site shares. Documented in docs/events.md. */
export const CATALOG: Record<string, EventSpec> = {
  cta_clicked: { trigger: 'click', keys: { cta: 'string', location: 'string' } },
  cta_viewed: { trigger: 'view', keys: { cta: 'string', location: 'string' } },
  nav_link_clicked: { trigger: 'click', keys: { target: 'string', location: 'string' } },
  section_viewed: { trigger: 'code', keys: { section: 'string' } },
  scroll_depth_reached: { trigger: 'code', keys: { percent: 'int' } },
  promotion_viewed: { trigger: 'view', keys: { promotion_id: 'string', creative: 'string', location: 'string', position: 'int', destination: 'string', destination_type: 'string' } },
  promotion_clicked: { trigger: 'click', keys: { promotion_id: 'string', creative: 'string', location: 'string', position: 'int', destination: 'string', destination_type: 'string' } },
  option_selected: { trigger: 'code', keys: { group: 'string', option: 'string', source: 'string' } },
  faq_opened: { trigger: 'code', keys: { question: 'string', location: 'string' } },
  form_submitted: { trigger: 'code', keys: { form: 'string', location: 'string' } },
  form_started: { trigger: 'code', keys: { form: 'string', location: 'string' } },
  form_failed: { trigger: 'code', keys: { form: 'string', location: 'string', reason: 'string', fields: 'string' } },
  dialog_opened: { trigger: 'code', keys: { dialog: 'string', location: 'string' } },
};

type Pending = [string, Record<string, unknown>, { transport?: 'sendBeacon' } | undefined];
const state: { started: boolean; capture: Capture | null; catalog: Record<string, EventSpec>; options: Required<Pick<AnalyticsOptions, 'viewThreshold' | 'viewDelayMs' | 'sectionThreshold' | 'scrollDepth' | 'debug'>>; pending: Pending[] } = {
  started: false,
  capture: null,
  catalog: { ...CATALOG },
  options: { viewThreshold: 0.5, viewDelayMs: 1000, sectionThreshold: 0.25, scrollDepth: true, debug: false },
  pending: [],
};

const toSnake = (name: string): string => name.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

/** data-track-promotion-id="spring" → { promotion_id: "spring" } */
export function readTrackProperties(dataset: DOMStringMap): Record<string, string> {
  const props: Record<string, string> = {};
  for (const [key, value] of Object.entries(dataset)) {
    if (!key.startsWith('track') || key === 'track' || key === 'trackView' || value === undefined) continue;
    const rest = key.slice(5);
    props[toSnake(rest.charAt(0).toLowerCase() + rest.slice(1))] = value;
  }
  return props;
}

/** data-track-* attributes to spread on an element. A key without a value is left out. */
export function trackAttrs(props: Record<string, string | number | undefined | null>): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === '') continue;
    attrs['data-track-' + k.replace(/_/g, '-')] = String(v);
  }
  return attrs;
}

function normalize(event: string, props: Record<string, unknown>): Record<string, unknown> {
  const spec = state.catalog[event];
  const out: Record<string, unknown> = {};
  for (const [k, raw] of Object.entries(props)) {
    if (raw === undefined || raw === null || raw === '') continue;
    const type = spec?.keys[k];
    let v: unknown = raw;
    if (type === 'int') {
      const n = parseInt(String(raw), 10);
      if (Number.isNaN(n)) continue;
      v = n;
    } else if (type === 'string') v = String(raw);
    out[k] = v;
  }
  return out;
}

const isEnabled = (): boolean => typeof navigator === 'undefined' || navigator.webdriver !== true;

function defaultCapture(event: string, props: Record<string, unknown>, opts?: { transport?: 'sendBeacon' }): void {
  const ph = (window as unknown as { posthog?: { capture?: Capture } }).posthog;
  ph?.capture?.(event, props, opts);
}

function send(event: string, props: Record<string, unknown> = {}, opts?: { transport?: 'sendBeacon' }): boolean {
  if (!isEnabled()) return false;
  if (!state.catalog[event]) {
    if (state.options.debug) console.warn('[socle] event outside the catalogue, refused: ' + event);
    return false;
  }
  const clean = normalize(event, props);
  try {
    window.dispatchEvent(new CustomEvent('socle:track', { detail: { event, properties: clean, at: Date.now() } }));
  } catch {
    /* never affects the page */
  }
  if (state.capture) {
    try {
      state.capture(event, clean, opts);
    } catch {
      /* a measurement failure never breaks the site */
    }
  } else if (state.pending.length < 50) state.pending.push([event, clean, opts]);
  return true;
}

/** Send from code, for what an attribute cannot say (keyboard source, a form accepted by the server). */
export function track(event: string, props?: Record<string, unknown>, opts?: { transport?: 'sendBeacon' }): boolean {
  return send(event, props, opts);
}

function leavesSite(el: Element): boolean {
  if (!(el instanceof HTMLAnchorElement) || !el.href) return false;
  try {
    return new URL(el.href, location.href).origin !== location.origin;
  } catch {
    return false;
  }
}

/** Starts the measure once, on load (after consent if the site asks for it). */
export function start(options: AnalyticsOptions = {}): () => void {
  if (options.events) Object.assign(state.catalog, options.events);
  state.options = { ...state.options, ...stripUndefined(options) };
  state.capture = options.capture ?? defaultCapture;
  for (const [e, p, o] of state.pending.splice(0)) state.capture(e, p, o);
  if (state.started) return () => undefined;
  state.started = true;
  const o = state.options;
  const root = options.root ?? document;
  const body = root.body ?? root.documentElement;

  const onClick = (ev: Event): void => {
    const src = ev.target instanceof Element ? ev.target : null;
    const el = src?.closest<HTMLElement>('[data-track]');
    if (!el) return;
    send(el.getAttribute('data-track') ?? '', readTrackProperties(el.dataset), leavesSite(el) ? { transport: 'sendBeacon' } : undefined);
  };
  root.addEventListener('click', onClick);

  const hasIO = typeof IntersectionObserver !== 'undefined';
  const seenViews = new WeakSet<Element>();
  const timers = new Map<Element, ReturnType<typeof setTimeout>>();
  const arm = (el: HTMLElement): void => {
    timers.set(
      el,
      setTimeout(() => {
        if (document.visibilityState !== 'visible') return arm(el);
        timers.delete(el);
        seenViews.add(el);
        viewObserver?.unobserve(el);
        send(el.getAttribute('data-track-view') ?? '', readTrackProperties(el.dataset));
      }, o.viewDelayMs),
    );
  };
  const viewObserver = hasIO
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const el = entry.target as HTMLElement;
            if (entry.isIntersecting && entry.intersectionRatio >= o.viewThreshold) {
              if (!timers.has(el) && !seenViews.has(el)) arm(el);
            } else {
              clearTimeout(timers.get(el));
              timers.delete(el);
            }
          }
        },
        { threshold: o.viewThreshold },
      )
    : null;

  const seenSections = new Set<string>();
  const sectionObserver = hasIO
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const id = entry.target.getAttribute('data-section');
            if (!entry.isIntersecting || !id || seenSections.has(id)) continue;
            seenSections.add(id);
            sectionObserver?.unobserve(entry.target);
            send('section_viewed', { section: id });
          }
        },
        { threshold: o.sectionThreshold },
      )
    : null;

  const scan = (node: Element): void => {
    if (!viewObserver || !sectionObserver) return;
    if (node.matches('[data-track-view]') && !seenViews.has(node)) viewObserver.observe(node);
    if (node.matches('[data-section]')) sectionObserver.observe(node);
    node.querySelectorAll('[data-track-view]').forEach((el) => !seenViews.has(el) && viewObserver.observe(el));
    node.querySelectorAll('[data-section]').forEach((el) => sectionObserver.observe(el));
  };
  scan(body);
  const mo =
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver((records) => records.forEach((r) => r.addedNodes.forEach((n) => n.nodeType === 1 && scan(n as Element))))
      : null;
  mo?.observe(body, { childList: true, subtree: true });

  const depths = new Set<number>();
  const onScroll = (): void => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const pct = max <= 0 ? 100 : Math.round((window.scrollY / max) * 100);
    for (const step of [25, 50, 75, 100]) {
      if (pct >= step && !depths.has(step)) {
        depths.add(step);
        send('scroll_depth_reached', { percent: step });
      }
    }
  };
  if (o.scrollDepth) window.addEventListener('scroll', onScroll, { passive: true });

  return () => {
    root.removeEventListener('click', onClick);
    window.removeEventListener('scroll', onScroll);
    viewObserver?.disconnect();
    sectionObserver?.disconnect();
    mo?.disconnect();
    timers.forEach((t) => clearTimeout(t));
    state.started = false;
  };
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export function catalog(): Record<string, EventSpec> {
  return { ...state.catalog };
}
