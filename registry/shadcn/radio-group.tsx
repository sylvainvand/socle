'use client';

// Socle overlay on the shadcn/ui RadioGroup: same API, plus `group` (and `source`). Picking an option sends option_selected.
import * as React from 'react';

import { RadioGroup as UiRadioGroup } from '@/components/ui/radio-group';
import { type ChoiceMeasure, sendChoice } from '@/components/socle/choice';

export * from '@/components/ui/radio-group';

export function RadioGroup({ group, source, onValueChange, ...props }: React.ComponentProps<typeof UiRadioGroup> & ChoiceMeasure) {
  return (
    <UiRadioGroup
      {...props}
      onValueChange={(value: string) => {
        sendChoice(group, source, [value]);
        onValueChange?.(value);
      }}
    />
  );
}
