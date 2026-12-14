# 68.19.8 - December 16, 2026

## Added

#### salesforcedx-vscode-apex-log

- We added the **Apex Debug Logs** panel in VS Code, which lists saved and org logs together for filtering and opening without leaving your editor. You can also start or extend tracing for the connected user and change the debug level from the panel. ([PR #8781](https://github.com/forcedotcom/salesforcedx-vscode/pull/8781))

## Changed

#### salesforcedx-vscode-apex-log

- We improved anonymous Apex in VS Code with **SFDX: Open Anonymous Apex Script**, which opens `scripts/apex/anonymous.apex` directly instead of prompting for a name and folder. Reopening the script preserves saved contents and unsaved edits, so you can edit and run the same scratch pad again. ([PR #8712](https://github.com/forcedotcom/salesforcedx-vscode/pull/8712))

#### salesforcedx-vscode-soql

- We improved the SOQL query workflow in VS Code with **SFDX: Open Query in SOQL Builder**, which opens `scripts/soql/query.soql` directly in Builder instead of prompting for a name and folder. Reopening the query preserves saved contents and unsaved edits, so you can run the same workspace query again. ([PR #8719](https://github.com/forcedotcom/salesforcedx-vscode/pull/8719))

## Under the Hood

- We made some under the hood changes. ([PR #8779](https://github.com/forcedotcom/salesforcedx-vscode/pull/8779))
