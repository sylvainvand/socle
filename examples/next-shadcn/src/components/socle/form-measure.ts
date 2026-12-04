// Shared by the Socle overlays on Form and Input, and usable from any form (server action, plain fetch):
// form_started once per form until it is submitted, form_submitted once the server accepted, form_failed with a reason.
// Only codes are sent: the form, where it sits, why it failed, which fields. Never what was typed.
import { track } from '@/lib/socle/analytics';

export type FormFailure = 'invalid' | 'refused';

const started = new Set<string>();
const keyOf = (form: string, location?: string) => form + '\u0000' + (location ?? '');

/** First change in the form. Sent once until the form is submitted. */
export function formStarted(form: string, location?: string): void {
  const key = keyOf(form, location);
  if (started.has(key)) return;
  started.add(key);
  track('form_started', { form, location });
}

/** The server accepted the form. Call it after the response, never on click. */
export function formSubmitted(form: string, location?: string): void {
  started.delete(keyOf(form, location));
  track('form_submitted', { form, location });
}

/** invalid: field errors (their names go in `fields`); refused: the server said no. */
export function formFailed(form: string, location: string | undefined, reason: FormFailure, fields: string[] = []): void {
  track('form_failed', { form, location, reason, fields: fields.length ? [...fields].sort().join(',') : undefined });
}
