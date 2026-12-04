/**
 * Runs the engine's in-page code (src/engine/page-script/page.ts) in the user's own tab with
 * chrome.scripting, in every frame (classic Setup pages are iframes). Works alongside other
 * extensions such as Salesforce Inspector, unlike chrome.debugger.
 */
import { pageRun, type PageOp, type PageResult } from '../../src/engine/page-script/page.js';
import type { PageTransport } from '../../src/engine/page-script/script-page.js';
import type { BrowserSession } from '../../src/engine/types.js';
import { ScriptPage } from '../../src/engine/page-script/script-page.js';

export function tabTransport(tabId: number): PageTransport {
  return {
    async run(op: PageOp, frameId?: number): Promise<Array<{ frameId: number; result: PageResult }>> {
      if (!chrome.scripting) {
        throw new Error(
          'The extension is missing the "scripting" permission. Reload ForceClaw Steps in chrome://extensions.'
        );
      }
      const results = await chrome.scripting.executeScript({
        target: frameId === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] },
        func: pageRun,
        args: [op],
      });
      // Main frame first, so ties go to the page the user sees.
      return results
        .map((r) => ({ frameId: r.frameId, result: (r.result ?? null) as PageResult }))
        .sort((a, b) => (a.frameId === 0 ? -1 : b.frameId === 0 ? 1 : 0));
    },
    async goto(url: string): Promise<void> {
      await chrome.tabs.update(tabId, { url });
      // Let the old page start unloading, so "complete" below means the new one.
      await new Promise((resolve) => setTimeout(resolve, 500));
      const deadline = Date.now() + 60_000;
      while ((await chrome.tabs.get(tabId)).status !== 'complete') {
        if (Date.now() > deadline) throw new Error(`Timed out loading ${new URL(url).pathname}`);
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    },
    async url(): Promise<string> {
      return (await chrome.tabs.get(tabId)).url ?? '';
    },
    // No screenshot (it would need a file path) and no close: the tab is the user's.
  };
}

/** A BrowserSession for the engine that drives the user's own tab. */
export function tabSession(tabId: number, baseUrl: string): BrowserSession {
  return {
    baseUrl,
    newPage: async () => new ScriptPage(tabTransport(tabId)),
    close: async () => {},
  };
}
