'use client';

// Socle overlay on the shadcn/ui Switch: same API, plus `group` (and `source`). Toggling sends option_selected
// with option "on" or "off".
import * as React from 'react';

import { Switch as UiSwitch } from '@/components/ui/switch';
import { type ChoiceMeasure, sendChoice } from '@/components/socle/choice';

export function Switch({ group, source, onCheckedChange, ...props }: React.ComponentProps<typeof UiSwitch> & ChoiceMeasure) {
  return (
    <UiSwitch
      {...props}
      onCheckedChange={(checked: boolean) => {
        sendChoice(group, source, [checked ? 'on' : 'off']);
        onCheckedChange?.(checked);
      }}
    />
  );
}
