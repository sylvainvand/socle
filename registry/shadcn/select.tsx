'use client';

// Socle overlay on the shadcn/ui Select: same API, plus `group` (and `source`). Picking a value sends option_selected.
import * as React from 'react';

import { Select as UiSelect } from '@/components/ui/select';
import { type ChoiceMeasure, sendChoice } from '@/components/socle/choice';

export * from '@/components/ui/select';

export function Select({ group, source, onValueChange, ...props }: React.ComponentProps<typeof UiSelect> & ChoiceMeasure) {
  return (
    <UiSelect
      {...props}
      onValueChange={(value: string) => {
        sendChoice(group, source, [value]);
        onValueChange?.(value);
      }}
    />
  );
}
