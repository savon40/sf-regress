import { expect } from 'chai';
import { chromium, type Browser } from 'playwright';
import { showFailureBanner } from '../../src/browser/failure-banner.js';

describe('failure banner', function () {
  this.timeout(30_000);
  let browser: Browser;

  before(async () => {
    browser = await chromium.launch({ headless: true });
  });

  after(async () => {
    await browser?.close();
  });

  it('shows the error on the page, replacing an earlier banner', async () => {
    const page = await browser.newPage();
    await page.setContent('<html><body><h1>Account</h1></body></html>');

    await showFailureBanner(page, { title: 'first', detail: 'old', hint: '' });
    await showFailureBanner(page, {
      title: 'Update account site: step 5 failed (browser.click, line 13)',
      detail: 'Could not find a visible button "Edit Account Site" within 30s',
      hint: 'Press Enter in the terminal',
    });

    const alerts = page.getByRole('alert');
    expect(await alerts.count()).to.equal(1);
    const text = await alerts.innerText();
    expect(text).to.contain('step 5 failed');
    expect(text).to.contain('"Edit Account Site"');
    expect(text).to.contain('Press Enter');
    await page.close();
  });
});
