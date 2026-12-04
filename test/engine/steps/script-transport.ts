import type { Page } from 'playwright';
import { pageRun } from '../../../src/engine/page-script/page.js';
import type { PageTransport } from '../../../src/engine/page-script/script-page.js';

/** Runs the extension's in-page code through Playwright, so it can be tested without Chrome APIs. */
export function playwrightTransport(page: Page): PageTransport {
  return {
    async run(op, frameId) {
      const frames = page.frames().map((frame, index) => ({ frame, index }));
      const targets = frameId === undefined ? frames : frames.filter((f) => f.index === frameId);
      return Promise.all(
        targets.map(async ({ frame, index }) => ({ frameId: index, result: await frame.evaluate(pageRun, op) }))
      );
    },
    async goto(url) {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
    },
    url: async () => page.url(),
  };
}
