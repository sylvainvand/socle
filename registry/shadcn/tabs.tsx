'use client';

// Socle overlay on the shadcn/ui Tabs: same API, plus `group` (and `source`). Switching tab sends option_selected.
import * as React from 'react';

import { Tabs as UiTabs } from '@/components/ui/tabs';
import { type ChoiceMeasure, sendChoice } from '@/components/socle/choice';

export * from '@/components/ui/tabs';

export function Tabs({ group, source, onValueChange, ...props }: React.ComponentProps<typeof UiTabs> & ChoiceMeasure) {
  return (
    <UiTabs
      {...props}
      onValueChange={(value: string) => {
        sendChoice(group, source, [value]);
        onValueChange?.(value);
      }}
    />
  );
}
