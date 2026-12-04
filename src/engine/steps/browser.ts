import { z } from 'zod';
import type { BrowserPage } from '../types.js';
import { looselyEqual } from './assert.js';
import { variableName } from './api.js';
import { asText, show, StepFailure, type StepType } from './step.js';
import { describeTarget, targetSchema, type Target } from './target.js';

/**
 * browser.* steps. They only talk to a BrowserPage (see ../types.ts), so they run the same with
 * the CLI's Playwright driver and the extension's in-page driver. Waiting, error messages and
 * value checks live here; finding and acting on elements is the driver's job.
 */

/** Default wait for elements and conditions. Lightning pages can be slow to render. */
export const DEFAULT_TIMEOUT = 30_000;

const timeoutOf = (args: { timeout?: number }): number => args.timeout ?? DEFAULT_TIMEOUT;

/** Poll until check() returns true or the timeout passes. Errors count as false. */
async function waitUntil(check: () => Promise<boolean>, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    if (await check().catch(() => false)) return true;
    if (Date.now() >= deadline) return false;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function notFound(target: Target, timeout: number, hint: string): StepFailure {
  return new StepFailure(`Could not find a visible ${describeTarget(target)} within ${timeout / 1000}s${hint}`);
}

async function waitVisible(page: BrowserPage, target: Target, timeout: number): Promise<void> {
  if (!(await page.waitVisible(target, timeout))) throw notFound(target, timeout, await tabHint(page));
}

/** Fields often live on a tab that isn't open (e.g. Details). Name the unselected tabs to help. */
async function tabHint(page: BrowserPage): Promise<string> {
  try {
    const names = tabNames(await page.unselectedTabTexts());
    return names.length ? `. Is it on another tab? Not selected: ${names.join(', ')}` : '';
  } catch {
    return '';
  }
}

/**
 * Short, distinct tab names from their inner texts. Console tabs span several lines
 * ("Account\nRecently Viewed | Accounts"); only the first line is the tab's name.
 */
export function tabNames(texts: string[]): string[] {
  const names = texts.map((t) => t.trim().split('\n')[0].trim()).filter((t) => t && t.length < 40);
  return [...new Set(names)].slice(0, 6);
}

/** Wait until the target shows a value that passes the check. Returns what was last seen. */
async function waitForValue(
  page: BrowserPage,
  args: Target,
  check: (full: string, firstLine: string) => boolean
): Promise<{ ok: boolean; actual: string }> {
  const timeout = timeoutOf(args);
  let seen: string[] | null = null;
  const ok = await waitUntil(async () => {
    const lines = await page.readValue(args);
    if (lines === null) return false;
    seen = lines;
    return check(lines.join('\n'), lines[0] ?? '');
  }, timeout);
  const lines = seen as string[] | null;
  if (lines === null) throw notFound(args, timeout, await tabHint(page));
  return { ok, actual: lines.length > 1 ? lines.join('\n') : lines[0] ?? '' };
}

// ---------------------------------------------------------------------------

const gotoArgs = z.strictObject({ path: z.string().min(1) });

/** browser.goto - open a page. Paths like /lightning/o/Account/home are relative to the org. */
export const browserGoto: StepType<z.infer<typeof gotoArgs>> = {
  type: 'browser.goto',
  schema: gotoArgs,
  shorthand: 'path',
  async run(args, ctx) {
    const { page, baseUrl } = await ctx.browser();
    const url = /^https?:\/\//.test(args.path) ? args.path : new URL(args.path, baseUrl).toString();
    await page.goto(url);
    if (/\/secur\/|login\.salesforce\.com|\/\?startURL=/i.test(await page.url())) {
      throw new StepFailure('Ended up on a login page - the browser session is not logged in');
    }
    return { detail: args.path };
  },
};

const clickArgs = targetSchema({});

/** browser.click - click an element. */
export const browserClick: StepType<z.infer<typeof clickArgs>> = {
  type: 'browser.click',
  schema: clickArgs,
  async run(args, ctx) {
    const { page } = await ctx.browser();
    await waitVisible(page, args, timeoutOf(args));
    await page.click(args, timeoutOf(args));
    return { detail: describeTarget(args) };
  },
};

const fillArgs = targetSchema({ value: z.unknown() });

/** browser.fill - type a value into a field (replaces what's there). */
export const browserFill: StepType<z.infer<typeof fillArgs>> = {
  type: 'browser.fill',
  schema: fillArgs,
  async run(args, ctx) {
    const { page } = await ctx.browser();
    await waitVisible(page, args, timeoutOf(args));
    const value = asText(args.value);
    await page.fill(args, value, timeoutOf(args));
    return { detail: `${describeTarget(args)} = ${show(value)}` };
  },
};

const selectArgs = targetSchema({ value: z.unknown() });

/**
 * browser.select - choose a value in a picklist or lookup: { field: Industry, value: Banking }.
 * Works with native <select>, Lightning picklists (click, then pick the option) and
 * lookups (type the text, then pick the first matching result).
 */
export const browserSelect: StepType<z.infer<typeof selectArgs>> = {
  type: 'browser.select',
  schema: selectArgs,
  async run(args, ctx) {
    const { page } = await ctx.browser();
    const option = asText(args.value);
    await waitVisible(page, args, timeoutOf(args));
    await page.select(args, option, timeoutOf(args));
    return { detail: `${describeTarget(args)} = ${show(option)}` };
  },
};

const pressArgs = z.strictObject({ key: z.string().min(1) });

/** browser.press - press a key in the focused element, e.g. Enter or Tab. */
export const browserPress: StepType<z.infer<typeof pressArgs>> = {
  type: 'browser.press',
  schema: pressArgs,
  shorthand: 'key',
  async run(args, ctx) {
    const { page } = await ctx.browser();
    await page.press(args.key);
    return { detail: args.key };
  },
};

const expectArgs = targetSchema({});

/** browser.expectVisible - the element is (or becomes) visible. */
export const browserExpectVisible: StepType<z.infer<typeof expectArgs>> = {
  type: 'browser.expectVisible',
  schema: expectArgs,
  async run(args, ctx) {
    const { page } = await ctx.browser();
    await waitVisible(page, args, timeoutOf(args));
    return { detail: describeTarget(args) };
  },
};

/** browser.expectHidden - no visible element matches (waits for it to disappear). */
export const browserExpectHidden: StepType<z.infer<typeof expectArgs>> = {
  type: 'browser.expectHidden',
  schema: expectArgs,
  async run(args, ctx) {
    const { page } = await ctx.browser();
    if (!(await waitUntil(async () => (await page.countVisible(args)) === 0, timeoutOf(args)))) {
      throw new StepFailure(`Expected no visible ${describeTarget(args)}, but it is still shown`);
    }
    return { detail: describeTarget(args) };
  },
};

const valueArgs = targetSchema({ value: z.unknown() });

/** browser.expectValue - a field's value equals the expected value (inputs, picklists, record page fields). */
export const browserExpectValue: StepType<z.infer<typeof valueArgs>> = {
  type: 'browser.expectValue',
  schema: valueArgs,
  async run(args, ctx) {
    const { page } = await ctx.browser();
    const expected = args.value ?? '';
    // Multi-line displays (lookups with hover text, addresses) match on the whole text or the first line.
    const { ok, actual } = await waitForValue(
      page,
      args,
      (full, first) => looselyEqual(full, expected) || looselyEqual(first, expected)
    );
    if (!ok) throw new StepFailure(`${describeTarget(args)}: expected ${show(args.value)}, got ${show(actual)}`);
    return { detail: `${describeTarget(args)} = ${show(actual)}` };
  },
};

const textArgs = targetSchema({ contains: z.unknown() });

/** browser.expectText - an element's text (or a field's value) contains the expected text. Case-insensitive. */
export const browserExpectText: StepType<z.infer<typeof textArgs>> = {
  type: 'browser.expectText',
  schema: textArgs,
  async run(args, ctx) {
    const { page } = await ctx.browser();
    const expected = asText(args.contains);
    const { ok, actual } = await waitForValue(page, args, (full) =>
      full.toLowerCase().includes(expected.toLowerCase())
    );
    if (!ok)
      throw new StepFailure(`${describeTarget(args)}: expected to contain ${show(expected)}, got ${show(actual)}`);
    return { detail: `${describeTarget(args)} contains ${show(expected)}` };
  },
};

const RECORD_URL = /\/lightning\/r\/(\w+)\/([a-zA-Z0-9]{15,18})(?:\/|$)/;
/** Allowance for clock differences between this machine and Salesforce. */
const CLOCK_SKEW_MS = 2 * 60_000;

const captureArgs = z.strictObject({ as: variableName, timeout: z.number().int().positive().optional() });

/**
 * browser.captureRecord - read the record the browser is showing (from the URL) into a variable:
 * { Id, sobject, url }. If this test's user created it during the test, it is also deleted at
 * cleanup. Use it right after saving a new record in the UI.
 */
export const browserCaptureRecord: StepType<z.infer<typeof captureArgs>> = {
  type: 'browser.captureRecord',
  schema: captureArgs,
  storesResult: true,
  shorthand: 'as',
  async run(args, ctx) {
    const { page } = await ctx.browser();
    let url = await page.url();
    if (!(await waitUntil(async () => RECORD_URL.test((url = await page.url())), timeoutOf(args)))) {
      throw new StepFailure(`The browser is not on a record page (URL: ${new URL(url).pathname})`);
    }
    const [, sobject, id] = RECORD_URL.exec(url) as RegExpExecArray;

    const result = await ctx.client.query(`SELECT Id, CreatedById, CreatedDate FROM ${sobject} WHERE Id = '${id}'`);
    const record = result.records[0];
    if (!record) throw new StepFailure(`${sobject} ${id} from the URL was not found`);

    const createdAt = new Date(asText(record.CreatedDate)).getTime();
    const createdByTest = record.CreatedById === ctx.org.userId && createdAt >= ctx.startedAt.getTime() - CLOCK_SKEW_MS;
    if (createdByTest) ctx.cleanup.track(sobject, asText(record.Id));

    return {
      value: { Id: record.Id, sobject, url },
      detail: `${sobject} ${asText(record.Id)}${createdByTest ? '' : ' (existing record, not cleaned up)'}`,
    };
  },
};
