/**
 * Code that runs inside the Salesforce page, for drivers that can't use Playwright (the Chrome
 * extension). It is injected by serialising `pageRun` (chrome.scripting.executeScript, CDP
 * Runtime.evaluate, Playwright's page.evaluate in tests), so it must be completely self-contained:
 * no imports and no references to anything outside the function. Types are fine - they are erased.
 *
 * It mirrors how the CLI's Playwright locators resolve targets (src/browser/locate.ts): roles and
 * accessible names, field labels (with Lightning's required "*"), `in:` dialogs and console tabs,
 * read-only field values on record pages, and only *visible* elements (Lightning keeps hidden
 * copies of earlier pages). Acting uses simulated DOM events.
 */
import type { Target } from '../steps/target.js';

export type PageOp =
  | { op: 'count'; target: Target }
  | { op: 'click'; target: Target }
  | { op: 'fill'; target: Target; value: string }
  /** Types text key by key (lookups search on input events), replacing what's there. */
  | { op: 'type'; target: Target; text: string }
  | { op: 'info'; target: Target }
  | { op: 'selectNative'; target: Target; label: string }
  /** Clicks a visible option in a dropdown (`listId` = the field's aria-controls) whose name is or starts with `name`. */
  | { op: 'clickOption'; listId: string | null; name: string; match: 'exact' | 'startsWith' }
  | { op: 'read'; target: Target }
  | { op: 'tabs' }
  /** Key events on the focused element. Only acts in the frame that has focus, unless `force`. */
  | { op: 'press'; key: string; force: boolean }
  /**
   * Recording (the extension's "Record"): start/stop listening to the person's clicks and typing,
   * check = the next click adds a check instead of clicking, take = buffered events (when there
   * is no extension messaging, e.g. in tests).
   */
  | { op: 'record'; action: 'start' | 'stop' | 'check' | 'endCheck' | 'take' };

/**
 * Something the person did while recording, already described as a target the driver will find
 * again. Sent to the extension as `{ forceClawRecord: RecordEvent }`.
 */
export type RecordEvent = {
  t: number;
  url: string;
  /** fill: the final text typed into a field; select: a native picklist choice; check: a check the person added. */
  kind: 'click' | 'fill' | 'select' | 'press' | 'check';
  target: Target | null;
  /** The element's ARIA role (combobox, option, textbox, ...). */
  role: string;
  value?: string;
  /** For checks: check the field's value, or that the element is shown. */
  check?: 'value' | 'visible';
  /** The target finds a different element first, so replay may click the wrong thing. */
  unsure?: boolean;
  /** A password field: its value is never read or recorded. */
  secret?: boolean;
};

export type ElementInfo = { tag: string; ariaControls: string | null; ariaExpanded: string | null };

export type PageResult = number | boolean | string[] | ElementInfo | RecordEvent[] | null;

