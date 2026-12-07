## Security

ForceClaw Steps signs in to Salesforce as you and can save to your GitHub repository, so we take security
issues seriously.

**To report a security issue,** email [privacy@forceclaw.ai](mailto:privacy@forceclaw.ai) with "Security" in the
subject. Please include what you found, the steps to reproduce it, and the extension version (shown in
`chrome://extensions`). Don't open a public GitHub issue for a security problem. We'll reply within a few working
days and tell you when it's fixed.

What the extension does with your data is described in the [privacy policy](https://forceclaw.ai/privacy).

### What's in scope

- The ForceClaw Steps Chrome extension and the `sf regress` CLI in this repository.
- Anything that could leak a Salesforce session, GitHub token or Anthropic key, run steps on an org the user didn't
  choose, or get past the production run-only rule.

Issues in Salesforce, GitHub, Anthropic or Chrome themselves should go to those companies.
