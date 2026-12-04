import { z } from 'zod';

/**
 * Salesforce-aware element targets for browser steps. Pure definitions: how a target is written
 * and validated. Finding targets in a page is the browser driver's job (see BrowserPage in
 * ../types.ts): Playwright for the CLI (src/browser/), in-page code for the extension (../page-script/).
 *
 * A target names an element the way a person would describe it:
 * - { button: Save } - a button by its label
 * - { field: Account Name } - an input, picklist or lookup by its label or API name (a required "*" is ignored); on a record page, the field's read-only value
 * - { tab: Details }, { link: Acme }, { menuitem: Delete }, { option: Banking }, { checkbox: Active }, { heading: Acme }
 * - { text: Account saved } - any element containing the text
 * - { selector: "css=..." } - a raw selector, as a last resort
 *
 * Modifiers:
 * - in: New Account - only look inside the dialog (modal) or console tab with this title
 * - exact: false - match labels by substring instead of the whole label
 *
 * Lightning keeps hidden copies of previously visited pages in the DOM, so a target
 * always resolves to the first *visible* match.
 */

export const TARGET_KINDS = [
  'button',
  'link',
  'tab',
  'field',
  'text',
  'option',
  'menuitem',
  'checkbox',
  'heading',
  'selector',
] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

const targetShape = {
  ...Object.fromEntries(TARGET_KINDS.map((kind) => [kind, z.string().min(1).optional()])),
  in: z.string().min(1).optional(),
  exact: z.boolean().optional(),
  timeout: z.number().int().positive().optional(),
} as { [K in TargetKind]: z.ZodOptional<z.ZodString> } & {
  in: z.ZodOptional<z.ZodString>;
  exact: z.ZodOptional<z.ZodBoolean>;
  timeout: z.ZodOptional<z.ZodNumber>;
};

export type Target = Partial<Record<TargetKind, string>> & { in?: string; exact?: boolean; timeout?: number };

/** Exactly one target kind must be set. */
export function checkOneKind(value: Record<string, unknown>, ctx: z.RefinementCtx): void {
  const kinds = TARGET_KINDS.filter((kind) => value[kind] !== undefined);
  if (kinds.length !== 1) {
    ctx.addIssue({
      code: 'custom',
      message:
        kinds.length === 0
          ? `say what to target with one of: ${TARGET_KINDS.join(', ')}`
          : `use only one of ${kinds.join(', ')}`,
    });
  }
}

/** Zod schema for a target plus extra step arguments. */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function targetSchema<Extra extends z.ZodRawShape>(extra: Extra) {
  return z.strictObject({ ...targetShape, ...extra }).superRefine(checkOneKind);
}

export function targetKind(target: Target): TargetKind {
  const kind = TARGET_KINDS.find((k) => target[k] !== undefined);
  if (!kind) throw new Error('no target given');
  return kind;
}

/** Human-readable description, e.g. 'button "Save" in "New Account"'. */
export function describeTarget(target: Target): string {
  const kind = targetKind(target);
  return `${kind} "${String(target[kind])}"${target.in ? ` in "${target.in}"` : ''}`;
}
