import type { Locator, Page } from 'playwright';
import { StepFailure } from '../engine/steps/step.js';
import type { Target } from '../engine/steps/target.js';
import type { BrowserPage } from '../engine/types.js';
import { locate, locateAll, locateForRead, optionsNamed } from './locate.js';

/** The CLI's browser driver: a BrowserPage backed by a Playwright page. */
export class PlaywrightPage implements BrowserPage {
  public constructor(public readonly page: Page) {}

  public async goto(url: string): Promise<void> {
    await this.page.goto(url, { waitUntil: 'domcontentloaded' });
  }

  public url(): Promise<string> {
    return Promise.resolve(this.page.url());
  }

  public async waitVisible(target: Target, timeout: number): Promise<boolean> {
    try {
      await locate(this.page, target).waitFor({ state: 'visible', timeout });
      return true;
    } catch {
      return false;
    }
  }

  public countVisible(target: Target): Promise<number> {
    return locateAll(this.page, target).count();
  }

  public async click(target: Target, timeout: number): Promise<void> {
    await locate(this.page, target).click({ timeout });
  }

  public async fill(target: Target, value: string, timeout: number): Promise<void> {
    await locate(this.page, target).fill(value, { timeout });
  }

  public async select(target: Target, option: string, timeout: number): Promise<void> {
    const field = locate(this.page, target);
    const tag = await tagOf(field);
    if (tag === 'select') {
      await field.selectOption({ label: option }, { timeout });
    } else {
      await pickOption(this.page, field, option, tag === 'input', timeout);
    }
  }

  public async press(key: string): Promise<void> {
    await this.page.keyboard.press(key);
  }

  public async readValue(target: Target): Promise<string[] | null> {
    const { any } = locateForRead(this.page, target);
    if ((await any.count()) === 0) return null;
    return readValue(any, target.field);
  }

  public unselectedTabTexts(): Promise<string[]> {
    return this.page.getByRole('tab', { selected: false }).filter({ visible: true }).allInnerTexts();
  }

  public async screenshot(path: string): Promise<void> {
    await this.page.screenshot({ path, timeout: 10_000 });
  }

  public async close(): Promise<void> {
    await this.page.close();
  }
}

type ElementLike = { tagName: string; getAttribute(name: string): string | null };

async function tagOf(locator: Locator): Promise<string> {
  return locator.evaluate((node) => (node as unknown as ElementLike).tagName.toLowerCase());
}

/**
 * The current value of an element, as text lines: an input's value, a picklist's selected
 * value, or a record page field's displayed value (without its label). Uses Playwright
 * locators throughout because Lightning fields live inside shadow DOM.
 */
async function readValue(locator: Locator, label?: string): Promise<string[]> {
  const tag = await tagOf(locator);
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return [await locator.inputValue()];
  const dataValue = await locator.getAttribute('data-value');
  if (dataValue !== null) return [dataValue];

  const output = locator.locator('[slot="outputField"]');
  const text = await visibleText((await output.count()) > 0 ? output.first() : locator);
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  // Highlights-panel fields render "Close Date\n12/31/2026": drop the label line.
  if (label && lines.length > 1 && lines[0].replace(/^\*/, '').toLowerCase() === label.toLowerCase()) lines.shift();
  return lines;
}

/**
 * Rendered text of an element. innerText covers Lightning's synthetic shadow DOM; for native
 * shadow roots (where innerText is empty) walk the composed tree, following slots.
 */
async function visibleText(locator: Locator): Promise<string> {
  return locator.evaluate((element) => {
    const inner = (element as HTMLElement).innerText?.trim();
    if (inner) return inner;
    const walk = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
      if (node instanceof HTMLSlotElement) return node.assignedNodes({ flatten: true }).map(walk).join('');
      if (node instanceof Element && getComputedStyle(node).display === 'none') return '';
      const children = node instanceof Element && node.shadowRoot ? node.shadowRoot.childNodes : node.childNodes;
      const block = node instanceof Element && /^(DIV|P|BR|LI|TR|H\d)$/.test(node.tagName) ? '\n' : '';
      return block + [...children].map(walk).join('') + block;
    };
    return walk(element).trim();
  });
}

const PICK_ATTEMPTS = 3;

/**
 * Open a Lightning picklist (or type into a lookup) and click the option. Lightning closes
 * dropdowns when the page scrolls or re-renders, so the open-and-click sequence is retried,
 * and options are looked up inside the field's own dropdown (aria-controls) when possible.
 */
async function pickOption(
  page: Page,
  field: Locator,
  option: string,
  isLookup: boolean,
  timeout: number
): Promise<void> {
  const deadline = Date.now() + timeout;
  for (let attempt = 1; ; attempt++) {
    const last = attempt === PICK_ATTEMPTS || Date.now() >= deadline;
    const wait = last ? Math.max(deadline - Date.now(), 1000) : 5000;
    try {
      // eslint-disable-next-line no-await-in-loop
      await openDropdown(field, option, isLookup, wait);
      // eslint-disable-next-line no-await-in-loop
      const listId = await field.getAttribute('aria-controls');
      const root = listId ? page.locator(`[id=${JSON.stringify(listId)}]`) : page;
      // Lookups list "Acme Corp • San Francisco": match on the start of the name.
      const choice = optionsNamed(root, option, isLookup ? 'startsWith' : 'exact').first();
      // eslint-disable-next-line no-await-in-loop
      await choice.click({ timeout: wait });
      return;
    } catch (error) {
      if (last)
        throw new StepFailure(`Could not pick "${option}" in ${isLookup ? 'lookup' : 'picklist'}: ${short(error)}`);
    }
  }
}

async function openDropdown(field: Locator, option: string, isLookup: boolean, timeout: number): Promise<void> {
  await field.scrollIntoViewIfNeeded({ timeout });
  if (isLookup) {
    // Lightning lookups search on keystrokes, so type rather than set the value.
    await field.fill('', { timeout });
    await field.pressSequentially(option, { delay: 40, timeout });
  } else if ((await field.getAttribute('aria-expanded')) !== 'true') {
    await field.click({ timeout });
  }
}

/** First line of an error, without Playwright's call log. */
function short(error: unknown): string {
  return String(error instanceof Error ? error.message : error).split('\n')[0];
}
