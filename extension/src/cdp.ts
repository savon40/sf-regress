/**
 * Drives the user's own tab through chrome.debugger (the Chrome DevTools Protocol - the same
 * protocol Playwright uses). Elements are found by running code in the page; clicks and typing are
 * sent as real (trusted) input events, which Lightning components respond to like a person's.
 */

export type Target = { kind: 'field' | 'button'; name: string };

type Point = { x: number; y: number };

type EvaluateResult = {
  result: { value?: unknown };
  exceptionDetails?: { text?: string; exception?: { description?: string } };
};

export class TabDriver {
  private readonly debuggee: chrome.debugger.Debuggee;

  public constructor(tabId: number) {
    this.debuggee = { tabId };
  }

  public async attach(): Promise<void> {
    try {
      await chrome.debugger.attach(this.debuggee, '1.3');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/already attached/i.test(message)) {
        throw new Error('Another debugger is attached to this tab. Close DevTools on the tab, then try again.');
      }
      throw error;
    }
  }

  public async detach(): Promise<void> {
    try {
      await chrome.debugger.detach(this.debuggee);
    } catch {
      // already detached (tab closed, or the user dismissed the debugging bar)
    }
  }

  public async navigate(url: string): Promise<void> {
    await this.send('Page.navigate', { url });
    await this.waitFor('page to load', () => this.evaluate<boolean>('document.readyState === "complete"'), 30_000);
  }

  public async evaluate<T>(expression: string): Promise<T> {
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

  /** Polls until `probe` returns a non-empty value. Errors while the page is navigating are retried. */
  public async waitFor<T>(
    what: string,
    probe: () => Promise<T | null | undefined | false>,
    timeoutMs = 15_000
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

  /** Waits for a visible element, scrolls it into view, and returns its centre. */
  public locate(target: Target, timeoutMs = 15_000): Promise<Point> {
    const expression = `(${pageLocate.toString()})(${JSON.stringify(target.kind)}, ${JSON.stringify(target.name)})`;
    return this.waitFor(`${target.kind} "${target.name}"`, () => this.evaluate<Point | null>(expression), timeoutMs);
  }

  public async click(target: Target): Promise<void> {
    const { x, y } = await this.locate(target);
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

  private send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    return chrome.debugger.sendCommand(this.debuggee, method, params);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs inside the page (serialised with toString), so it must be self-contained.
 * Walks the DOM including shadow roots, ignores hidden elements (Lightning keeps hidden copies of
 * earlier pages), and returns the centre of the matching element, or null if there isn't one yet.
 */
function pageLocate(kind: 'field' | 'button', name: string): { x: number; y: number } | null {
  const clean = (text: string | null | undefined): string =>
    (text ?? '')
      .replace(/\s+/g, ' ')
      .replace(/^\s*\*\s*/, '')
      .trim();
  const visible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    return typeof el.checkVisibility === 'function' ? el.checkVisibility({ visibilityProperty: true }) : true;
  };
  const elements: Element[] = [];
  const walk = (root: Document | ShadowRoot): void => {
    for (const el of Array.from(root.querySelectorAll('*'))) {
      elements.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);

  let found: Element | null | undefined;
  if (kind === 'button') {
    found = elements.find(
      (el) =>
        el.tagName === 'BUTTON' &&
        visible(el) &&
        (clean(el.textContent) === name || el.getAttribute('aria-label') === name || el.getAttribute('title') === name)
    );
  } else {
    for (const label of elements) {
      if (label.tagName !== 'LABEL' || clean(label.textContent) !== name || !visible(label)) continue;
      // Lightning's synthetic shadow DOM throws on ShadowRoot.getElementById, so match ids by hand,
      // preferring an element in the label's own shadow root.
      const forId = label.getAttribute('for');
      const root = label.getRootNode();
      const sameId = forId ? elements.filter((el) => el.id === forId) : [];
      const byFor = sameId.find((el) => el.getRootNode() === root) ?? sameId[0];
      const nearby = label.closest('.slds-form-element')?.querySelector('input, textarea, select');
      const input = byFor ?? nearby;
      if (input && visible(input)) {
        found = input;
        break;
      }
    }
  }
  if (!found) return null;
  found.scrollIntoView({ block: 'center', inline: 'center' });
  const rect = found.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}
