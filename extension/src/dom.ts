/** Small DOM helpers shared by the side panel's modules. */

export type Tone = 'ok' | 'err' | 'dim' | '';

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
export const button = (id: string): HTMLButtonElement => $<HTMLButtonElement>(id);

/** Appends a line of text to a box. Returns the line. */
export function append(box: HTMLElement, message: string, tone: Tone = '', className = ''): HTMLElement {
  const line = document.createElement('div');
  line.textContent = message;
  line.className = [tone, className].filter(Boolean).join(' ');
  box.append(line);
  line.scrollIntoView({ block: 'nearest' });
  return line;
}

/** Fills a list element with one item per line. */
export function fillList(list: HTMLElement, lines: string[]): void {
  list.replaceChildren(
    ...lines.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    })
  );
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** "Partner record type ids" -> "partner-record-type-ids" */
export function fileSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\.ya?ml$/, '')
    .replace(/[^a-z0-9/]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
