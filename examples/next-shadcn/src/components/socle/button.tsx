'use client';

// Socle overlay on the shadcn/ui Button: same API, plus the measure. A button that pushes to sign-up, purchase or trial
// gets `cta` and `location`; it then sends cta_clicked on click and cta_viewed when seen, with the same keys.
// Requires <SocleAnalytics /> once in the app (components/socle/analytics-provider).
import * as React from 'react';

import { Button as UiButton } from '@/components/ui/button';
import { trackAttrs } from '@/lib/socle/analytics';

export { buttonVariants } from '@/components/ui/button';

type Measure =
  | {
      /** Action code, snake_case: sign_up, start_trial, pricing. Sent in cta_clicked and cta_viewed. */
      cta: string;
      /** Where the button sits, from the site's closed list: hero, nav, pricing_plan, final_cta. */
      location: string;
      /** Also send cta_viewed when the button is seen (default true). */
      trackView?: boolean;
    }
  | { cta?: undefined; location?: undefined; trackView?: undefined };

export type ButtonProps = React.ComponentProps<typeof UiButton> & Measure;

export function Button({ cta, location, trackView = true, ...props }: ButtonProps) {
  const measure = cta
    ? { 'data-track': 'cta_clicked', ...(trackView ? { 'data-track-view': 'cta_viewed' } : {}), ...trackAttrs({ cta, location }) }
    : {};
  return <UiButton {...props} {...measure} />;
}
