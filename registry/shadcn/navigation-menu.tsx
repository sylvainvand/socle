'use client';

// Socle overlay on the shadcn/ui NavigationMenu: same API. NavigationMenuLink takes `navTarget` and `location` and then
// sends nav_link_clicked (key `target` = navTarget; the prop is renamed so it does not clash with the HTML target attribute).
import * as React from 'react';

import { NavigationMenuLink as UiNavigationMenuLink } from '@/components/ui/navigation-menu';
import { trackAttrs } from '@/lib/socle/analytics';

export * from '@/components/ui/navigation-menu';

type Measure =
  | {
      /** Code of the destination page: pricing, blog, legal_terms. */
      navTarget: string;
      /** nav, menu or footer. */
      location: string;
    }
  | { navTarget?: undefined; location?: undefined };

export function NavigationMenuLink({ navTarget, location, ...props }: React.ComponentProps<typeof UiNavigationMenuLink> & Measure) {
  const measure = navTarget ? { 'data-track': 'nav_link_clicked', ...trackAttrs({ target: navTarget, location }) } : {};
  return <UiNavigationMenuLink {...props} {...measure} />;
}
