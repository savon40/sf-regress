import { TabDriver } from './cdp.js';
import { findSession, isProduction, orgInfo, query, rest, type OrgInfo, type OrgSession } from './org.js';

const orgBox = document.getElementById('org') as HTMLDivElement;
const logBox = document.getElementById('log') as HTMLDivElement;
const checkButton = document.getElementById('check') as HTMLButtonElement;
const createButton = document.getElementById('create') as HTMLButtonElement;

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

async function guarded(button: HTMLButtonElement, action: () => Promise<void>): Promise<void> {
  checkButton.disabled = true;
  createButton.disabled = true;
  try {
    await action();
  } catch (error) {
    log(error instanceof Error ? error.message : String(error), 'err');
  } finally {
    checkButton.disabled = false;
    createButton.disabled = false;
    button.blur();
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
  guarded(createButton, async () => {
    const { tab, session, info } = await connect();
    if (isProduction(info)) throw new Error('This spike only runs against sandboxes and Developer Edition orgs.');

    const name = `ForceClaw Steps spike ${Date.now()}`;
    const driver = new TabDriver(tab.id!);
    let accountId: string | undefined;
    await driver.attach();
    try {
      log('Opening the New Account form...');
      await driver.navigate(`${session.uiOrigin}/lightning/o/Account/new`);
      await driver.fill({ kind: 'field', name: 'Account Name' }, name);
      log(`Filled Account Name: ${name}`);
      await driver.click({ kind: 'button', name: 'Save' });
      log('Clicked Save, waiting for the record page...');
      accountId = await driver.waitFor('the new record page', async () => {
        const match = /\/lightning\/r\/Account\/(001\w{12,15})\/view/.exec(await driver.currentPath());
        return match?.[1];
      });
      log(`Created through the UI: ${accountId}`, 'ok');

      const check = await query<{ Name: string }>(session, `SELECT Name FROM Account WHERE Id = '${accountId}'`);
      if (check.records[0]?.Name !== name) throw new Error(`SOQL check failed: found ${JSON.stringify(check.records)}`);
      log('Verified with SOQL: the name matches.', 'ok');
    } finally {
      await driver.detach();
      if (accountId) {
        await rest(session, 'DELETE', `/sobjects/Account/${accountId}`);
        log(`Deleted ${accountId} through the API.`, 'ok');
      }
    }
    log('Spike passed.', 'ok');
  })
);
