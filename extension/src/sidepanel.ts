import { DebuggerDriver } from './cdp.js';
import { ContentDriver } from './content-driver.js';
import type { Driver } from './driver.js';
import { findSession, isProduction, orgInfo, query, rest, type OrgInfo, type OrgSession } from './org.js';

const orgBox = document.getElementById('org') as HTMLDivElement;
const logBox = document.getElementById('log') as HTMLDivElement;
const driverSelect = document.getElementById('driver') as HTMLSelectElement;
const buttons = Array.from(document.querySelectorAll('button'));
const checkButton = document.getElementById('check') as HTMLButtonElement;
const createButton = document.getElementById('create') as HTMLButtonElement;
const setupButton = document.getElementById('setup') as HTMLButtonElement;

function log(message: string, tone: 'ok' | 'err' | '' = ''): void {
  const line = document.createElement('div');
  line.textContent = `${new Date().toLocaleTimeString()}  ${message}`;
  if (tone) line.className = tone;
  logBox.append(line);
}

async function activeTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab.');
  return tab;
}

async function connect(): Promise<{ tab: chrome.tabs.Tab; session: OrgSession; info: OrgInfo }> {
  const tab = await activeTab();
  const session = await findSession(tab.url);
  const info = await orgInfo(session);
  const prod = isProduction(info);
  orgBox.className = prod ? 'prod' : '';
  orgBox.textContent = `${info.name} (${info.id}) - ${
    prod ? 'PRODUCTION' : info.isSandbox ? 'sandbox' : info.organizationType
  }\nAPI: ${session.apiOrigin}`;
  orgBox.style.whiteSpace = 'pre-wrap';
  return { tab, session, info };
}

function makeDriver(tabId: number): Driver {
  return driverSelect.value === 'debugger' ? new DebuggerDriver(tabId) : new ContentDriver(tabId);
}

/** Runs an action with the buttons disabled, logging any error. */
async function guarded(button: HTMLButtonElement, action: () => Promise<void>): Promise<void> {
  for (const b of buttons) b.disabled = true;
  try {
    await action();
  } catch (error) {
    log(error instanceof Error ? error.message : String(error), 'err');
  } finally {
    for (const b of buttons) b.disabled = false;
    button.blur();
  }
}

/** Connects to the org, refuses production, and runs `body` with a started driver. */
async function withDriver(body: (driver: Driver, session: OrgSession) => Promise<void>): Promise<void> {
  const { tab, session, info } = await connect();
  if (isProduction(info)) throw new Error('This spike only runs against sandboxes and Developer Edition orgs.');
  const driver = makeDriver(tab.id!);
  log(`Using the ${driver.label} driver.`);
  await driver.start();
  try {
    await body(driver, session);
  } finally {
    await driver.stop();
  }
}

checkButton.addEventListener('click', () =>
  guarded(checkButton, async () => {
    const { session } = await connect();
    const users = await query<{ Id: string }>(session, 'SELECT Id FROM User WHERE IsActive = true');
    log(`API works with the tab's session: ${users.totalSize} active users.`, 'ok');
  })
);

createButton.addEventListener('click', () =>
  guarded(createButton, () =>
    withDriver(async (driver, session) => {
      const name = `ForceClaw Steps spike ${Date.now()}`;
      let accountId: string | undefined;
      try {
        log('Opening the New Account form...');
        await driver.navigate(`${session.uiOrigin}/lightning/o/Account/new`);
        await driver.fill({ kind: 'field', name: 'Account Name' }, name);
        log(`Filled Account Name: ${name}`);
        await driver.click({ kind: 'button', name: 'Save' });
        log('Clicked Save, waiting for the record page...');
        accountId = await waitForRecordPage(driver);
        log(`Created through the UI: ${accountId}`, 'ok');

        const check = await query<{ Name: string }>(session, `SELECT Name FROM Account WHERE Id = '${accountId}'`);
        if (check.records[0]?.Name !== name) {
          throw new Error(`SOQL check failed: found ${JSON.stringify(check.records)}`);
        }
        log('Verified with SOQL: the name matches.', 'ok');
      } finally {
        if (accountId) {
          await rest(session, 'DELETE', `/sobjects/Account/${accountId}`);
          log(`Deleted ${accountId} through the API.`, 'ok');
        }
      }
      log('Spike passed.', 'ok');
    })
  )
);

setupButton.addEventListener('click', () =>
  guarded(setupButton, () =>
    withDriver(async (driver, session) => {
      log('Opening Setup > Custom Settings...');
      await driver.navigate(`${session.uiOrigin}/lightning/setup/CustomSettings/home`);
      const where = await driver.waitForVisible({ kind: 'button', name: 'New' }, 30_000);
      log(`Found the New button in ${where}.`, 'ok');
    })
  )
);

async function waitForRecordPage(driver: Driver): Promise<string> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const match = /\/lightning\/r\/Account\/(001\w{12,15})\/view/.exec(await driver.currentPath());
    if (match) return match[1];
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Timed out after 20s waiting for the new record page. Did Save show an error on the page?');
}