// One function on purpose: it is serialised into the page, so all its helpers must live inside it.
// eslint-disable-next-line complexity
export function pageRun(request: PageOp): PageResult {
  // ---- DOM walking --------------------------------------------------------------------------

  /** Every element in document order, including inside shadow roots. */
  let elements: Element[] = [];
  let order = new Map<Element, number>();
  /** <label for=...> elements by the id they point at. */
  const labelsFor = new Map<string, Element[]>();
  /** (Re)reads the page. Done once per call; the recorder does it again for each event. */
  const refresh = (): void => {
    elements = [];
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
    order = new Map(elements.map((el, i) => [el, i]));
    labelsFor.clear();
    for (const el of elements) {
      const forId = el.tagName === 'LABEL' ? el.getAttribute('for') : null;
      if (forId) labelsFor.set(forId, [...(labelsFor.get(forId) ?? []), el]);
    }
  };
  refresh();

  /** Parent across shadow boundaries. */
  const parentOf = (node: Node): Node | null =>
    node.parentNode instanceof ShadowRoot ? node.parentNode.host : node.parentNode;
  const isInside = (el: Element, ancestor: Element): boolean => {
    for (let node: Node | null = el; node; node = parentOf(node)) if (node === ancestor) return true;
    return false;
  };
  /** Descendants across shadow boundaries, in document order. */
  const descendants = (root: Element): Element[] => elements.filter((el) => el !== root && isInside(el, root));
  /** Element by id. Ids can repeat across Lightning's cached pages: prefer one in `near`'s shadow root, then a visible one. */
  const byId = (id: string, near?: Element): Element | undefined => {
    const all = elements.filter((el) => el.id === id);
    return all.find((el) => near?.getRootNode() === el.getRootNode()) ?? all.find((el) => visible(el)) ?? all[0];
  };
  const visible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    return typeof el.checkVisibility === 'function' ? el.checkVisibility({ visibilityProperty: true }) : true;
  };

  // ---- Text and names -----------------------------------------------------------------------

  const norm = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();

  /** Text content through shadow roots and slots, skipping display:none. */
  const deepText = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (node instanceof HTMLSlotElement) return node.assignedNodes({ flatten: true }).map(deepText).join('');
    if (node instanceof Element) {
      if (['SCRIPT', 'STYLE', 'TEMPLATE'].includes(node.tagName)) return '';
      if (getComputedStyle(node).display === 'none') return '';
      const children = node.shadowRoot ? node.shadowRoot.childNodes : node.childNodes;
      return Array.from(children).map(deepText).join(' ');
    }
    return Array.from(node.childNodes).map(deepText).join(' ');
  };

  /** Whole name (default) or substring, case-insensitive, whitespace-tolerant. */
  const nameMatches = (actual: string, wanted: string, exact = true): boolean => {
    const a = norm(actual).toLowerCase();
    const w = norm(wanted).toLowerCase();
    return exact ? a === w : a.includes(w);
  };
  /** Field labels may carry a required marker: "*Account Name" or "Last Name *". */
  const stripStar = (text: string): string =>
    norm(text)
      .replace(/^\*\s*/, '')
      .replace(/\s*\*$/, '');

  const IMPLICIT_ROLES: Record<string, string> = {
    BUTTON: 'button',
    A: 'link',
    H1: 'heading',
    H2: 'heading',
    H3: 'heading',
    H4: 'heading',
    H5: 'heading',
    H6: 'heading',
    OPTION: 'option',
    DIALOG: 'dialog',
    TEXTAREA: 'textbox',
    SELECT: 'combobox',
  };
  const roleOf = (el: Element): string => {
    const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0];
    if (explicit) return explicit;
    if (el.tagName === 'A') return el.hasAttribute('href') ? 'link' : '';
    if (el.tagName === 'INPUT') {
      const type = (el as HTMLInputElement).type;
      if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
      if (type === 'checkbox' || type === 'radio') return type;
      return type === 'hidden' ? '' : 'textbox';
    }
    return IMPLICIT_ROLES[el.tagName] ?? '';
  };

  /** Texts that label a form control: each <label>, each aria-labelledby element, aria-label. */
  const labelsOf = (el: Element): string[] => {
    const labels: string[] = [];
    const ids = el.getAttribute('aria-labelledby')?.split(/\s+/).filter(Boolean) ?? [];
    const parts = ids
      .map((id) => byId(id, el))
      .filter((l): l is Element => Boolean(l))
      .map((l) => deepText(l));
    labels.push(...parts);
    if (parts.length > 1) labels.push(parts.join(' '));
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel) labels.push(ariaLabel);
    for (const label of el.id ? labelsFor.get(el.id) ?? [] : []) labels.push(deepText(label));
    for (let node = parentOf(el); node; node = parentOf(node)) {
      if (node instanceof HTMLLabelElement) labels.push(deepText(node));
    }
    return labels;
  };

  const NAME_FROM_CONTENT = new Set(['button', 'link', 'tab', 'option', 'menuitem', 'heading', 'checkbox', 'cell']);
  /**
   * The names an element can be matched by - an approximation of the ARIA name: labels
   * (aria-labelledby, aria-label, <label>), else its content for buttons, links, tabs...;
   * plus title and an input button's value.
   */
  const namesOf = (el: Element): string[] => {
    const names = labelsOf(el);
    if (names.length === 0 && NAME_FROM_CONTENT.has(roleOf(el))) names.push(deepText(el));
    if (el.tagName === 'INPUT' && roleOf(el) === 'button') names.push((el as HTMLInputElement).value);
    const title = el.getAttribute('title');
    if (title) names.push(title);
    return names;
  };

  // ---- Targets ------------------------------------------------------------------------------

  const KINDS = ['button', 'link', 'tab', 'field', 'text', 'option', 'menuitem', 'checkbox', 'heading', 'selector'];
  const kindOf = (target: Target): string =>
    KINDS.find((k) => (target as Record<string, unknown>)[k] !== undefined) ?? '';

  /** `in:` - the last visible dialog with that name, or console tab panel with that heading. */
  const scopeOf = (target: Target): Element | null | undefined => {
    if (!target.in) return undefined;
    const name = target.in;
    const candidates = elements.filter((el) => {
      const role = roleOf(el);
      if (role === 'dialog') return namesOf(el).some((n) => nameMatches(n, name, target.exact));
      if (role === 'tabpanel') {
        return descendants(el).some(
          (h) => roleOf(h) === 'heading' && namesOf(h).some((n) => nameMatches(n, name, target.exact))
        );
      }
      return false;
    });
    return candidates.filter(visible).at(-1) ?? null;
  };

  const CONTROL_ROLES = new Set([
    'textbox',
    'combobox',
    'checkbox',
    'radio',
    'listbox',
    'searchbox',
    'spinbutton',
    'switch',
  ]);
  const isControl = (el: Element): boolean =>
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
      ? roleOf(el) !== '' || (el as HTMLInputElement).type !== 'hidden'
      : CONTROL_ROLES.has(roleOf(el));

  const cssMatches = (selector: string): Element[] => {
    const css = selector.replace(/^css=/, '');
    if (/^(text=|xpath=|\/\/|internal:|role=|id=)/.test(css) || css.includes('>>')) {
      throw new Error(`Selector "${selector}" is a Playwright selector; only CSS selectors work in the extension`);
    }
    const found = new Set<Element>();
    for (const root of [document, ...elements.filter((el) => el.shadowRoot).map((el) => el.shadowRoot as ShadowRoot)]) {
      for (const el of Array.from(root.querySelectorAll(css))) found.add(el);
    }
    return elements.filter((el) => found.has(el));
  };

  /** All visible elements matching the target, in document order. Fields resolve to editable controls only. */
  const findAll = (target: Target): Element[] => {
    const scope = scopeOf(target);
    if (scope === null) return [];
    const pool = scope ? descendants(scope) : elements;
    const kind = kindOf(target);
    const value = (target as Record<string, unknown>)[kind];
    const wanted = typeof value === 'string' ? value : '';
    let matches: Element[];
    if (kind === 'field') {
      matches = pool.filter(
        (el) => isControl(el) && labelsOf(el).some((l) => nameMatches(stripStar(l), wanted, target.exact))
      );
    } else if (kind === 'text') {
      const want = norm(wanted).toLowerCase();
      const hidden = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE']);
      // Cheap filter on textContent first, then the rendered text (innerText skips hidden parts).
      const hits = pool.filter((el) => {
        if (hidden.has(el.tagName) || !norm(el.textContent).toLowerCase().includes(want)) return false;
        const shown = norm(el instanceof HTMLElement ? el.innerText : el.textContent);
        return target.exact ? shown === norm(wanted) : shown.toLowerCase().includes(want);
      });
      // The deepest elements containing the text, not every ancestor.
      matches = hits.filter((el) => !hits.some((other) => other !== el && isInside(other, el)));
    } else if (kind === 'selector') {
      matches = cssMatches(wanted).filter((el) => !scope || isInside(el, scope));
    } else {
      matches = pool.filter(
        (el) => roleOf(el) === kind && namesOf(el).some((n) => nameMatches(n, wanted, target.exact))
      );
    }
    return matches.filter(visible);
  };

  /**
   * Read-only field displays on a record page: a Details layout item, a highlights-panel item
   * (label and value in one block), or any element tagged with the field's API name.
   */
  const fieldOutputs = (target: Target): Element[] => {
    const scope = scopeOf(target);
    if (scope === null) return [];
    const pool = scope ? descendants(scope) : elements;
    const field = String(target.field);
    return pool
      .filter((el) => {
        const tag = el.tagName.toLowerCase();
        if (tag === 'records-record-layout-item') return el.getAttribute('field-label') === field;
        if (tag === 'records-highlights-details-item') {
          return descendants(el).some((d) => norm(d.textContent) === field && d.children.length === 0);
        }
        return (el.getAttribute('data-target-selection-name') ?? '').endsWith(`.${field}`);
      })
      .filter(visible);
  };

  // ---- Acting -------------------------------------------------------------------------------

  const centre = (el: Element): { x: number; y: number } => {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  const clickElement = (el: Element): void => {
    const { x, y } = centre(el);
    const html = el as HTMLElement;
    const mouse = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, view: window };
    const pointer = { ...mouse, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    html.dispatchEvent(new PointerEvent('pointerdown', pointer));
    html.dispatchEvent(new MouseEvent('mousedown', mouse));
    html.focus();
    html.dispatchEvent(new PointerEvent('pointerup', pointer));
    html.dispatchEvent(new MouseEvent('mouseup', mouse));
    html.dispatchEvent(new MouseEvent('click', mouse));
  };

  /** Sets an input's value through the native setter (past any framework wrapper) and fires input. */
  const setValue = (el: Element, value: string, inputType = 'insertText'): void => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
    } else {
      el.textContent = value; // contenteditable / role=textbox
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType, data: value }));
  };

  const key = (el: Element, type: string, k: string): void => {
    el.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, composed: true }));
  };

  const deepActive = (): Element | null => {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  };

  /** An element's value as text lines: input value, data-value, or a record field's display. */
  const readLines = (el: Element, label?: string): string[] => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      return [el.value];
    }
    const dataValue = el.getAttribute('data-value');
    if (dataValue !== null) return [dataValue];
    const output = descendants(el).find((d) => d.getAttribute('slot') === 'outputField') ?? el;
    const inner = (output as HTMLElement).innerText?.trim();
    const text = inner || blockText(output);
    const lines = text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    // Highlights-panel fields render "Close Date\n12/31/2026": drop the label line.
    if (label && lines.length > 1 && stripStar(lines[0]).toLowerCase() === label.toLowerCase()) lines.shift();
    return lines;
  };

  /** Rendered text through shadow roots, with line breaks at block elements (innerText is empty there). */
  const blockText = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (node instanceof HTMLSlotElement) return node.assignedNodes({ flatten: true }).map(blockText).join('');
    if (node instanceof Element && getComputedStyle(node).display === 'none') return '';
    const children = node instanceof Element && node.shadowRoot ? node.shadowRoot.childNodes : node.childNodes;
    const block = node instanceof Element && /^(DIV|P|BR|LI|TR|H\d)$/.test(node.tagName) ? '\n' : '';
    return block + Array.from(children).map(blockText).join('') + block;
  };

  // ---- Recording ----------------------------------------------------------------------------

  type Recorder = { stop: () => void; checking: boolean; buffer: RecordEvent[] };
  const holder = window as unknown as { forceClawRecorder?: Recorder };

  const INTERACTIVE = new Set([
    'button',
    'link',
    'tab',
    'option',
    'menuitem',
    'menuitemradio',
    'menuitemcheckbox',
    'checkbox',
    'radio',
    'switch',
    'combobox',
    'textbox',
    'searchbox',
    'spinbutton',
    'treeitem',
  ]);

  const firstLine = (text: string | null | undefined): string =>
    (text ?? '')
      .split('\n')
      .map((l) => norm(l))
      .find(Boolean) ?? '';

  const dialogName = (el: Element): string | undefined => {
    for (let node = parentOf(el); node; node = parentOf(node)) {
      if (node instanceof Element && roleOf(node) === 'dialog') {
        const name = labelsOf(node).map(norm).find(Boolean);
        const heading = descendants(node).find((d) => roleOf(d) === 'heading');
        return name ?? (heading ? norm(deepText(heading)) : undefined);
      }
    }
    return undefined;
  };

  /** How the driver would name this element, and whether that name finds it again. */
  const targetOf = (el: Element): { target: Target | null; unsure: boolean } => {
    const role = roleOf(el);
    let target: Target | null = null;
    const label = labelsOf(el).map(stripStar).find(Boolean);
    if ((role === 'checkbox' || role === 'radio') && label) target = { checkbox: label };
    else if (isControl(el) && label) target = { field: label };
    else if (KINDS.includes(role)) {
      const name = role === 'option' ? firstLine((el as HTMLElement).innerText) : namesOf(el).map(norm).find(Boolean);
      if (name) target = { [role]: name };
    }
    if (!target) {
      const text = firstLine(el instanceof HTMLElement ? el.innerText : el.textContent);
      if (text && text.length <= 80) target = { text };
    }
    if (!target) return { target: null, unsure: true };
    const dialog = role === 'option' ? undefined : dialogName(el);
    if (dialog) target.in = dialog;
    const first = role === 'option' ? el : findAll(target)[0];
    const found = Boolean(first) && (first === el || isInside(el, first) || isInside(first, el));
    return { target, unsure: !found };
  };

  const recorder = (action: 'start' | 'stop' | 'check' | 'endCheck' | 'take'): PageResult => {
    const current = holder.forceClawRecorder;
    if (action === 'take') return current ? current.buffer.splice(0) : [];
    if (action === 'check' || action === 'endCheck') {
      if (current) current.checking = action === 'check';
      document.documentElement.style.cursor = action === 'check' ? 'crosshair' : '';
      return true;
    }
    if (action === 'stop') {
      current?.stop();
      delete holder.forceClawRecorder;
      document.documentElement.style.cursor = '';
      return true;
    }
    if (current) return true;

    const state: Recorder = { stop: () => {}, checking: false, buffer: [] };
    const runtime = (
      globalThis as { chrome?: { runtime?: { id?: string; sendMessage?: (message: unknown) => Promise<unknown> } } }
    ).chrome?.runtime;
    const emit = (event: Omit<RecordEvent, 't' | 'url'>): void => {
      const full: RecordEvent = { t: Date.now(), url: location.href, ...event };
      if (runtime?.id && runtime.sendMessage) runtime.sendMessage({ forceClawRecord: full }).catch(() => {});
      else state.buffer.push(full);
    };
    const pathOf = (event: Event): Element[] => event.composedPath().filter((n): n is Element => n instanceof Element);
    const pickFrom = (path: Element[]): Element | undefined =>
      path.find((el) => INTERACTIVE.has(roleOf(el)) || isControl(el)) ?? path[0];

    /** Fields typed into, waiting for the person to leave them. */
    const typing = new Map<Element, { target: Target | null; unsure: boolean; role: string }>();
    const isSecret = (el: Element): boolean => el instanceof HTMLInputElement && el.type === 'password';
    const valueOf = (el: Element): string =>
      isSecret(el)
        ? ''
        : el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.value
        : norm(el.textContent);
    const fillOf = (el: Element): { value: string; secret?: true } =>
      isSecret(el) ? { value: '', secret: true } : { value: valueOf(el) };
    const flush = (except?: Element): void => {
      for (const [el, described] of [...typing]) {
        if (el === except) continue;
        typing.delete(el);
        emit({ kind: 'fill', ...described, ...fillOf(el) });
      }
    };

    const onInput = (event: Event): void => {
      const el = pathOf(event)[0];
      if (!event.isTrusted || !el || el instanceof HTMLSelectElement) return;
      if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)) return;
      if (typing.has(el)) return;
      refresh();
      typing.set(el, { ...targetOf(el), role: roleOf(el) });
    };
    const onFocusOut = (event: Event): void => {
      const el = pathOf(event)[0];
      if (el && typing.has(el)) {
        const described = typing.get(el);
        typing.delete(el);
        if (described) emit({ kind: 'fill', ...described, ...fillOf(el) });
      }
    };
    const onChange = (event: Event): void => {
      const el = pathOf(event)[0];
      // Not checking isTrusted: browsers fire change on a select from script-like code paths too.
      if (!(el instanceof HTMLSelectElement)) return;
      refresh();
      const option = el.selectedOptions[0];
      emit({ kind: 'select', ...targetOf(el), role: 'combobox', value: norm(option?.label || option?.text) });
    };
    const onKeyDown = (event: Event): void => {
      const el = pathOf(event)[0];
      if (!event.isTrusted || (event as KeyboardEvent).key !== 'Enter' || el instanceof HTMLTextAreaElement) return;
      flush();
      emit({ kind: 'press', target: null, role: '', value: 'Enter' });
    };
    /** In check mode the page must not react to the click. */
    const swallow = (event: Event): void => {
      if (!state.checking || !event.isTrusted) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onCheck = (path: Element[]): void => {
      state.checking = false;
      document.documentElement.style.cursor = '';
      const output = path.find((el) =>
        ['RECORDS-RECORD-LAYOUT-ITEM', 'RECORDS-HIGHLIGHTS-DETAILS-ITEM'].includes(el.tagName)
      );
      if (output) {
        const label =
          output.getAttribute('field-label') ??
          firstLine(descendants(output).find((d) => d.children.length === 0 && norm(d.textContent))?.textContent);
        emit({
          kind: 'check',
          check: 'value',
          target: { field: label },
          role: 'field',
          unsure: false,
          value: readLines(output, label).join('\n'),
        });
        return;
      }
      const el = pickFrom(path);
      if (!el) return;
      const described = targetOf(el);
      if (isControl(el) && described.target?.field && !isSecret(el)) {
        emit({ kind: 'check', check: 'value', ...described, role: roleOf(el), value: readLines(el).join('\n') });
      } else {
        emit({ kind: 'check', check: 'visible', ...described, role: roleOf(el) });
      }
    };
    const onClick = (event: Event): void => {
      if (!event.isTrusted) return;
      const path = pathOf(event);
      if (state.checking) {
        swallow(event);
        refresh();
        onCheck(path);
        return;
      }
      const el = pickFrom(path);
      if (!el) return;
      // A click on a checkbox's label is followed by a click on the checkbox itself: record that one.
      const label = path.find((n): n is HTMLLabelElement => n instanceof HTMLLabelElement);
      if (
        !isControl(el) &&
        label?.control &&
        ['checkbox', 'radio'].includes((label.control as HTMLInputElement).type)
      ) {
        return;
      }
      flush(el);
      refresh();
      emit({ kind: 'click', ...targetOf(el), role: roleOf(el) });
    };

    const listeners: Array<[string, (event: Event) => void]> = [
      ['pointerdown', swallow],
      ['mousedown', swallow],
      ['pointerup', swallow],
      ['mouseup', swallow],
      ['click', onClick],
      ['input', onInput],
      ['focusout', onFocusOut],
      ['change', onChange],
      ['keydown', onKeyDown],
    ];
    for (const [type, listener] of listeners) document.addEventListener(type, listener, true);
    state.stop = (): void => {
      flush();
      for (const [type, listener] of listeners) document.removeEventListener(type, listener, true);
    };
    holder.forceClawRecorder = state;
    return true;
  };

  // ---- Operations ---------------------------------------------------------------------------

  switch (request.op) {
    case 'count':
      return findAll(request.target).length;
    case 'info': {
      const el = findAll(request.target)[0];
      if (!el) return null;
      return {
        tag: el.tagName.toLowerCase(),
        ariaControls: el.getAttribute('aria-controls'),
        ariaExpanded: el.getAttribute('aria-expanded'),
      };
    }
    case 'click': {
      const el = findAll(request.target)[0];
      if (!el) return false;
      clickElement(el);
      return true;
    }
    case 'fill': {
      const el = findAll(request.target)[0];
      if (!el) return false;
      clickElement(el);
      setValue(el, request.value);
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      (el as HTMLElement).blur();
      return true;
    }
    case 'type': {
      const el = findAll(request.target)[0];
      if (!el) return false;
      clickElement(el);
      setValue(el, '', 'deleteContentBackward');
      let typed = '';
      for (const char of request.text) {
        typed += char;
        key(el, 'keydown', char);
        setValue(el, typed);
        key(el, 'keyup', char);
      }
      return true;
    }
    case 'selectNative': {
      const el = findAll(request.target)[0];
      if (!(el instanceof HTMLSelectElement)) return false;
      const option = Array.from(el.options).find((o) => norm(o.label || o.text) === norm(request.label));
      if (!option) throw new Error(`No option "${request.label}" in the picklist`);
      el.value = option.value;
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return true;
    }
    case 'clickOption': {
      const list = request.listId ? byId(request.listId) : undefined;
      const pool = list ? descendants(list) : elements;
      const wanted = norm(request.name).toLowerCase();
      const option = pool.find((el) => {
        if (roleOf(el) !== 'option' || !visible(el)) return false;
        return namesOf(el).some((n) => {
          const name = norm(n).toLowerCase();
          return request.match === 'exact' ? name === wanted : name.startsWith(wanted);
        });
      });
      if (!option) return false;
      clickElement(option);
      return true;
    }
    case 'read': {
      const target = request.target;
      const inputs = findAll(target);
      const candidates = kindOf(target) === 'field' ? [...inputs, ...fieldOutputs(target)] : inputs;
      if (candidates.length === 0) return null;
      // Like Playwright's input.or(output).first(): the earliest in the document.
      candidates.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
      return readLines(candidates[0], target.field);
    }
    case 'tabs':
      return elements
        .filter((el) => roleOf(el) === 'tab' && el.getAttribute('aria-selected') !== 'true' && visible(el))
        .map((el) => (el as HTMLElement).innerText ?? '');
    case 'press': {
      if (!request.force && !document.hasFocus()) return false;
      const el = deepActive() ?? document.body;
      key(el, 'keydown', request.key);
      if (request.key.length === 1 || request.key === 'Enter') key(el, 'keypress', request.key);
      key(el, 'keyup', request.key);
      // A real Enter in a form field submits the form; simulated key events don't.
      if (request.key === 'Enter' && el instanceof HTMLInputElement && el.form) el.form.requestSubmit();
      return true;
    }
    case 'record':
      return recorder(request.action);
    default:
      return null;
  }
}
