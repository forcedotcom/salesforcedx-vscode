# 10.0.0 (2026-12-18)


### Bug Fixes

* **apex-testing:** show failure notification for failing Apex test runs and debugs + handle race condition when debugging multiple Apex classes at a time - W-24417592 ([#8397](https://github.com/forcedotcom/salesforcedx-vscode/issues/8397)) ([0a25d7d](https://github.com/forcedotcom/salesforcedx-vscode/commit/0a25d7da9164261e259d61c39ff450c6b8d74205)), closes [#8464](https://github.com/forcedotcom/salesforcedx-vscode/issues/8464)
* **apex:** detect real line breaks in TAP diagnostics - W-23059770 ([#8806](https://github.com/forcedotcom/salesforcedx-vscode/issues/8806)) ([6ff049c](https://github.com/forcedotcom/salesforcedx-vscode/commit/6ff049c49d061f3083c15fccf4e6c2978abec1fc))
* **apex:** escape JUnit summary properties - W-23060117 ([#8808](https://github.com/forcedotcom/salesforcedx-vscode/issues/8808)) ([00177ef](https://github.com/forcedotcom/salesforcedx-vscode/commit/00177ef0ce3fe799aa25715cea0da3b06de1feff))
* **apex:** preserve SOAP session header namespace for WebConsole - W-24642753 ([#8505](https://github.com/forcedotcom/salesforcedx-vscode/issues/8505)) ([9d262ec](https://github.com/forcedotcom/salesforcedx-vscode/commit/9d262ec805f9fe4010bd26a50455cc3004dd3b46))
* **apex:** report Flow test elapsed time - W-23059769 ([#8803](https://github.com/forcedotcom/salesforcedx-vscode/issues/8803)) ([8af9dd6](https://github.com/forcedotcom/salesforcedx-vscode/commit/8af9dd6cb2a876ba5b0c04338ba72158e61e5156))
* correct handling of log levels to be able to debug Anonymous Apex - W-23339705 ([#7683](https://github.com/forcedotcom/salesforcedx-vscode/issues/7683)) ([8c0fc4c](https://github.com/forcedotcom/salesforcedx-vscode/commit/8c0fc4c43435f9c64165d488ff96e5df7ba02ee5))
* **services:** redact arbitrary sf command arguments in telemetry - W-24017196 ([#8078](https://github.com/forcedotcom/salesforcedx-vscode/issues/8078)) ([a57ae53](https://github.com/forcedotcom/salesforcedx-vscode/commit/a57ae53ce715435e59682e7576dbd013d151ea28))


* feat(apex)!: define next-major public API - W-24062631 (#8085) ([dc95b5b](https://github.com/forcedotcom/salesforcedx-vscode/commit/dc95b5b161e03583f00edfd10823179e5bf62399)), closes [#8085](https://github.com/forcedotcom/salesforcedx-vscode/issues/8085)


### Features

* **apex-log:** add a unified debug logs panel - W-24936027 ([#8781](https://github.com/forcedotcom/salesforcedx-vscode/issues/8781)) ([070daec](https://github.com/forcedotcom/salesforcedx-vscode/commit/070daec14425767300fea26af447954fcea22bdc))
* **apex-testing:** add interactive Apex test results - W-25260491 ([#8822](https://github.com/forcedotcom/salesforcedx-vscode/issues/8822)) ([4dd868c](https://github.com/forcedotcom/salesforcedx-vscode/commit/4dd868ceec92be85c058d21bd3197cc80eee2154)), closes [#8829](https://github.com/forcedotcom/salesforcedx-vscode/issues/8829)
* **apex-testing:** new command SFDX: Edit Apex Test Suite that includes add and remove functionality - W-23257457 ([#7672](https://github.com/forcedotcom/salesforcedx-vscode/issues/7672)) ([59963b3](https://github.com/forcedotcom/salesforcedx-vscode/commit/59963b36ce1e049f3c29752cbdb05e04685c3b40))
* **apex:** add Effect foundation - W-23839365 ([#8139](https://github.com/forcedotcom/salesforcedx-vscode/issues/8139)) ([b68aff2](https://github.com/forcedotcom/salesforcedx-vscode/commit/b68aff269f476a0ff2951f9c3353e55472faa65b))
* **apex:** support configurable debug log levels for anonymous Apex - W-24126996 ([#8818](https://github.com/forcedotcom/salesforcedx-vscode/issues/8818)) ([5b04303](https://github.com/forcedotcom/salesforcedx-vscode/commit/5b043031ddbbe555380ef2f99eb956c44e3ce3d9))
* **codebuilder-e2e:** container spec parity across packages + coverage ledger - W-23898526 ([#8102](https://github.com/forcedotcom/salesforcedx-vscode/issues/8102)) ([01c3d52](https://github.com/forcedotcom/salesforcedx-vscode/commit/01c3d52c8d66d521bf0e7609144c040842a872b6)), closes [#8165](https://github.com/forcedotcom/salesforcedx-vscode/issues/8165)


### BREAKING CHANGES

* The next major exposes only the reviewed @salesforce/apex-node root contract.

* feat(apex)!: replace public enums with string unions - W-24062631
* Public enum-style runtime values are now type-only string unions.

* chore(apex): replace api extractor with effect schema - W-24062631

* ci: skip plugin-apex NUTs for PR 8085

* ci: skip consumer NUTs for PR 8085



