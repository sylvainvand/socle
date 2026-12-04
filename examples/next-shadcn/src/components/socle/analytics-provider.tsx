'use client';

// Starts the Socle measure once, for the whole app. Put it in the root layout. Tool-agnostic: pass `capture`,
// e.g. capture={(event, props, opts) => posthog.capture(event, props, opts)}; without it, window.posthog is used.
// Events outside the catalogue (common events + `events`) are refused, never sent.
import * as React from 'react';

import { type AnalyticsOptions, start } from '@/lib/socle/analytics';

export function SocleAnalytics(options: AnalyticsOptions) {
  React.useEffect(() => start(options), []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
