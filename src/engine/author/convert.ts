import type { AuthorModel, DraftCase, TokenUsage } from './model.js';
import { SPLIT_PROMPT } from './prompt.js';

/**
 * Draft documents -> separate plain-English test descriptions. Each description then goes
 * through authorTest, like `sf regress create`. Reading draft files is in src/node/drafts.ts.
 */

/** Asks the AI to split a document into separate tests. Blank entries are dropped. */
export async function splitDraft(model: AuthorModel, text: string): Promise<{ tests: DraftCase[]; usage: TokenUsage }> {
  const { tests, usage } = await model.splitDraft(SPLIT_PROMPT, text);
  return {
    tests: tests
      .map((t) => ({ name: t.name.trim(), description: t.description.trim() }))
      .filter((t) => t.name && t.description),
    usage,
  };
}

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  };
}
