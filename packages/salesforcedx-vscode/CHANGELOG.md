# 68.21.7 - December 23, 2026

## Added

#### salesforcedx-vscode-lightning

- We added TypeScript-powered assistance for **Aura** JavaScript and markup in **VS Code**, including completion, hover, and go-to-definition on desktop and in the browser. ([PR #8702](https://github.com/forcedotcom/salesforcedx-vscode/pull/8702))

## Fixed

#### salesforcedx-apex

- We fixed a bug where **Flow** test elapsed times were not reported correctly for numeric or ISO timestamps. ([PR #8803](https://github.com/forcedotcom/salesforcedx-vscode/pull/8803))

- We fixed a bug where **Apex** test failure messages with embedded line breaks were shown as a single diagnostic instead of separate lines. ([PR #8806](https://github.com/forcedotcom/salesforcedx-vscode/pull/8806))

- We fixed a bug where **Apex** **JUnit** reports with special characters in summary properties were unparseable. ([PR #8808](https://github.com/forcedotcom/salesforcedx-vscode/pull/8808))

#### salesforcedx-vscode-apex-log

- We fixed a bug where **Apex Log** tooltips could turn org-controlled names into clickable links or run untrusted commands. ([PR #8799](https://github.com/forcedotcom/salesforcedx-vscode/pull/8799))

#### salesforcedx-vscode-services

- We fixed a bug where retrieving decomposed **Metadata** could fail during catalog staging because a parent directory was copied alongside its files. ([PR #8812](https://github.com/forcedotcom/salesforcedx-vscode/pull/8812))
