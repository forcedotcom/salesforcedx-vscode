# 68.23.7 - December 30, 2026

## Added

#### salesforcedx-apex

- We added configurable `debugLevel` and `debugCategories` options for anonymous Apex execution, defaulting to `DEBUGONLY` when neither is set. ([PR #8818](https://github.com/forcedotcom/salesforcedx-vscode/pull/8818))

- We added inclusive date-range filtering, local-time `StartTime` formatting, and streamed log bodies to **Apex Log** retrieval via `LogService`. ([PR #8858](https://github.com/forcedotcom/salesforcedx-vscode/pull/8858))

#### salesforcedx-vscode-apex-oas

- We added **OpenAPI Specification** generation support for `AuraEnabled` Apex methods and Apex test and replay-debug CodeLens integration in VS Code. ([PR #8766](https://github.com/forcedotcom/salesforcedx-vscode/pull/8766))

#### salesforcedx-vscode-apex-testing

- We added the **Apex Test Runs** panel in VS Code to review failures, coverage gaps, and runtime for the last 10 runs, sort and filter results, open source at the failing line, and control opening with `openApexTestRuns`. ([PR #8822](https://github.com/forcedotcom/salesforcedx-vscode/pull/8822))

- We added live progress to **Apex Test Runs** in VS Code, with status text, a progress bar, live counts, and **View current run** while a test run is in progress. ([PR #8842](https://github.com/forcedotcom/salesforcedx-vscode/pull/8842))

#### salesforcedx-vscode-soql

- We added a scoped **SOQL Builder** in VS Code that lets you edit nested subqueries, grouped `WHERE` conditions, fields, `FROM`, and `LIMIT` for the part of the query you select. ([PR #8732](https://github.com/forcedotcom/salesforcedx-vscode/pull/8732), [DISCUSSION #6279](https://github.com/forcedotcom/salesforcedx-vscode/discussions/6279))

- We added a structured **SOQL Builder** in VS Code with source-like `SELECT`, `FROM`, `WHERE`, `ORDER BY`, and `LIMIT` editing, recursive subquery controls, and an empty `query.soql` start state. ([PR #8805](https://github.com/forcedotcom/salesforcedx-vscode/pull/8805))

## Fixed

#### salesforcedx-vscode-services

- We fixed a bug where opening a decomposed metadata component in VS Code opened its bundle folder instead of its XML definition. ([PR #8824](https://github.com/forcedotcom/salesforcedx-vscode/pull/8824))

## Under the Hood

- We made some under the hood changes. ([PR #8731](https://github.com/forcedotcom/salesforcedx-vscode/pull/8731))
