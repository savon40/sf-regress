import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect } from 'chai';
import { chromium, type Browser, type Page } from 'playwright';
import { pageRun, type RecordEvent } from '../../src/engine/page-script/page.js';
import { ScriptPage } from '../../src/engine/page-script/script-page.js';
import { pageEventsToSteps } from '../../src/engine/record/from-page.js';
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

/** A form for the recorder: labels, a native picklist, a checkbox, a dialog, two buttons with one name. */
const RECORD_PAGE = `<html><body>
  <h1>New Account</h1>
  <label for="name">*Account Name</label><input id="name">
  <label for="ind">Industry</label><select id="ind"><option>--None--</option><option>Banking</option></select>
  <label><input type="checkbox" id="active"> Active</label>
  <button id="save" onclick="document.getElementById('out').textContent = 'Saved ' + document.getElementById('name').value + ' ' + document.getElementById('ind').value + (document.getElementById('active').checked ? ' active' : '')">Save</button>
  <div id="out"></div>
  <div role="dialog" aria-label="Confirm">
    <button onclick="document.getElementById('done').textContent = 'confirmed'">OK</button>
  </div>
  <div id="done"></div>
  <button>Delete</button><button id="second-delete">Delete</button>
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
      else if (req.url === '/record') res.end(RECORD_PAGE);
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

  it('records clicks, typing, picklists and checks as steps that replay', async () => {
    const record = (action: 'start' | 'check' | 'take' | 'stop'): Promise<unknown> =>
      page.evaluate(pageRun, { op: 'record' as const, action });
    await page.goto(`${baseUrl}/record`);
    await record('start');
    await page.click('#name');
    await page.fill('#name', 'Acme');
    await page.press('#name', 'Tab');
    await page.selectOption('#ind', 'Banking');
    await page.click('#active');
    await page.click('#save');
    await record('check');
    await page.click('#out'); // a check: not a click
    await page.click('text=OK');
    await page.click('#second-delete');
    const events = (await record('take')) as RecordEvent[];
    await record('stop');

    const notes: string[] = [];
    const steps = pageEventsToSteps(
      { baseUrl, startUrl: `${baseUrl}/record`, startedAt: '', events, navigations: [] },
      notes
    );
    expect(steps.map((step) => [step.type, step.args])).to.deep.equal([
      ['browser.goto', { path: '/record' }],
      ['browser.fill', { field: 'Account Name', value: 'Acme' }],
      ['browser.select', { field: 'Industry', value: 'Banking' }],
      ['browser.click', { checkbox: 'Active' }],
      ['browser.click', { button: 'Save' }],
      ['browser.expectVisible', { text: 'Saved Acme Banking active' }],
      ['browser.click', { button: 'OK', in: 'Confirm' }],
      ['browser.click', { button: 'Delete' }],
    ]);
    expect(steps.at(-1)?.comment, 'the second Delete button is not the first match').to.match(/review/);

    // Replay everything but the ambiguous Delete on a fresh page.
    const fresh = await browser.newPage();
    try {
      const replay = harness(new ScriptPage(playwrightTransport(fresh)), baseUrl);
      for (const step of steps.slice(0, -1)) {
        // eslint-disable-next-line no-await-in-loop
        await runStep(replay, step.type, { ...step.args, ...(step.type.startsWith('browser.expect') ? short : {}) });
      }
      expect(await fresh.locator('#out').textContent()).to.equal('Saved Acme Banking active');
      expect(await fresh.locator('#done').textContent()).to.equal('confirmed');
    } finally {
      await fresh.close();
    }
  });

  it('never records what is typed in a password field', async () => {
    const record = (action: 'start' | 'check' | 'take' | 'stop'): Promise<unknown> =>
      page.evaluate(pageRun, { op: 'record' as const, action });
    await page.goto(`${baseUrl}/record`);
    await page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<label for="pw">Password</label><input id="pw" type="password">');
    });
    await record('start');
    await page.fill('#pw', 'hunter2');
    await page.press('#pw', 'Tab');
    await record('check');
    await page.click('#pw'); // a check on a password field checks it's there, not its value
    const events = (await record('take')) as RecordEvent[];
    await record('stop');

    expect(JSON.stringify(events)).not.to.contain('hunter2');
    expect(events.map((e) => [e.kind, e.secret, e.check])).to.deep.equal([
      ['fill', true, undefined],
      ['check', undefined, 'visible'],
    ]);
    const notes: string[] = [];
    pageEventsToSteps({ baseUrl, startUrl: `${baseUrl}/record`, startedAt: '', events, navigations: [] }, notes);
    expect(notes.join('\n')).to.match(/password was typed here/);
  });
});
