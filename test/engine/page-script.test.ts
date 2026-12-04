import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect } from 'chai';
import { chromium, type Browser, type Page } from 'playwright';
import { ScriptPage } from '../../src/engine/page-script/script-page.js';
import { expectFailure, harness, runStep, type Harness } from './steps/helpers.js';
import { playwrightTransport } from './steps/script-transport.js';

/** A Lightning Setup page: the classic page sits in an iframe, with old-style input buttons. */
const SETUP_FRAME = `<html><body>
  <h1>Custom Settings</h1>
  <input type="button" class="btn" value="New" onclick="document.getElementById('out').textContent='new clicked'">
  <div id="out"></div>
</body></html>`;

const SETUP_PAGE = `<html><body>
  <div role="tablist"><span role="tab" aria-selected="true">Setup</span><span role="tab">Object Manager</span></div>
  <iframe src="/frame" style="width:800px;height:400px"></iframe>
</body></html>`;

const FORM_PAGE = `<html><body>
  <form onsubmit="event.preventDefault(); document.getElementById('out').textContent='searched ' + document.getElementById('q').value">
    <label for="q">Search</label><input id="q">
  </form>
  <div class="card"><span>Card</span></div>
  <div id="out"></div>
</body></html>`;

describe('in-page script driver (extension) - beyond the shared browser step tests', function () {
  this.timeout(30_000);
  let browser: Browser;
  let server: Server;
  let baseUrl: string;
  let page: Page;
  let h: Harness;

  before(async () => {
    server = createServer((req, res) => {
      res.setHeader('content-type', 'text/html');
      if (req.url === '/frame') res.end(SETUP_FRAME);
      else if (req.url === '/form') res.end(FORM_PAGE);
      else res.end(SETUP_PAGE);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch({ headless: true });
  });

  after(async () => {
    await browser?.close();
    server?.close();
  });

  beforeEach(async () => {
    page = await browser.newPage();
    h = harness(new ScriptPage(playwrightTransport(page)), baseUrl);
  });

  afterEach(async () => {
    await page.close();
  });

  const short = { timeout: 1000 };

  it('finds and clicks classic input buttons inside an iframe (Setup pages)', async () => {
    await runStep(h, 'browser.goto', { path: '/setup' });
    await runStep(h, 'browser.click', { button: 'New' });
    await runStep(h, 'browser.expectText', { text: 'new clicked', contains: 'new clicked' });
    const frame = page.frames()[1];
    expect(await frame.locator('#out').textContent()).to.equal('new clicked');
  });

  it('names unselected tabs in hints', async () => {
    await runStep(h, 'browser.goto', { path: '/setup' });
    const message = await expectFailure(runStep(h, 'browser.click', { button: 'Delete', ...short }));
    expect(message).to.equal(
      'Could not find a visible button "Delete" within 1s. Is it on another tab? Not selected: Object Manager'
    );
  });

  it('presses Enter in the focused field, submitting its form', async () => {
    await runStep(h, 'browser.goto', { path: '/form' });
    await runStep(h, 'browser.fill', { field: 'Search', value: 'acme' });
    await page.locator('#q').focus();
    await runStep(h, 'browser.press', { key: 'Enter' });
    expect(await page.locator('#out').textContent()).to.equal('searched acme');
  });

  it('supports CSS selectors and refuses Playwright-only selectors', async () => {
    await runStep(h, 'browser.goto', { path: '/form' });
    await runStep(h, 'browser.expectVisible', { selector: 'css=.card span' });
    await runStep(h, 'browser.expectVisible', { selector: '.card' });
    const message = await expectFailure(runStep(h, 'browser.click', { selector: 'text=Card', ...short }));
    expect(message).to.match(/Could not find a visible selector "text=Card"/);
  });
});
