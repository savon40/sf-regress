import { createInterface } from 'node:readline';
import type { Page } from 'playwright';

/** Resolve when the user presses Enter in the terminal or closes the browser page, whichever comes first. */
export async function waitForEnterOrClose(page: Page): Promise<void> {
  const rl = createInterface({ input: process.stdin });
  try {
    await new Promise<void>((resolve) => {
      rl.once('line', () => resolve());
      rl.once('close', () => resolve());
      page.once('close', () => resolve());
    });
  } finally {
    rl.close();
  }
}
