// Shared by the Socle overlays on choice components (Tabs, Select, RadioGroup, ToggleGroup, Switch).
import { track } from '@/lib/socle/analytics';

export type ChoiceMeasure = {
  /** Code of the choice, snake_case: plan_period, use_case, language. Without it, nothing is sent. */
  group?: string;
  /** What triggered the choice when it matters: pricing_page, onboarding. */
  source?: string;
};

/** option_selected for each newly selected option. */
export function sendChoice(group: string | undefined, source: string | undefined, options: string[]): void {
  if (!group) return;
  for (const option of options) if (option) track('option_selected', { group, option, source });
}
