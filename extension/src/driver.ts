import type { Target } from './page.js';

export type { Target } from './page.js';

/** Drives the user's Salesforce tab. Two implementations: content script (default) and debugger. */
export type Driver = {
  readonly label: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Full page load of a URL in the tab. */
  navigate(url: string): Promise<void>;
  /** Waits until the target is visible (in any frame), resolving with a short description of where it was found. */
  waitForVisible(target: Target, timeoutMs?: number): Promise<string>;
  click(target: Target): Promise<void>;
  fill(target: Target, value: string): Promise<void>;
  currentPath(): Promise<string>;
};

export const DEFAULT_TIMEOUT_MS = 15_000;

/** Polls until `probe` returns a value other than null/undefined/false. Errors (e.g. mid-navigation) are retried. */
export async function waitFor<T>(
  what: string,
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value !== null && value !== undefined && value !== false) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(250);
  }
  const reason = lastError instanceof Error ? ` (last error: ${lastError.message})` : '';
  throw new Error(`Timed out after ${timeoutMs / 1000}s waiting for ${what}${reason}`);
}

export function describe(target: Target): string {
  return `${target.kind} "${target.name}"`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
