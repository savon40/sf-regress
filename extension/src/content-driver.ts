/**
 * Default driver: runs `pageRun` in the tab with chrome.scripting.executeScript (the content
 * script's isolated world) and acts with simulated DOM events. Unlike chrome.debugger it works
 * alongside other extensions (Salesforce Inspector etc.), shows no "debugging" bar, and reaches
 * iframes such as classic Setup pages. Some components ignore simulated input; those need the
 * debugger driver.
 */
import { DEFAULT_TIMEOUT_MS, describe, sleep, waitFor, type Driver } from './driver.js';
import { pageRun, type PageOp, type PageResult, type Target } from './page.js';

export class ContentDriver implements Driver {
  public readonly label = 'page script';

  public constructor(private readonly tabId: number) {}

  public async start(): Promise<void> {
    if (!chrome.scripting) {
      throw new Error(
        'The extension is missing the "scripting" permission. Reload ForceClaw Steps in chrome://extensions, then reopen this panel.'
      );
    }
    // Nothing to attach. Fail early with a clear message if the page can't be scripted.
    await this.run({ action: 'probe', target: { kind: 'text', name: '' } });
  }

  public async stop(): Promise<void> {
    // nothing to release
  }

  public async navigate(url: string): Promise<void> {
    await chrome.tabs.update(this.tabId, { url });
    await sleep(500); // let the old page start unloading, so "complete" below means the new one
    await waitFor('the page to load', async () => (await chrome.tabs.get(this.tabId)).status === 'complete', 30_000);
  }

  public async waitForVisible(target: Target, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
    const frameId = await this.findFrame(target, timeoutMs);
    if (frameId === 0) return 'the main page';
    const frame = await chrome.webNavigation.getFrame({ tabId: this.tabId, frameId });
    return `a frame (${frame?.url ? new URL(frame.url).pathname : `id ${frameId}`})`;
  }

  public async click(target: Target): Promise<void> {
    await this.act(target, { action: 'click', target });
  }

  public async fill(target: Target, value: string): Promise<void> {
    await this.act(target, { action: 'fill', target, value });
  }

  public async currentPath(): Promise<string> {
    const tab = await chrome.tabs.get(this.tabId);
    return tab.url ? new URL(tab.url).pathname : '';
  }

  /** Finds the target in any frame, then acts in that frame only. */
  private async act(target: Target, op: PageOp): Promise<void> {
    const frameId = await this.findFrame(target, DEFAULT_TIMEOUT_MS);
    const [result] = await this.run(op, [frameId]);
    if (result?.result !== true) throw new Error(`${describe(target)} disappeared before it could be used`);
  }

  private findFrame(target: Target, timeoutMs: number): Promise<number> {
    return waitFor(
      describe(target),
      async () => {
        const results = await this.run({ action: 'probe', target });
        return results.find((r) => r.result === true)?.frameId;
      },
      timeoutMs
    );
  }

  private async run(op: PageOp, frameIds?: number[]): Promise<Array<chrome.scripting.InjectionResult<PageResult>>> {
    try {
      return await chrome.scripting.executeScript({
        target: frameIds ? { tabId: this.tabId, frameIds } : { tabId: this.tabId, allFrames: true },
        func: pageRun,
        args: [op],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/Cannot access contents of/i.test(message)) {
        throw new Error('The extension has no access to this page. Is it a Salesforce page?');
      }
      throw error;
    }
  }
}
