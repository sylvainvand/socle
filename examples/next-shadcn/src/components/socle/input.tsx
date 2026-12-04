// Socle overlay on the shadcn/ui Input: same API, plus `trackForm` and `location`, for a form that does not use the
// measured Form (a server action, a plain fetch). The first change sends form_started for that form; typing is never
// sent. Inside a measured Form, leave them out: the Form already sends form_started. Then call formSubmitted() from
// components/socle/form-measure once the server accepted.
import * as React from 'react';

import { Input as UiInput } from '@/components/ui/input';

import { formStarted } from '@/components/socle/form-measure';

type Measure =
  | {
      /** Code of the form this field belongs to, snake_case: newsletter, contact. */
      trackForm: string;
      /** Where the form sits: footer, pricing_page. */
      location: string;
    }
  | { trackForm?: undefined; location?: undefined };

export type InputProps = React.ComponentProps<typeof UiInput> & Measure;

export function Input({ trackForm, location, onChange, ...props }: InputProps) {
  return (
    <UiInput
      {...props}
      onChange={(event) => {
        if (trackForm) formStarted(trackForm, location);
        onChange?.(event);
      }}
    />
  );
}
