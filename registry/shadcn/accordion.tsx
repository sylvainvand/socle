'use client';

// Socle overlay on the shadcn/ui Accordion: same API, plus `location`. Opening an item sends faq_opened with the item's
// `value` as `question` (give items stable codes: value="cancel", not the question text). Closing sends nothing.
import * as React from 'react';

import { Accordion as UiAccordion } from '@/components/ui/accordion';
import { track } from '@/lib/socle/analytics';

export * from '@/components/ui/accordion';

type Value = string | string[] | undefined;
const asList = (v: Value): string[] => (Array.isArray(v) ? v : v ? [v] : []);

export function Accordion(
  allProps: React.ComponentProps<typeof UiAccordion> & {
    /** Where the FAQ sits, from the site's closed list: home_faq, pricing_faq. Without it, nothing is sent. */
    location?: string;
  },
) {
  const { location, ...props } = allProps;
  const own = props as { value?: Value; defaultValue?: Value; onValueChange?: (v: string & string[]) => void };
  const previous = React.useRef<string[]>(asList(own.value ?? own.defaultValue));
  const onValueChange = (value: string & string[]) => {
    const now = asList(value);
    if (location) for (const question of now.filter((v) => !previous.current.includes(v))) track('faq_opened', { question, location });
    previous.current = now;
    own.onValueChange?.(value);
  };
  return <UiAccordion {...props} onValueChange={onValueChange} />;
}
