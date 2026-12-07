import { StepFailure } from '../steps/step.js';
import { describeTarget, type Target } from '../steps/target.js';
import type { BrowserPage } from '../types.js';
import type { ElementInfo, PageOp, PageResult } from './page.js';

/**
 * Runs `pageRun` (./page.ts) somewhere and returns its result per frame. The Chrome extension uses
 * chrome.scripting.executeScript on the user's tab; tests use Playwright's page.evaluate.
 */
export type PageTransport = {
  /** Runs the op in every frame (or only `frameId`). The main frame is 0. */
  run(op: PageOp, frameId?: number): Promise<Array<{ frameId: number; result: PageResult }>>;
  goto(url: string): Promise<void>;
  url(): Promise<string>;
  screenshot?(path: string): Promise<void>;
  /** Called when the page is closed. The extension leaves the user's tab open. */
  close?(): Promise<void>;
};

const POLL_MS = 200;
const PICK_ATTEMPTS = 3;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A BrowserPage driven by in-page code (simulated DOM events) instead of Playwright. It searches
 * every frame, so classic Setup pages (iframes) work too, and acts in the frame where the target is.
 */
export class ScriptPage implements BrowserPage {
  public constructor(private readonly transport: PageTransport) {}

  public goto(url: string): Promise<void> {
    return this.transport.goto(url);
  }

  public url(): Promise<string> {
    return this.transport.url();
  }

  public async waitVisible(target: Target, timeout: number): Promise<boolean> {
    return (await this.findFrame(target, timeout)) !== undefined;
  }

  public async countVisible(target: Target): Promise<number> {
    const results = await this.transport.run({ op: 'count', target });
    return results.reduce((sum, r) => sum + (typeof r.result === 'number' ? r.result : 0), 0);
  }

  public async click(target: Target, timeout: number): Promise<void> {
    await this.act(target, timeout, { op: 'click', target });
  }

  public async fill(target: Target, value: string, timeout: number): Promise<void> {
    await this.act(target, timeout, { op: 'fill', target, value });
  }

  public async select(target: Target, option: string, timeout: number): Promise<void> {
    const frameId = await this.requireFrame(target, timeout);
    const info = (await this.runIn(frameId, { op: 'info', target })) as ElementInfo | null;
    if (!info) throw new StepFailure(`${describeTarget(target)} disappeared before it could be used`);
    if (info.tag === 'select') {
      if ((await this.runIn(frameId, { op: 'selectNative', target, label: option })) !== true) {
        throw new StepFailure(`${describeTarget(target)} is not a picklist`);
      }
      return;
    }
    await this.pickOption(frameId, target, option, info, timeout);
  }

  public async press(key: string): Promise<void> {
    const results = await this.transport.run({ op: 'press', key, force: false });
    // No frame reported focus (e.g. the browser window isn't focused): use the main page.
    if (!results.some((r) => r.result === true)) await this.runIn(0, { op: 'press', key, force: true });
  }

  public async readValue(target: Target): Promise<string[] | null> {
    const results = await this.transport.run({ op: 'read', target });
    const found = results.find((r) => Array.isArray(r.result));
    return found ? (found.result as string[]) : null;
  }

  public async unselectedTabTexts(): Promise<string[]> {
    const results = await this.transport.run({ op: 'tabs' });
    return results.flatMap((r) => (Array.isArray(r.result) ? (r.result as string[]) : []));
  }

  public async screenshot(path: string): Promise<void> {
    if (!this.transport.screenshot) throw new Error('This browser driver cannot take screenshots');
    await this.transport.screenshot(path);
  }

  public async close(): Promise<void> {
    await this.transport.close?.();
  }

  /**
   * Open a Lightning picklist (or type into a lookup) and click the option. Lightning closes
   * dropdowns when the page scrolls or re-renders, so open-and-pick is retried, and options are
   * looked for inside the field's own dropdown (aria-controls) when it has one.
   */
  private async pickOption(
    frameId: number,
    target: Target,
    option: string,
    info: ElementInfo,
    timeout: number
  ): Promise<void> {
    const isLookup = info.tag === 'input';
    const deadline = Date.now() + timeout;
    for (let attempt = 1; ; attempt++) {
      const last = attempt === PICK_ATTEMPTS || Date.now() >= deadline;
      const wait = last ? Math.max(deadline - Date.now(), 1000) : 5000;
      // eslint-disable-next-line no-await-in-loop
      const current = (await this.runIn(frameId, { op: 'info', target })) as ElementInfo | null;
      if (isLookup) {
        // Lightning lookups search on keystrokes, so type rather than set the value.
        // eslint-disable-next-line no-await-in-loop
        await this.runIn(frameId, { op: 'type', target, text: option });
      } else if (current?.ariaExpanded !== 'true') {
        // eslint-disable-next-line no-await-in-loop
        await this.runIn(frameId, { op: 'click', target });
      }
      const listId = current?.ariaControls ?? info.ariaControls;
      // Lookups list "Acme Corp • San Francisco": match on the start of the name.
      const pick: PageOp = { op: 'clickOption', listId, name: option, match: isLookup ? 'startsWith' : 'exact' };
      // eslint-disable-next-line no-await-in-loop
      if (await poll(async () => (await this.runIn(frameId, pick)) === true, wait)) return;
      if (last) {
        throw new StepFailure(
          `Could not pick "${option}" in ${isLookup ? 'lookup' : 'picklist'}: no visible option with that name`
        );
      }
    }
  }

  private async act(target: Target, timeout: number, op: PageOp): Promise<void> {
    const frameId = await this.requireFrame(target, timeout);
    if ((await this.runIn(frameId, op)) !== true) {
      throw new StepFailure(`${describeTarget(target)} disappeared before it could be used`);
    }
  }

  private async requireFrame(target: Target, timeout: number): Promise<number> {
    const frameId = await this.findFrame(target, timeout);
    if (frameId === undefined) throw new StepFailure(`Could not find a visible ${describeTarget(target)}`);
    return frameId;
  }

  /** The first frame with a visible match, waiting up to `timeout`. */
  private async findFrame(target: Target, timeout: number): Promise<number | undefined> {
    let frameId: number | undefined;
    await poll(async () => {
      const results = await this.transport.run({ op: 'count', target });
      frameId = results.find((r) => typeof r.result === 'number' && r.result > 0)?.frameId;
      return frameId !== undefined;
    }, timeout);
    return frameId;
  }

  private async runIn(frameId: number, op: PageOp): Promise<PageResult> {
    const [first] = await this.transport.run(op, frameId);
    return first?.result ?? null;
  }
}

/** Polls until check() is true (errors count as false, e.g. mid-navigation). */
async function poll(check: () => Promise<boolean>, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    if (await check().catch(() => false)) return true;
    if (Date.now() >= deadline) return false;
    // eslint-disable-next-line no-await-in-loop
    await sleep(POLL_MS);
  }
}
