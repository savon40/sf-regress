/**
 * Shared types for the regression engine.
 * The engine talks to Salesforce only through OrgClient, so it can be driven by
 * the sf CLI, by ForceClaw, or by a mock in unit tests.
 */

import type { Target } from './steps/target.js';

export type SfRecord = Record<string, unknown> & {
  attributes?: { type: string; url?: string };
};

export type QueryResult = {
  totalSize: number;
  done: boolean;
  records: SfRecord[];
};

export type OrgInfo = {
  orgId: string;
  name: string;
  organizationType: string;
  isSandbox: boolean;
  trialExpirationDate: string | null;
  username?: string;
  /** Id of the running user; used to tell which records a test created. */
  userId?: string;
  instanceUrl?: string;
};

/**
 * A logged-in browser for browser.* steps. How the session logs in (frontdoor, the user's own
 * tab, ...) and how pages are driven (Playwright, in-page script) is up to the caller.
 */
export type BrowserSession = {
  /** Origin that relative paths like /lightning/o/Account/home resolve against. */
  baseUrl: string;
  newPage(): Promise<BrowserPage>;
  close(): Promise<void>;
};

/**
 * One browser page, as browser steps see it. Implemented with Playwright for the CLI
 * (src/browser/playwright-page.ts) and with in-page code for the Chrome extension
 * (page-script/script-page.ts). Targets resolve to *visible* elements only.
 * Methods that act on a target throw if it can't be used; the step has already waited for it.
 */
export type BrowserPage = {
  /** Full page load of an absolute URL. */
  goto(url: string): Promise<void>;
  url(): Promise<string>;
  /** Waits up to `timeout` ms for a visible match. Resolves false instead of throwing when there is none. */
  waitVisible(target: Target, timeout: number): Promise<boolean>;
  /** Number of visible matches right now (fields count editable inputs only). */
  countVisible(target: Target): Promise<number>;
  click(target: Target, timeout: number): Promise<void>;
  /** Replaces a field's value. */
  fill(target: Target, value: string, timeout: number): Promise<void>;
  /** Picks an option in a native select, Lightning picklist, or lookup (types, then picks the match). */
  select(target: Target, option: string, timeout: number): Promise<void>;
  /** Presses a key in the focused element, e.g. Enter. */
  press(key: string): Promise<void>;
  /**
   * The value shown for a target, as text lines: an input's value, a picklist's selection, a
   * record page field's displayed value (without its label), or an element's text.
   * null when nothing visible matches yet.
   */
  readValue(target: Target): Promise<string[] | null>;
  /** Inner texts of visible, unselected tabs - for "is it on another tab?" hints. */
  unselectedTabTexts(): Promise<string[]>;
  /** Saves a screenshot to a file path, when the driver can. */
  screenshot?(path: string): Promise<void>;
  close(): Promise<void>;
};

export type OrgClient = {
  /** Create a record and return its Id. */
  create(sobject: string, fields: Record<string, unknown>): Promise<string>;
  update(sobject: string, id: string, fields: Record<string, unknown>): Promise<void>;
  delete(sobject: string, id: string): Promise<void>;
  query(soql: string): Promise<QueryResult>;
  getOrgInfo(): Promise<OrgInfo>;
  /** Object API names and labels (optional; used when post-processing recordings). */
  describeObjects?(): Promise<Array<{ name: string; label: string }>>;
  /**
   * An object's fields (optional; used by assert.record to accept field labels and catch
   * misspelled names). Without it, field names are used as written.
   */
  describeFields?(sobject: string): Promise<FieldInfo[]>;
};

export type FieldInfo = {
  name: string;
  label: string;
  type: string;
  /** For lookups: the name used in parent paths, e.g. "Account" in "Account.Name". */
  relationshipName?: string | null;
};

/**
 * A script after YAML parsing and validation, before any variables are resolved.
 * `test`: checks the org and deletes the records it created. `task`: changes the org on purpose
 * (deployment / sandbox refresh steps) and keeps its changes.
 */
export type TestDefinition = {
  kind: 'test' | 'task';
  name: string;
  description?: string;
  tags: string[];
  allowProduction: boolean;
  params: Record<string, unknown>;
  steps: StepDefinition[];
  /** Path of the YAML file the test came from, if any. */
  file?: string;
};

export type StepDefinition = {
  /** Step type, e.g. "api.create". */
  type: string;
  /** Raw, unresolved arguments (still contains $variables). */
  args: Record<string, unknown>;
  /** Optional human-readable name for the step. */
  name?: string;
  /** Line number in the YAML file, when known. */
  line?: number;
};

export type StepStatus = 'passed' | 'failed' | 'skipped';

export type StepResult = {
  index: number;
  type: string;
  name?: string;
  line?: number;
  status: StepStatus;
  durationMs: number;
  /** Short summary of what the step did, e.g. "Account 001xx... -> $acme". */
  detail?: string;
  error?: string;
  /** Screenshot saved when the step failed with a browser open. */
  screenshot?: string;
};

export type CleanupResult = {
  deleted: Array<{ sobject: string; id: string }>;
  errors: Array<{ sobject: string; id: string; error: string }>;
};

export type TestStatus = 'passed' | 'failed';

export type TestResult = {
  name: string;
  file?: string;
  status: TestStatus;
  durationMs: number;
  steps: StepResult[];
  cleanup: CleanupResult;
  /** Set when the test failed before or outside a step (e.g. blocked on production). */
  error?: string;
};

export type RunSummary = {
  org: OrgInfo;
  runId: string;
  passed: number;
  failed: number;
  durationMs: number;
  tests: TestResult[];
};
