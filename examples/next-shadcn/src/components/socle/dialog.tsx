'use client';

// Socle overlay on the shadcn/ui Dialog: same API, plus `dialog` and `location`. Opening sends dialog_opened, whether
// by its trigger, by code through `open`, or from the start with `defaultOpen`. Closing sends nothing: what matters is
// what the visitor does inside (a measured Button, a measured Form).
import * as React from 'react';

import { Dialog as UiDialog } from '@/components/ui/dialog';
import { track } from '@/lib/socle/analytics';

export * from '@/components/ui/dialog';

type Measure =
  | {
      /** Code of the dialog, snake_case: upgrade, book_demo, exit_offer. */
      dialog: string;
      /** Where it opens from: pricing_plan, nav, checkout. */
      location: string;
    }
  | { dialog?: undefined; location?: undefined };

export function Dialog({ dialog, location, open, defaultOpen, onOpenChange, ...props }: React.ComponentProps<typeof UiDialog> & Measure) {
  const [inner, setInner] = React.useState(Boolean(defaultOpen));
  const isOpen = open ?? inner;
  const wasOpen = React.useRef(false);
  React.useEffect(() => {
    if (isOpen && !wasOpen.current && dialog) track('dialog_opened', { dialog, location });
    wasOpen.current = isOpen;
  }, [isOpen, dialog, location]);
  return (
    <UiDialog
      {...props}
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(next) => {
        setInner(next);
        onOpenChange?.(next);
      }}
    />
  );
}
