/**
 * Fallback driver: chrome.debugger (the Chrome DevTools Protocol - what Playwright uses). Clicks and
 * typing are real (trusted) input, for components that ignore simulated events. Limits: it can't
 * attach while another extension has an iframe in the page (Salesforce Inspector etc.), Chrome shows a
 * "started debugging this browser" bar, and it only searches the main frame.
 */
import { DEFAULT_TIMEOUT_MS, describe, waitFor, type Driver } from './driver.js';
import { pageRun, type PageOp, type Target } from './page.js';

type Point = { x: number; y: number };

type EvaluateResult = {
  result: { value?: unknown };
  exceptionDetails?: { text?: string; exception?: { description?: string } };
};

export class DebuggerDriver implements Driver {
  public readonly label = 'debugger';
  private readonly debuggee: chrome.debugger.Debuggee;

  public constructor(tabId: number) {
    this.debuggee = { tabId };
  }

  public async start(): Promise<void> {
    try {
      await chrome.debugger.attach(this.debuggee, '1.3');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/already attached/i.test(message)) {
        throw new Error('Another debugger is attached to this tab. Close DevTools on the tab, then try again.');
      }
      if (/chrome-extension:\/\/ URL of different extension/i.test(message)) {
        throw new Error(
          'Another extension (e.g. Salesforce Inspector) has a frame in this page, so the debugger cannot attach. Use the page script driver, or turn that extension off.'
        );
      }
      throw error;
    }
  }

  public async stop(): Promise<void> {
    try {
      await chrome.debugger.detach(this.debuggee);
    } catch {
      // already detached (tab closed, or the user dismissed the debugging bar)
    }
  }

  public async navigate(url: string): Promise<void> {
    await this.send('Page.navigate', { url });
    await waitFor('the page to load', () => this.evaluate<boolean>('document.readyState === "complete"'), 30_000);
  }

  public async waitForVisible(target: Target, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
    await waitFor(describe(target), () => this.page<boolean>({ action: 'probe', target }), timeoutMs);
    return 'the main page';
  }

  public async click(target: Target): Promise<void> {
    const { x, y } = await waitFor(describe(target), () => this.page<Point | null>({ action: 'point', target }));
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  public async fill(target: Target, value: string): Promise<void> {
    await this.click(target);
    // Select whatever is already in the field so the new value replaces it.
    await this.evaluate('document.execCommand("selectAll")');
    await this.send('Input.insertText', { text: value });
  }

  public currentPath(): Promise<string> {
    return this.evaluate<string>('location.pathname');
  }

  private page<T>(op: PageOp): Promise<T> {
    return this.evaluate<T>(`(${pageRun.toString()})(${JSON.stringify(op)})`);
  }

  private async evaluate<T>(expression: string): Promise<T> {
    const response = (await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as EvaluateResult;
    if (response.exceptionDetails) {
      const detail = response.exceptionDetails.exception?.description ?? response.exceptionDetails.text;
      throw new Error(`Script error in the page: ${detail ?? 'unknown'}`);
    }
    return response.result.value as T;
  }

  private send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    return chrome.debugger.sendCommand(this.debuggee, method, params);
  }
}
