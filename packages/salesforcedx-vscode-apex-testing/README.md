# Salesforce Apex Testing Extension

This extension provides Apex test execution and management features for VS Code.

**DO NOT INSTALL THIS EXTENSION DIRECTLY. Install the complete [Salesforce Extension Pack](https://marketplace.visualstudio.com/items?itemName=salesforce.salesforcedx-vscode) instead.**

## Features

- Run Apex tests (all tests, local tests, specific classes, methods, or test suites)
- Test view sidebar for browsing and running tests
- Test result visualization
- Integration with Apex Language Server for test discovery
- Support for Tooling API test discovery

## Commands

- `sf.apex.test.run` - Run Apex Tests
- `sf.apex.test.class.run` - Run Apex Test Class
- `sf.apex.test.method.run` - Run Apex Test Method
- `sf.apex.test.last.class.run` - Re-Run Last Run Apex Test Class
- `sf.apex.test.last.method.run` - Re-Run Last Run Apex Test Method
- `sf.apex.test.suite.run` - Run Apex Test Suite
- `sf.apex.test.suite.create` - Create Apex Test Suite
- `sf.apex.test.suite.edit` - Edit Apex Test Suite (add or remove tests)
- `sf.apex.test.results.clear` - Clear Apex Test Results (removes stored result files)
- `sf.apex.testing.walkthrough.open` - Open Apex Test Explorer Walkthrough (Getting Started)

## Requirements

- This extension requires the `salesforcedx-vscode-services` extension. Install the [Salesforce Extension Pack](https://marketplace.visualstudio.com/items?itemName=salesforce.salesforcedx-vscode) for the full experience.

## Extension Settings

Use `salesforcedx-vscode-apex-testing.openApexTestRuns` to choose when **Apex Test Runs** opens automatically. Web Console defaults to `always`, which opens the panel when a run starts, and keeps the built-in **Test Results** panel closed. Desktop defaults to `default`, which follows `testing.automaticallyOpenTestResults` for opening on start or failure. Choose `onFailure` to open only for failures or `never` to open the panel manually. The panel shows progress and partial results during the run in all four modes.

- `salesforcedx-vscode-apex-testing.test-run-concise`: Display only failed test results
- `salesforcedx-vscode-apex-testing.outputFormat`: Output format (markdown | text)
- `salesforcedx-vscode-apex-testing.testSortOrder`: Sort order (runtime | coverage | severity)
- `salesforcedx-vscode-apex-testing.testPerformanceThresholdMs`: Performance threshold
- `salesforcedx-vscode-apex-testing.testCoverageThresholdPercent`: Coverage threshold
- `salesforcedx-vscode-apex-testing.retrieve-test-code-coverage`: Retrieve code coverage
- `salesforcedx-vscode-apex-testing.disable-warnings-for-missing-coverage`: Disable coverage warnings
- `salesforcedx-vscode-apex-testing.restore-previous-results`: Restore test results from most recent run when test explorer loads (default: true)

## User guide

- **Walkthrough:** Command Palette → **SFDX: Open Apex Test Explorer Walkthrough** (Getting Started when a Salesforce project is open)
- [Apex Test Explorer walkthrough (markdown)](docs/ApexTestExplorerWalkthrough.md) — same topics as the in-product walkthrough
