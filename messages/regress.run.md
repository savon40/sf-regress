# summary

Run regression tests against an org.

# description

Runs YAML regression tests against the target org. Every record a test creates is deleted when the test finishes, even if it fails. Tests are loaded from the tests directory (default "tests", skipping "tests/drafts") unless you name files with --test.

Refuses to run against a production org unless you pass --allow-production or the test sets "allowProduction: true".

# examples

- Run every test in ./tests against the org with alias "dev":

  <%= config.bin %> <%= command.id %> --target-org dev

- Run only tests tagged "opportunity":

  <%= config.bin %> <%= command.id %> --suite opportunity --target-org dev

- Run one test file and get JSON output for CI:

  <%= config.bin %> <%= command.id %> --test tests/large-opp.yaml --target-org dev --json

- Watch a browser test run slowly, pausing half a second before each action:

  <%= config.bin %> <%= command.id %> --test tests/update-account-site.yaml --target-org dev --slow-mo 500

# flags.test.summary

Test file to run. Repeat the flag to run several.

# flags.suite.summary

Run only tests that have this tag.

# flags.tests-dir.summary

Folder to look for tests in when --test isn't given.

# flags.allow-production.summary

Allow running against a production org.

# flags.headed.summary

Show the browser window while browser steps run.

# flags.slow-mo.summary

Wait this many milliseconds before each browser action so you can follow along (e.g. 500). Opens the browser window, like --headed.

# flags.results-dir.summary

Folder for screenshots of failed steps.

# flags.junit.summary

Write a JUnit XML report to this file, for CI systems.

# error.noTestsDir

Tests folder "%s" doesn't exist. Create it, pass --tests-dir, or name files with --test.

# error.noTests

No tests found%s.

# error.invalidTests

%s test file(s) are invalid; nothing was run.
