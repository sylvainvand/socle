'use client';

// Socle overlay on the shadcn/ui ToggleGroup: same API, plus `group` (and `source`). Each newly pressed item sends
// option_selected; releasing one sends nothing. Works for type="single" and type="multiple".
import * as React from 'react';

import { ToggleGroup as UiToggleGroup } from '@/components/ui/toggle-group';
import { type ChoiceMeasure, sendChoice } from '@/components/socle/choice';

export * from '@/components/ui/toggle-group';

type Value = string | string[] | undefined;
const asList = (v: Value): string[] => (Array.isArray(v) ? v : v ? [v] : []);

export function ToggleGroup(allProps: React.ComponentProps<typeof UiToggleGroup> & ChoiceMeasure) {
  const { group, source, ...props } = allProps;
  const own = props as { value?: Value; defaultValue?: Value; onValueChange?: (v: string & string[]) => void };
  const previous = React.useRef<string[]>(asList(own.value ?? own.defaultValue));
  const onValueChange = (value: string & string[]) => {
    const now = asList(value);
    sendChoice(group, source, now.filter((v) => !previous.current.includes(v)));
    previous.current = now;
    own.onValueChange?.(value);
  };
  return <UiToggleGroup {...props} onValueChange={onValueChange} />;
}
