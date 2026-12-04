'use client';

// Socle overlay on the shadcn/ui Form (react-hook-form): same API, plus `name` and `location`. The form then sends
// form_started on the first change, form_submitted when a submit ends without any error, and form_failed otherwise:
// reason `invalid` with the names of the fields in error, or `refused` when the submit handler throws or sets a root
// error. So when the server says no, throw or call form.setError('root.server', …). A reset() inside the submit
// handler counts as accepted. Needs react-hook-form 7.55+ (form.subscribe).
import * as React from 'react';
import type { FieldValues, FormProviderProps } from 'react-hook-form';

import { Form as UiForm } from '@/components/ui/form';

import { formFailed, formStarted, formSubmitted } from '@/components/socle/form-measure';

export * from '@/components/ui/form';

type Measure =
  | {
      /** Code of the form, snake_case: signup, contact, newsletter. Sent as `form`. */
      name: string;
      /** Where the form sits: pricing_page, footer, onboarding. */
      location: string;
    }
  | { name?: undefined; location?: undefined };

export function Form<TFieldValues extends FieldValues = FieldValues, TContext = any, TTransformedValues = TFieldValues>({
  name,
  location,
  ...props
}: FormProviderProps<TFieldValues, TContext, TTransformedValues> & Measure) {
  const { subscribe } = props;
  React.useEffect(() => {
    if (!name) return;
    let submitting = false;
    let countBefore = 0;
    // isSubmitting is not in the ReadFormState type, but subscribe filters on it at runtime: it marks the start of a submit.
    const watched = { values: true, isSubmitting: true, submitCount: true, isSubmitSuccessful: true, errors: true };
    return subscribe({
      formState: watched as Parameters<typeof subscribe>[0]['formState'],
      callback: (state) => {
        if ((state as { type?: string }).type === 'change') formStarted(name, location);
        const count = state.submitCount ?? 0;
        if (state.isSubmitting) {
          if (!submitting) countBefore = count;
          submitting = true;
          return;
        }
        if (!submitting) return;
        const fields = Object.keys(state.errors ?? {}).filter((k) => k !== 'root');
        if (count > countBefore) {
          // End of handleSubmit: validation, then the handler.
          submitting = false;
          if (state.isSubmitSuccessful) formSubmitted(name, location);
          else formFailed(name, location, fields.length ? 'invalid' : 'refused', fields);
        } else if (!fields.length) {
          // reset() called by the handler before it returned (submitCount back to 0, or kept): the submit went through.
          submitting = false;
          formSubmitted(name, location);
        }
      },
    });
  }, [subscribe, name, location]);
  return <UiForm {...props} />;
}
