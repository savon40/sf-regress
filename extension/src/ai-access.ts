/**
 * Talking to api.anthropic.com is an optional permission: the extension only asks for it when
 * someone first uses the AI (saves a key or starts a conversation), so people who never use the AI
 * never grant it. Chrome only shows the prompt shortly after a click.
 */
const ANTHROPIC: chrome.permissions.Permissions = { origins: ['https://api.anthropic.com/*'] };

/** True once Chrome lets the extension reach Anthropic; asks for it if not. */
export async function allowAi(): Promise<boolean> {
  if (await chrome.permissions.contains(ANTHROPIC)) return true;
  try {
    return await chrome.permissions.request(ANTHROPIC);
  } catch {
    return false; // not right after a click: Chrome refuses to show the prompt
  }
}

export const AI_ACCESS_REFUSED =
  'ForceClaw Steps needs your OK to send requests to Anthropic (api.anthropic.com). Try again and choose Allow when Chrome asks.';
