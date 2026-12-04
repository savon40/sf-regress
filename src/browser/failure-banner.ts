import type { Page } from 'playwright';

const BANNER_ID = 'sf-regress-failure';

/**
 * Show a failed step's error as a red banner across the top of the page, so someone watching
 * a headed run sees what went wrong where it went wrong. Replaces any earlier banner.
 */
export async function showFailureBanner(
  page: Page,
  banner: { title: string; detail: string; hint: string }
): Promise<void> {
  await page.evaluate(
    ({ id, title, detail, hint }) => {
      document.getElementById(id)?.remove();
      const box = document.createElement('div');
      box.id = id;
      box.setAttribute('role', 'alert');
      box.style.cssText = [
        'position:fixed',
        'top:12px',
        'left:50%',
        'transform:translateX(-50%)',
        'z-index:2147483647',
        'max-width:min(900px,calc(100vw - 32px))',
        'padding:14px 18px',
        'border-radius:8px',
        'background:#ba0517',
        'color:#fff',
        'font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
        'box-shadow:0 6px 24px rgba(0,0,0,.35)',
        'white-space:pre-wrap',
      ].join(';');

      const heading = document.createElement('div');
      heading.style.cssText = 'font-weight:700;font-size:15px;margin-bottom:6px';
      heading.textContent = title;
      const body = document.createElement('div');
      body.textContent = detail;
      const footer = document.createElement('div');
      footer.style.cssText = 'margin-top:10px;opacity:.85;font-size:12px';
      footer.textContent = hint;

      box.append(heading, body, footer);
      document.body.append(box);
    },
    { id: BANNER_ID, ...banner }
  );
}
