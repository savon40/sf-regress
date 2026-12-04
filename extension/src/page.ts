/**
 * The code that runs inside the Salesforce page. Both drivers inject `pageRun` by serialising it
 * (chrome.scripting.executeScript for the content-script driver, Runtime.evaluate for the debugger
 * driver), so it must be completely self-contained: no imports, no references to anything outside.
 */

export type Target = { kind: 'field' | 'button' | 'text'; name: string };

export type PageOp =
  | { action: 'probe'; target: Target } // is it there and visible? -> boolean
  | { action: 'point'; target: Target } // scroll into view, return its centre -> {x, y} | null
  | { action: 'click'; target: Target } // click with simulated events -> boolean (false = not found yet)
  | { action: 'fill'; target: Target; value: string }; // set a field's value with simulated events -> boolean

export type PageResult = boolean | { x: number; y: number } | null;

export function pageRun(op: PageOp): PageResult {
  const clean = (text: string | null | undefined): string =>
    (text ?? '')
      .replace(/\s+/g, ' ')
      .replace(/^\s*\*\s*/, '')
      .trim();

  // Lightning keeps hidden copies of earlier pages in the DOM; only visible elements count.
  const visible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    return typeof el.checkVisibility === 'function' ? el.checkVisibility({ visibilityProperty: true }) : true;
  };

  // Every element, including inside shadow roots. (In a content script's isolated world, LWC's
  // synthetic shadow is plain DOM; native shadow roots are walked through `shadowRoot`.)
  const elements: Element[] = [];
  const seen = new Set<Element>();
  const walk = (root: Document | ShadowRoot): void => {
    for (const el of Array.from(root.querySelectorAll('*'))) {
      if (seen.has(el)) continue;
      seen.add(el);
      elements.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);

  const findButton = (name: string): Element | undefined =>
    elements.find((el) => {
      const isButton =
        el.tagName === 'BUTTON' ||
        el.getAttribute('role') === 'button' ||
        (el.tagName === 'INPUT' && ['button', 'submit'].includes((el as HTMLInputElement).type)); // classic Setup pages
      if (!isButton || !visible(el)) return false;
      const value = el.tagName === 'INPUT' ? (el as HTMLInputElement).value : el.textContent;
      return clean(value) === name || el.getAttribute('aria-label') === name || el.getAttribute('title') === name;
    });

  const findField = (name: string): Element | undefined => {
    for (const label of elements) {
      if (label.tagName !== 'LABEL' || clean(label.textContent) !== name || !visible(label)) continue;
      // Match `for` ids by hand: Lightning's synthetic shadow throws on ShadowRoot.getElementById.
      const forId = label.getAttribute('for');
      const root = label.getRootNode();
      const sameId = forId ? elements.filter((el) => el.id === forId) : [];
      const byFor = sameId.find((el) => el.getRootNode() === root) ?? sameId[0];
      const nearby = label.closest('.slds-form-element')?.querySelector('input, textarea, select');
      const input = byFor ?? nearby;
      if (input && visible(input)) return input;
    }
    return undefined;
  };

  const findText = (text: string): Element | undefined =>
    elements.find((el) => el.children.length === 0 && clean(el.textContent).includes(text) && visible(el));

  const target = op.target;
  const found =
    target.kind === 'button'
      ? findButton(target.name)
      : target.kind === 'field'
      ? findField(target.name)
      : findText(target.name);
  if (!found) return op.action === 'point' ? null : false;
  if (op.action === 'probe') return true;

  found.scrollIntoView({ block: 'center', inline: 'center' });
  const rect = found.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  if (op.action === 'point') return { x, y };

  const html = found as HTMLElement;
  const mouse = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, view: window };
  const pointer = { ...mouse, pointerId: 1, pointerType: 'mouse', isPrimary: true };
  html.dispatchEvent(new PointerEvent('pointerdown', pointer));
  html.dispatchEvent(new MouseEvent('mousedown', mouse));
  html.focus();
  html.dispatchEvent(new PointerEvent('pointerup', pointer));
  html.dispatchEvent(new MouseEvent('mouseup', mouse));
  html.dispatchEvent(new MouseEvent('click', mouse));
  if (op.action === 'click') return true;

  // fill: use the native value setter (bypasses any framework wrapper), then fire the events
  // Lightning inputs listen for to pick up the new value.
  const input = found as HTMLInputElement | HTMLTextAreaElement;
  const proto = found.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(input, op.value);
  input.dispatchEvent(
    new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: op.value })
  );
  input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  input.blur();
  return true;
}
