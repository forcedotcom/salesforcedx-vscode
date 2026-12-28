## [10.2.0](https://github.com/forcedotcom/salesforcedx-vscode/compare/apex-node-v10.1.0...apex-node-v10.2.0) (2026-12-28)


### Features

* **apex-node:** Colorized human test report - W-23060124 ([#8867](https://github.com/forcedotcom/salesforcedx-vscode/issues/8867)) ([6ce0230](https://github.com/forcedotcom/salesforcedx-vscode/commit/6ce02304d32f121cf84fa979b9185e64726c5a61))

## [10.1.0](https://github.com/forcedotcom/salesforcedx-vscode/compare/apex-node-v10.0.0...apex-node-v10.1.0) (2026-12-22)


### Features

* **apex:** 24 LogService enhancements: date-range, locale START TIME, stream getLogs - W-23060116 ([#8858](https://github.com/forcedotcom/salesforcedx-vscode/issues/8858)) ([84d4a6e](https://github.com/forcedotcom/salesforcedx-vscode/commit/84d4a6e280cdd84cd51b751baf9e8a8fc097a45a))

# 10.0.0 (2026-12-18)

`@salesforce/apex-node` 10.0.0 is the first release from the Salesforce VS Code monorepo. See the [9.x → 10.0.0 migration guide](https://github.com/forcedotcom/salesforcedx-vscode/blob/apex-node-v10.0.0/packages/salesforcedx-apex/docs/migration-guide.md).

### Breaking changes

- Requires Node.js 22.19.0 or later. Align consumers with `@salesforce/core` 9.x; this package depends on `^9.4.1`.
- Import from the package's public entry points rather than `lib/src` or `out/src`. The root retains the Promise-based `ExecuteService`, `TestService`, and `LogService` APIs. Public test enums are now string-union types; use literal values instead of reading enum members at runtime.
- Use `formatHuman`, `formatTap`, and `formatJUnit` instead of reporter classes. Use `TestService.writeResultFiles` instead of the old standalone root file writers. Test-suite lookup and mutation operations are available from `/effect` instead of the removed `TestService` suite methods.
- `ExecuteService.executeAnonymous` takes source text as `apexCode`, not a filename, stdin option, or `Buffer`. Handle optional Tooling API result fields that are no longer filled with defaults.

### Added

- The `/effect` API provides Effect operations for anonymous Apex, tests, coverage, test suites, logs, trace flags, debug levels, report formatting, and result file output. Use `/effect/node` for Node file output or `/effect/testServiceWithFileOutput` for the combined test and file API.
- Anonymous Apex accepts `debugLevel` or `debugCategories`; a nonempty category list takes precedence, and omitting both uses `DEBUGONLY` ([#8818](https://github.com/forcedotcom/salesforcedx-vscode/pull/8818)).

### Fixed

- Preserve the SOAP session-header namespace for anonymous Apex ([#8505](https://github.com/forcedotcom/salesforcedx-vscode/pull/8505)).
- Report Flow test elapsed time; escape JUnit summary properties and include detailed coverage when requested; recognize real line breaks in TAP diagnostics ([#8803](https://github.com/forcedotcom/salesforcedx-vscode/pull/8803), [#8808](https://github.com/forcedotcom/salesforcedx-vscode/pull/8808), [#8811](https://github.com/forcedotcom/salesforcedx-vscode/pull/8811), [#8806](https://github.com/forcedotcom/salesforcedx-vscode/pull/8806)).

## [8.4.30](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.29...8.4.30) (2026-06-21)


### Bug Fixes

* **deps:** bump form-data from 4.0.5 to 4.0.6 ([bf4cced](https://github.com/forcedotcom/salesforcedx-apex/commit/bf4cced92417ebea6203ee953043ee57d63a98c7))



## [8.4.29](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.28...8.4.29) (2026-06-21)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.31.1 to 8.31.2 ([675b31d](https://github.com/forcedotcom/salesforcedx-apex/commit/675b31db8f9fb9feef58a3d09c96c2b7bef0d831))



## [8.4.28](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.27...8.4.28) (2026-06-14)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.31.0 to 8.31.1 ([eae5a87](https://github.com/forcedotcom/salesforcedx-apex/commit/eae5a87c333074a3fa925ac15f3f320cc1efd21d))



## [8.4.27](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.26...8.4.27) (2026-05-31)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.30.3 to 8.31.0 ([05750bf](https://github.com/forcedotcom/salesforcedx-apex/commit/05750bf8933aba88f15308fafb8c30a969d0dbe9))



## [8.4.26](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.25...8.4.26) (2026-05-17)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.29.1 to 8.30.3 ([c6c2ad4](https://github.com/forcedotcom/salesforcedx-apex/commit/c6c2ad4d826807824f30121c4d1671065ab359a9))



## [8.4.25](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.24...8.4.25) (2026-05-10)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.29.0 to 8.29.1 ([c5ce02d](https://github.com/forcedotcom/salesforcedx-apex/commit/c5ce02da0aa429c8230088271ed083277a76137a))



## [8.4.24](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.23...8.4.24) (2026-05-09)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.28.3 to 8.29.0 ([e977baf](https://github.com/forcedotcom/salesforcedx-apex/commit/e977baf9f3c8364bb593fbad6bdc8c1c05050c3d))



## [8.4.23](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.22...8.4.23) (2026-05-09)


### Bug Fixes

* **deps:** bump fast-uri from 3.0.6 to 3.1.2 ([d4f1a34](https://github.com/forcedotcom/salesforcedx-apex/commit/d4f1a34ea3e7ff912d6e34dec4c72b78382ad5df))



## [8.4.22](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.21...8.4.22) (2026-04-19)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.28.1 to 8.28.3 ([dd5aa1a](https://github.com/forcedotcom/salesforcedx-apex/commit/dd5aa1aabb94193dabfa50850530814f3745916d))



## [8.4.21](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.20...8.4.21) (2026-04-08)


### Bug Fixes

* handle missing access to PackageLicense W-21939917 ([#634](https://github.com/forcedotcom/salesforcedx-apex/issues/634)) ([623f975](https://github.com/forcedotcom/salesforcedx-apex/commit/623f975bda0bc2aa61e20abd58cc2512c327addc))



## [8.4.20](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.19...8.4.20) (2026-04-05)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.27.1 to 8.28.1 ([22a499d](https://github.com/forcedotcom/salesforcedx-apex/commit/22a499d429e2d484b40b98139069c5e6459e8c5a))



## [8.4.19](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.18...8.4.19) (2026-04-05)


### Bug Fixes

* **deps:** bump lodash from 4.17.23 to 4.18.1 ([8fbeeff](https://github.com/forcedotcom/salesforcedx-apex/commit/8fbeeff4dea00013242de0d74acea898fe7ca66e))



## [8.4.18](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.17...8.4.18) (2026-03-30)



## [8.4.17](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.16...8.4.17) (2026-03-29)


### Bug Fixes

* **deps:** bump @salesforce/kit from 3.2.4 to 3.2.6 ([f4fe319](https://github.com/forcedotcom/salesforcedx-apex/commit/f4fe319c7aa7ee53cb2ec2b0a0c2ffd2d2cae530))



## [8.4.16](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.15...8.4.16) (2026-03-26)


### Bug Fixes

* **deps:** bump picomatch from 2.3.1 to 2.3.2 ([1dc56d7](https://github.com/forcedotcom/salesforcedx-apex/commit/1dc56d74bc1f4477e6642f5439ff1740204b53a0))



## [8.4.15](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.14...8.4.15) (2026-03-22)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.27.0 to 8.27.1 ([eaa27d7](https://github.com/forcedotcom/salesforcedx-apex/commit/eaa27d7c0e55d3144cbd6e103c14512f55009b21))



## [8.4.14](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.13...8.4.14) (2026-03-21)


### Bug Fixes

* **deps:** bump flatted from 3.3.3 to 3.4.2 ([c1b66da](https://github.com/forcedotcom/salesforcedx-apex/commit/c1b66da9eb342876dfc381bf8c5d0e776f395b1d))



## [8.4.13](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.12...8.4.13) (2026-03-19)


### Bug Fixes

* **tests:** namespace-aware getApexClassIds for buildSuite W-21655085 ([#625](https://github.com/forcedotcom/salesforcedx-apex/issues/625)) ([872cb8d](https://github.com/forcedotcom/salesforcedx-apex/commit/872cb8d03dfe7be5f1e3aee6a78e2c78e4988406))



## [8.4.12](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.11...8.4.12) (2026-03-15)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.26.3 to 8.27.0 ([251919d](https://github.com/forcedotcom/salesforcedx-apex/commit/251919d7372a3ee283e1998565d5799b3b4fde50))



## [8.4.11](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.10...8.4.11) (2026-03-01)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.26.2 to 8.26.3 ([3e3382f](https://github.com/forcedotcom/salesforcedx-apex/commit/3e3382f63cea1600c9fd235ff37f1ac34b5ad0e9))



## [8.4.10](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.9...8.4.10) (2026-02-23)



## [8.4.9](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.8...8.4.9) (2026-02-22)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.26.0 to 8.26.2 ([d5c4b2d](https://github.com/forcedotcom/salesforcedx-apex/commit/d5c4b2d7a5a3c0368caed53d6b3ec417529be333))



## [8.4.8](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.7...8.4.8) (2026-02-15)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.25.1 to 8.26.0 ([3a59626](https://github.com/forcedotcom/salesforcedx-apex/commit/3a59626ae3b6f149280250c11bfda989a1a82935))



## [8.4.7](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.6...8.4.7) (2026-02-10)



## [8.4.6](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.5...8.4.6) (2026-02-08)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.24.3 to 8.25.1 ([616cff1](https://github.com/forcedotcom/salesforcedx-apex/commit/616cff11f8e5bf0dda0788ac4da1c7e5cfec1777))



## [8.4.5](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.4...8.4.5) (2026-01-22)


### Bug Fixes

* **deps:** bump lodash from 4.17.21 to 4.17.23 ([84f0d97](https://github.com/forcedotcom/salesforcedx-apex/commit/84f0d9712163aed8c5be14ec9c0f92299046817e))



## [8.4.4](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.3...8.4.4) (2026-01-18)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.24.0 to 8.24.3 ([c195b46](https://github.com/forcedotcom/salesforcedx-apex/commit/c195b46ac0a1ce5cd5bc3536c9e8ca7f0a099e6e))



## [8.4.3](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.2...8.4.3) (2026-01-07)



## [8.4.2](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.1...8.4.2) (2025-12-07)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.23.4 to 8.24.0 ([52be17a](https://github.com/forcedotcom/salesforcedx-apex/commit/52be17ae8434f743ecc7c6bff0d7c35e601b6150))



## [8.4.1](https://github.com/forcedotcom/salesforcedx-apex/compare/8.4.0...8.4.1) (2025-12-05)


### Bug Fixes

* **deps:** bump jws from 3.2.2 to 3.2.3 ([063faf2](https://github.com/forcedotcom/salesforcedx-apex/commit/063faf2a26255ada318ff4628d9290329ca271e7))



# [8.4.0](https://github.com/forcedotcom/salesforcedx-apex/compare/8.3.8...8.4.0) (2025-12-03)


### Features

* add support for user-specified polling interval @W-20268166@ ([76c21a6](https://github.com/forcedotcom/salesforcedx-apex/commit/76c21a65b5976c2dadf6fcf30664063329167490))



## [8.3.8](https://github.com/forcedotcom/salesforcedx-apex/compare/8.3.7...8.3.8) (2025-11-20)


### Bug Fixes

* test id file now written even if code coverage specified @W-16441400@ ([da08aa4](https://github.com/forcedotcom/salesforcedx-apex/commit/da08aa47cfa4becd2af6d12f1166df56f69e785c))



## [8.3.7](https://github.com/forcedotcom/salesforcedx-apex/compare/8.3.6...8.3.7) (2025-11-13)


### Bug Fixes

* add new optional param ([9fd32d5](https://github.com/forcedotcom/salesforcedx-apex/commit/9fd32d506b844ed9486115af0b6bc69b5518a4c2))
* pr feedback ([7f09bb2](https://github.com/forcedotcom/salesforcedx-apex/commit/7f09bb2fbfd1066166f226a8b80a15f478f4a23e))
* pr suggestions ([6c471e9](https://github.com/forcedotcom/salesforcedx-apex/commit/6c471e91eb39c51bb2b37bdbc5993bff83f11923))
* revert category changes ([181a612](https://github.com/forcedotcom/salesforcedx-apex/commit/181a61225e1389b6b2fb837799a378c9a0f989f9))



## [8.3.6](https://github.com/forcedotcom/salesforcedx-apex/compare/8.3.5...8.3.6) (2025-11-02)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.23.3 to 8.23.4 ([514d7af](https://github.com/forcedotcom/salesforcedx-apex/commit/514d7afa68e7c345ff25123c962e0209842e95a0))



## [8.3.5](https://github.com/forcedotcom/salesforcedx-apex/compare/8.3.4...8.3.5) (2025-10-26)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.23.2 to 8.23.3 ([518e949](https://github.com/forcedotcom/salesforcedx-apex/commit/518e94967d9edb819c6ac7b1d417fd37386c2f51))



## [8.3.4](https://github.com/forcedotcom/salesforcedx-apex/compare/8.3.3...8.3.4) (2025-10-19)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.23.1 to 8.23.2 ([d60b694](https://github.com/forcedotcom/salesforcedx-apex/commit/d60b69434915b849151b8121be3819840f0a35ef))



## [8.3.3](https://github.com/forcedotcom/salesforcedx-apex/compare/8.3.2...8.3.3) (2025-09-14)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.23.0 to 8.23.1 ([5b49e56](https://github.com/forcedotcom/salesforcedx-apex/commit/5b49e564df7a8f7a90f8f36e26a130f5ed6c6cd2))



## [8.3.2](https://github.com/forcedotcom/salesforcedx-apex/compare/8.3.1...8.3.2) (2025-09-10)


### Bug Fixes

* change from 100ms to 1s ([afc5ee6](https://github.com/forcedotcom/salesforcedx-apex/commit/afc5ee66297f39c6fe67c0f7d999c8ee63a42c29))



## [8.3.1](https://github.com/forcedotcom/salesforcedx-apex/compare/8.3.0...8.3.1) (2025-09-10)



# [8.3.0](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.13...8.3.0) (2025-09-09)


### Features

* add support for multiple test categories in a single test run ([#568](https://github.com/forcedotcom/salesforcedx-apex/issues/568)) ([a89b222](https://github.com/forcedotcom/salesforcedx-apex/commit/a89b2224c9da2323390703e918505e266c16440e))



## [8.2.13](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.12...8.2.13) (2025-09-07)


### Bug Fixes

* **deps:** bump @salesforce/kit from 3.2.3 to 3.2.4 ([cfdc643](https://github.com/forcedotcom/salesforcedx-apex/commit/cfdc64300b70db57e1dda4e99dd2b09c82a7662d))



## [8.2.12](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.11...8.2.12) (2025-09-07)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.22.0 to 8.23.0 ([dacd088](https://github.com/forcedotcom/salesforcedx-apex/commit/dacd088d4ad4264766f07b3ceb5ca8a655dd1886))



## [8.2.11](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.10...8.2.11) (2025-08-31)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.21.3 to 8.22.0 ([82ef204](https://github.com/forcedotcom/salesforcedx-apex/commit/82ef204512ba047afaab22344a262e8e11fc88b9))



## [8.2.10](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.9...8.2.10) (2025-08-24)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.19.1 to 8.21.2 ([f593649](https://github.com/forcedotcom/salesforcedx-apex/commit/f593649d04fa37a78b6936825d311e7c5b0c06dd))



## [8.2.9](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.8...8.2.9) (2025-08-24)


### Bug Fixes

* **deps:** bump istanbul-reports from 3.1.7 to 3.2.0 ([b4b9b85](https://github.com/forcedotcom/salesforcedx-apex/commit/b4b9b85d5a15a0e19a725deb94c9e923eb0f1d40))



## [8.2.8](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.7...8.2.8) (2025-08-10)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.18.7 to 8.19.1 ([a5c42b4](https://github.com/forcedotcom/salesforcedx-apex/commit/a5c42b46114e94338b6ec74089589d9ea8a8f63d))



## [8.2.7](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.6...8.2.7) (2025-08-03)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.18.5 to 8.18.7 ([276119d](https://github.com/forcedotcom/salesforcedx-apex/commit/276119d77f23a64794f3b151af2b6bd3ae91c0ce))



## [8.2.6](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.5...8.2.6) (2025-07-27)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.18.1 to 8.18.5 ([c14829a](https://github.com/forcedotcom/salesforcedx-apex/commit/c14829aeecdd68342cd966d829e434ba4d48a9d3))



## [8.2.5](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.4...8.2.5) (2025-07-24)



## [8.2.4](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.3...8.2.4) (2025-07-22)


### Bug Fixes

* **deps:** bump form-data from 4.0.2 to 4.0.4 ([b21c035](https://github.com/forcedotcom/salesforcedx-apex/commit/b21c035a4fa93b3919a305f56d40c9d5a48367d3))



## [8.2.3](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.2...8.2.3) (2025-07-13)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.17.0 to 8.18.1 ([61cad11](https://github.com/forcedotcom/salesforcedx-apex/commit/61cad1122dfa648a6f454ec1f8c17dc318272b29))



## [8.2.2](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.1...8.2.2) (2025-07-06)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.15.0 to 8.17.0 ([37c7380](https://github.com/forcedotcom/salesforcedx-apex/commit/37c73801c81c2e07fba9ef82533521f9354cfeca))



## [8.2.1](https://github.com/forcedotcom/salesforcedx-apex/compare/8.2.0...8.2.1) (2025-06-29)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.14.0 to 8.15.0 ([fd7231e](https://github.com/forcedotcom/salesforcedx-apex/commit/fd7231ea6858090a938ca8182f3bd75e57c4eb17))



# [8.2.0](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.33...8.2.0) (2025-06-26)


### Features

* W-11791190 - ability to retry when connection timeouts are encountered ([#507](https://github.com/forcedotcom/salesforcedx-apex/issues/507)) ([c697c9d](https://github.com/forcedotcom/salesforcedx-apex/commit/c697c9d5f7d5d493a77120ec4408736aaa4877a4))



## [8.1.33](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.32...8.1.33) (2025-06-22)


### Bug Fixes

* **deps:** bump faye from 1.4.0 to 1.4.1 ([0fcccfd](https://github.com/forcedotcom/salesforcedx-apex/commit/0fcccfd0079e458b6bcb991be2341ca246a4ada8))



## [8.1.32](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.31...8.1.32) (2025-06-15)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.12.0 to 8.14.0 ([47e4377](https://github.com/forcedotcom/salesforcedx-apex/commit/47e43776e41a897819d6e62f363d686aecf13f47))



## [8.1.31](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.30...8.1.31) (2025-06-08)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.11.4 to 8.12.0 ([05f8df0](https://github.com/forcedotcom/salesforcedx-apex/commit/05f8df05afb1edb645fed4e1694820734ae88b25))



## [8.1.30](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.29...8.1.30) (2025-06-01)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.11.2 to 8.11.4 ([f3f0c5f](https://github.com/forcedotcom/salesforcedx-apex/commit/f3f0c5fb70ceb80f1c383327cc5c93be9fcd5855))



## [8.1.29](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.28...8.1.29) (2025-05-25)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.11.0 to 8.11.1 ([665492c](https://github.com/forcedotcom/salesforcedx-apex/commit/665492c9405e263d6a4892f47739ef6518f27074))



## [8.1.28](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.27...8.1.28) (2025-05-25)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.8.1 to 3.8.2 ([4d62fb9](https://github.com/forcedotcom/salesforcedx-apex/commit/4d62fb9707277866cc6a75e82c6f5d0d2ae12466))



## [8.1.27](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.26...8.1.27) (2025-05-18)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.10.3 to 8.11.0 ([3479438](https://github.com/forcedotcom/salesforcedx-apex/commit/3479438c32d4f01e05db82e70abce203940d3094))



## [8.1.26](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.25...8.1.26) (2025-05-11)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.10.1 to 8.10.3 ([7a57cec](https://github.com/forcedotcom/salesforcedx-apex/commit/7a57cecdbb80e04e7c507d02eb7ce6ded09b1e60))



## [8.1.25](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.24...8.1.25) (2025-05-04)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.10.0 to 8.10.1 ([9d01281](https://github.com/forcedotcom/salesforcedx-apex/commit/9d01281b48d015e69d6fdd98c7c8259330cbc525))



## [8.1.24](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.23...8.1.24) (2025-04-27)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.7.0 to 3.8.1 ([dfde834](https://github.com/forcedotcom/salesforcedx-apex/commit/dfde8349113cf5a88116667a12b735ca5f417d29))



## [8.1.23](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.22...8.1.23) (2025-04-27)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.9.1 to 8.10.0 ([363e903](https://github.com/forcedotcom/salesforcedx-apex/commit/363e9038afe32611505b8f78b6295750d87d6ade))



## [8.1.22](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.21...8.1.22) (2025-04-20)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.9.0 to 8.9.1 ([caacac1](https://github.com/forcedotcom/salesforcedx-apex/commit/caacac1e5b258e543d44dbb332450f8f2efc8e83))



## [8.1.21](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.20...8.1.21) (2025-04-11)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.8.0 to 8.8.7 ([96dc854](https://github.com/forcedotcom/salesforcedx-apex/commit/96dc854d578846d8d62162eb684d3f0ab8f8f8c8))



## [8.1.20](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.19...8.1.20) (2025-04-10)



## [8.1.19](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.18...8.1.19) (2024-12-01)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.6.2 to 3.6.3 ([1ab75f8](https://github.com/forcedotcom/salesforcedx-apex/commit/1ab75f884439a21317fc317116170ed9dc4eff3b))



## [8.1.18](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.17...8.1.18) (2024-11-17)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.6.4 to 8.8.0 ([a10b8ce](https://github.com/forcedotcom/salesforcedx-apex/commit/a10b8ce7cfacafe4889e5e72bd7c762c90e3ea35))



## [8.1.17](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.16...8.1.17) (2024-11-03)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.6.2 to 8.6.4 ([c9f9b51](https://github.com/forcedotcom/salesforcedx-apex/commit/c9f9b518a84c8b7fd0d7008a5a64232db000b2f5))



## [8.1.16](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.15...8.1.16) (2024-11-03)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.6.1 to 3.6.2 ([dffc415](https://github.com/forcedotcom/salesforcedx-apex/commit/dffc4159931977cbe729af2bd08f8d9719dcf439))



## [8.1.15](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.14...8.1.15) (2024-10-27)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.5.2 to 3.6.1 ([17bcc74](https://github.com/forcedotcom/salesforcedx-apex/commit/17bcc7433e17ce210503931e3e20547ae81121ba))



## [8.1.14](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.13...8.1.14) (2024-10-13)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.5.1 to 3.5.2 ([371ac6c](https://github.com/forcedotcom/salesforcedx-apex/commit/371ac6c07024b937cdde904c0c39b3ccc4d735f8))



## [8.1.13](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.12...8.1.13) (2024-10-13)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.6.1 to 8.6.2 ([399a2cd](https://github.com/forcedotcom/salesforcedx-apex/commit/399a2cd8748ef2e7a1d75e05803a8a9fcd9e42cd))



## [8.1.12](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.11...8.1.12) (2024-10-06)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.4.2 to 3.5.1 ([6653a0b](https://github.com/forcedotcom/salesforcedx-apex/commit/6653a0b58c71942fcbc5188a95b355b01d0f6511))



## [8.1.11](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.10...8.1.11) (2024-09-29)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.4.1 to 3.4.2 ([277e0e7](https://github.com/forcedotcom/salesforcedx-apex/commit/277e0e7329ba273fc5d78647465de29d2e2620bd))



## [8.1.10](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.9...8.1.10) (2024-09-29)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.5.7 to 8.6.1 ([a9242aa](https://github.com/forcedotcom/salesforcedx-apex/commit/a9242aa3c4bae82017c8f22b1274df0d811e0291))



## [8.1.9](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.8...8.1.9) (2024-09-15)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.5.5 to 8.5.7 ([8770159](https://github.com/forcedotcom/salesforcedx-apex/commit/87701591d2b67f6dc5fcfea681f07a9d63a2019a))



## [8.1.8](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.7...8.1.8) (2024-09-15)


### Bug Fixes

* **deps:** bump @salesforce/kit from 3.2.2 to 3.2.3 ([06b593b](https://github.com/forcedotcom/salesforcedx-apex/commit/06b593b161870ae45a28a56692a045a295fdf52e))



## [8.1.7](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.6...8.1.7) (2024-09-08)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.5.3 to 8.5.5 ([e143442](https://github.com/forcedotcom/salesforcedx-apex/commit/e143442b88ff29d85cf601d5270ee0dc5f9d43fd))



## [8.1.6](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.5...8.1.6) (2024-09-01)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.4.0 to 8.5.3 ([8d85dbb](https://github.com/forcedotcom/salesforcedx-apex/commit/8d85dbb05586e0dd1dec7e64d1c3106d89071060))



## [8.1.5](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.4...8.1.5) (2024-09-01)


### Bug Fixes

* **deps:** bump @salesforce/kit from 3.2.1 to 3.2.2 ([cf67988](https://github.com/forcedotcom/salesforcedx-apex/commit/cf679889a658942094f4176fbae075537c4c9ea0))



## [8.1.4](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.3...8.1.4) (2024-08-18)


### Bug Fixes

* **deps:** bump @salesforce/core from 8.2.8 to 8.4.0 ([ddfd375](https://github.com/forcedotcom/salesforcedx-apex/commit/ddfd37557c44d994965840a7e1270010d188545b))



## [8.1.3](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.2...8.1.3) (2024-08-11)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.4.0 to 3.4.1 ([79595f1](https://github.com/forcedotcom/salesforcedx-apex/commit/79595f1049475be1e7b08257931c08056886d1a7))



## [8.1.2](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.1...8.1.2) (2024-08-06)


### Bug Fixes

* **deps:** bump @salesforce/kit from 3.1.6 to 3.2.1 ([c86216a](https://github.com/forcedotcom/salesforcedx-apex/commit/c86216ad62c75334e1b2812b3af9914d9f920191))



## [8.1.1](https://github.com/forcedotcom/salesforcedx-apex/compare/8.1.0...8.1.1) (2024-08-01)


### Bug Fixes

* bump jsforce, add resolution ([#411](https://github.com/forcedotcom/salesforcedx-apex/issues/411)) ([debfc1a](https://github.com/forcedotcom/salesforcedx-apex/commit/debfc1a695c96fd6ea594b99bb9fd2c22920b25d))



# [8.1.0](https://github.com/forcedotcom/salesforcedx-apex/compare/7.0.4...8.1.0) (2024-07-17)


### Features

* consider concise feature for test setup section ([#407](https://github.com/forcedotcom/salesforcedx-apex/issues/407)) ([8d50228](https://github.com/forcedotcom/salesforcedx-apex/commit/8d502286a59a234a7f540cdf73b09531b60f66ad))



## [7.0.4](https://github.com/forcedotcom/salesforcedx-apex/compare/7.0.3...7.0.4) (2024-07-05)



## [7.0.3](https://github.com/forcedotcom/salesforcedx-apex/compare/7.0.2...7.0.3) (2024-07-02)


### Bug Fixes

* switch glob libraries ([#396](https://github.com/forcedotcom/salesforcedx-apex/issues/396)) ([2bb62e4](https://github.com/forcedotcom/salesforcedx-apex/commit/2bb62e418fe8dcd64e3568af137f44166e4627fe))



## [7.0.2](https://github.com/forcedotcom/salesforcedx-apex/compare/7.0.1...7.0.2) (2024-07-01)


### Bug Fixes

* **deps:** bump @jsforce/jsforce-node from 3.2.0 to 3.2.2 ([#395](https://github.com/forcedotcom/salesforcedx-apex/issues/395)) ([507b76a](https://github.com/forcedotcom/salesforcedx-apex/commit/507b76a5a3de29d50f552176bd67bf06c2a4795b))



## [7.0.1](https://github.com/forcedotcom/salesforcedx-apex/compare/6.2.1...7.0.1) (2024-06-26)



## [6.2.1](https://github.com/forcedotcom/salesforcedx-apex/compare/6.2.0...6.2.1) (2024-06-26)



# [6.2.0](https://github.com/forcedotcom/salesforcedx-apex/compare/6.1.3...6.2.0) (2024-06-21)


### Features

* reformat human readable output for test results [#377](https://github.com/forcedotcom/salesforcedx-apex/issues/377) ([#385](https://github.com/forcedotcom/salesforcedx-apex/issues/385)) ([a5fa572](https://github.com/forcedotcom/salesforcedx-apex/commit/a5fa572bd703236f1119d5ef056306476ea30e23))



## [6.1.3](https://github.com/forcedotcom/salesforcedx-apex/compare/6.1.2...6.1.3) (2024-06-19)


### Bug Fixes

* **deps:** bump kit ([#379](https://github.com/forcedotcom/salesforcedx-apex/issues/379)) ([e0c2fe4](https://github.com/forcedotcom/salesforcedx-apex/commit/e0c2fe4dde254b0ab71ad4c1ba192d443fb58c44))



## [6.1.2](https://github.com/forcedotcom/salesforcedx-apex/compare/6.1.1...6.1.2) (2024-06-06)


### Bug Fixes

* revert pinning @salesforce/core and @salesforce/kit ([#375](https://github.com/forcedotcom/salesforcedx-apex/issues/375)) ([5fdc158](https://github.com/forcedotcom/salesforcedx-apex/commit/5fdc158e6f21dd735a21d2cf91ba76a5ee30f022))



## [6.1.1](https://github.com/forcedotcom/salesforcedx-apex/compare/6.1.0...6.1.1) (2024-06-06)


### Bug Fixes

* revert deps core and kit ([#374](https://github.com/forcedotcom/salesforcedx-apex/issues/374)) ([d647363](https://github.com/forcedotcom/salesforcedx-apex/commit/d6473635c8170de8e2f07063c5e767ea4e6c98e8))



# [6.1.0](https://github.com/forcedotcom/salesforcedx-apex/compare/6.0.1...6.1.0) (2024-06-05)


### Features

* add heap monitoring ([#369](https://github.com/forcedotcom/salesforcedx-apex/issues/369)) ([ee6fe4b](https://github.com/forcedotcom/salesforcedx-apex/commit/ee6fe4b936e73c7f4737fbe6015836e771824864))



## [6.0.1](https://github.com/forcedotcom/salesforcedx-apex/compare/6.0.0...6.0.1) (2024-06-05)


### Bug Fixes

* All Apex classes/triggers in the ApexCodeCoverageAggregate table are displayed when the "Show Only Aggregated Code Coverage" setting is checked ([#370](https://github.com/forcedotcom/salesforcedx-apex/issues/370)) ([602ffbd](https://github.com/forcedotcom/salesforcedx-apex/commit/602ffbd7ceb19923c28481b94aef7f947d8735ee))



# [6.0.0](https://github.com/forcedotcom/salesforcedx-apex/compare/4.0.6...6.0.0) (2024-04-23)


* feat!: core7 w/ jsforce-node (#359) ([e52a4c4](https://github.com/forcedotcom/salesforcedx-apex/commit/e52a4c493be85b2c81f17b913db74f09cfde99f6)), closes [#359](https://github.com/forcedotcom/salesforcedx-apex/issues/359) [#364](https://github.com/forcedotcom/salesforcedx-apex/issues/364)


### BREAKING CHANGES

* use new jsforce, core

* test: node16 module imports

* ci: beta release 5.0.0-beta.0



## [4.0.6](https://github.com/forcedotcom/salesforcedx-apex/compare/4.0.5...4.0.6) (2024-04-18)


### Bug Fixes

* no dangling comma is included in result ([#366](https://github.com/forcedotcom/salesforcedx-apex/issues/366)) ([962af40](https://github.com/forcedotcom/salesforcedx-apex/commit/962af402952b03705ff313fe06cc424e6d7d8564))



## [4.0.5](https://github.com/forcedotcom/salesforcedx-apex/compare/4.0.4...4.0.5) (2024-04-12)


### Bug Fixes

* dangling commas in json results ([#361](https://github.com/forcedotcom/salesforcedx-apex/issues/361)) ([d82f867](https://github.com/forcedotcom/salesforcedx-apex/commit/d82f8679acf4bbcff837ed4637f1dfeebd0d9d09))



## [4.0.4](https://github.com/forcedotcom/salesforcedx-apex/compare/4.0.3...4.0.4) (2024-04-10)



## [4.0.3](https://github.com/forcedotcom/salesforcedx-apex/compare/4.0.2...4.0.3) (2024-04-10)


### Bug Fixes

* make async/sync test methods available via testService ([#358](https://github.com/forcedotcom/salesforcedx-apex/issues/358)) ([88ae53c](https://github.com/forcedotcom/salesforcedx-apex/commit/88ae53c34d7423654624e29ccd74cd8c14e344f0))



## [4.0.2](https://github.com/forcedotcom/salesforcedx-apex/compare/4.0.1...4.0.2) (2024-03-28)


### Bug Fixes

* guard against undefined test results ([#354](https://github.com/forcedotcom/salesforcedx-apex/issues/354)) ([a5aef5a](https://github.com/forcedotcom/salesforcedx-apex/commit/a5aef5a423aad09ad9b5bdb8118235bb0ef485d2))



## [4.0.1](https://github.com/forcedotcom/salesforcedx-apex/compare/3.1.0...4.0.1) (2024-03-28)


### Bug Fixes

* bump version ([7f05c79](https://github.com/forcedotcom/salesforcedx-apex/commit/7f05c7993c41a33f306e47afac94c37616cdc606))



# [3.1.0](https://github.com/forcedotcom/salesforcedx-apex/compare/3.0.2...3.1.0) (2024-03-06)


### Features

* add elapsed time decorator to apex node class methods ([#349](https://github.com/forcedotcom/salesforcedx-apex/issues/349)) ([5e9134e](https://github.com/forcedotcom/salesforcedx-apex/commit/5e9134e0c7bc55f7a26830748cfac4608458f227))



## [3.0.2](https://github.com/forcedotcom/salesforcedx-apex/compare/3.0.1...3.0.2) (2024-01-17)


### Bug Fixes

* support when header is not present ([#343](https://github.com/forcedotcom/salesforcedx-apex/issues/343)) ([6854516](https://github.com/forcedotcom/salesforcedx-apex/commit/6854516afc2fe6efc4eb6049730f28808bca72b7))



## [3.0.1](https://github.com/forcedotcom/salesforcedx-apex/compare/2.1.7...3.0.1) (2023-12-12)


### Bug Fixes

* major bump ([#340](https://github.com/forcedotcom/salesforcedx-apex/issues/340)) ([a05cc3a](https://github.com/forcedotcom/salesforcedx-apex/commit/a05cc3a60e90cf1dd8591ea58b91ca149af2f524))



## [2.1.7](https://github.com/forcedotcom/salesforcedx-apex/compare/2.1.6...2.1.7) (2023-12-12)



## [2.1.6](https://github.com/forcedotcom/salesforcedx-apex/compare/2.1.5...2.1.6) (2023-12-08)



## [2.1.5](https://github.com/forcedotcom/salesforcedx-apex/compare/2.1.4...2.1.5) (2023-12-08)


### Bug Fixes

* modify large queries use query more to fetch all needed records ([#338](https://github.com/forcedotcom/salesforcedx-apex/issues/338)) ([77af312](https://github.com/forcedotcom/salesforcedx-apex/commit/77af31294bcb6363f39bd1faac5ccc794c0a9321))



## [2.1.4](https://github.com/forcedotcom/salesforcedx-apex/compare/2.1.3...2.1.4) (2023-12-07)


### Bug Fixes

* upgrade to minimum of node 18 ([#333](https://github.com/forcedotcom/salesforcedx-apex/issues/333)) ([e87eb9e](https://github.com/forcedotcom/salesforcedx-apex/commit/e87eb9e73222ab9ca277e0b8688c809c960fa7a6))



## [2.1.3](https://github.com/forcedotcom/salesforcedx-apex/compare/2.1.2...2.1.3) (2023-12-05)


### Bug Fixes

* Qa/325 ([#339](https://github.com/forcedotcom/salesforcedx-apex/issues/339)) ([1ed0cff](https://github.com/forcedotcom/salesforcedx-apex/commit/1ed0cfff492dd31edb7707072537c07e3b8add0e)), closes [#296](https://github.com/forcedotcom/salesforcedx-apex/issues/296) [#296](https://github.com/forcedotcom/salesforcedx-apex/issues/296)



## [2.1.2](https://github.com/forcedotcom/salesforcedx-apex/compare/2.1.1...2.1.2) (2023-11-10)


### Bug Fixes

* prefer ISO date format ([#334](https://github.com/forcedotcom/salesforcedx-apex/issues/334)) ([f4a5e25](https://github.com/forcedotcom/salesforcedx-apex/commit/f4a5e254612460d79b788d0d962e41afcb559b71))



## [2.1.1](https://github.com/forcedotcom/salesforcedx-apex/compare/2.1.0...2.1.1) (2023-11-07)



# [2.1.0](https://github.com/forcedotcom/salesforcedx-apex/compare/1.6.2...2.1.0) (2023-08-07)


### Features

* bump core to v5 ([#329](https://github.com/forcedotcom/salesforcedx-apex/issues/329)) ([2e099c2](https://github.com/forcedotcom/salesforcedx-apex/commit/2e099c23f795130c0b64cb20c3e3390160b7d021))



## [1.6.2](https://github.com/forcedotcom/salesforcedx-apex/compare/1.6.1...1.6.2) (2023-06-01)



## [1.6.1](https://github.com/forcedotcom/salesforcedx-apex/compare/1.6.0...1.6.1) (2023-04-26)


### Bug Fixes

* fixed error when running more than one test method from a same test class ([#321](https://github.com/forcedotcom/salesforcedx-apex/issues/321)) ([4185599](https://github.com/forcedotcom/salesforcedx-apex/commit/41855998caae1ff8533c9327e9d7aa9e1d4ce6f0))



# [1.6.0](https://github.com/forcedotcom/salesforcedx-apex/compare/1.5.0...1.6.0) (2023-01-12)


### Features

* Bump Core Lib to Align with CLI Plugin and its Dependencies ([#315](https://github.com/forcedotcom/salesforcedx-apex/issues/315)) ([dbbee66](https://github.com/forcedotcom/salesforcedx-apex/commit/dbbee66d48a02f7c3d1ba19fc398d677162f5684))



# [1.5.0](https://github.com/forcedotcom/salesforcedx-apex/compare/1.4.0...1.5.0) (2023-01-12)


### Features

* Bump Core Version to Align with Plugin-Apex ([#314](https://github.com/forcedotcom/salesforcedx-apex/issues/314)) ([2c85b5d](https://github.com/forcedotcom/salesforcedx-apex/commit/2c85b5dc6f29322af0b77164f1e4d65ad71d3504))



# [1.4.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v1.3.0...1.4.0) (2022-11-16)


### Features

* Add Github Workflows for CI Checks and Build ([#307](https://github.com/forcedotcom/salesforcedx-apex/issues/307)) ([455cdb3](https://github.com/forcedotcom/salesforcedx-apex/commit/455cdb37f21597794ef1358781919d0a5aa78cc4))



# [1.3.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v1.2.0...v1.3.0) (2022-10-06)


### Bug Fixes

* junit testresult file generation ([#285](https://github.com/forcedotcom/salesforcedx-apex/issues/285)) ([39afd96](https://github.com/forcedotcom/salesforcedx-apex/commit/39afd96b38102bcd2f354eec28b8ddec4a6bb679))
* remove listing git tags in deploy ([#301](https://github.com/forcedotcom/salesforcedx-apex/issues/301)) ([a902474](https://github.com/forcedotcom/salesforcedx-apex/commit/a902474a7e55b2ddc2cd79e31764bc4b45ac96c8)), closes [#299](https://github.com/forcedotcom/salesforcedx-apex/issues/299)



# [1.2.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v1.1.0...v1.2.0) (2022-08-18)


### Bug Fixes

* exclude 2 report options ([#298](https://github.com/forcedotcom/salesforcedx-apex/issues/298)) ([f12b290](https://github.com/forcedotcom/salesforcedx-apex/commit/f12b29051a6e0d737050b7edeac8db09537d2e5d))



# [1.1.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v1.0.0...v1.1.0) (2022-07-06)


### Bug Fixes

* add caret to command and fix tests ([#292](https://github.com/forcedotcom/salesforcedx-apex/issues/292)) ([38d6723](https://github.com/forcedotcom/salesforcedx-apex/commit/38d67236b3b35c064d1871b9463e9bb4be4ddc3f))



# [1.0.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.13.0...v1.0.0) (2022-06-30)



# [0.13.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.12.0...v0.13.0) (2022-05-23)


### Bug Fixes

* perf issue while mapping coverage to source ([#287](https://github.com/forcedotcom/salesforcedx-apex/issues/287)) ([9e3cd21](https://github.com/forcedotcom/salesforcedx-apex/commit/9e3cd21427e0be6546110da1deb792383f28d9e4))



# [0.12.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.11.0...v0.12.0) (2022-05-18)


### Features

* add apex code coverage reporters ([#284](https://github.com/forcedotcom/salesforcedx-apex/issues/284)) ([64b3704](https://github.com/forcedotcom/salesforcedx-apex/commit/64b3704031b59e49fcb84bdd9d07207901a146c3))



# [0.11.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.10.0...v0.11.0) (2022-03-02)


### Bug Fixes

* synchronous run error ([#277](https://github.com/forcedotcom/salesforcedx-apex/issues/277)) ([30bbae5](https://github.com/forcedotcom/salesforcedx-apex/commit/30bbae536d95f597bea2dc88c7d23417c9786a57))



# [0.10.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.9.0...v0.10.0) (2022-02-28)



# [0.9.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.8.0...v0.9.0) (2022-02-16)



# [0.8.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.7.0...v0.8.0) (2022-01-24)


### Bug Fixes

* added guard against empty coverage ([#272](https://github.com/forcedotcom/salesforcedx-apex/issues/272)) ([174bfab](https://github.com/forcedotcom/salesforcedx-apex/commit/174bfabe72dd2b2f45408fd3bb10ed9b1cd7c118))
* apex code coverage flag ([#268](https://github.com/forcedotcom/salesforcedx-apex/issues/268)) ([22c9014](https://github.com/forcedotcom/salesforcedx-apex/commit/22c9014ab1c6d5af9df385e3221827b72a5bdaa7))



# [0.7.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.6.0...v0.7.0) (2021-12-16)


### Features

* bump version of @salesforce/core ([#267](https://github.com/forcedotcom/salesforcedx-apex/issues/267)) ([1a44061](https://github.com/forcedotcom/salesforcedx-apex/commit/1a440611e5ad4e3017026cc7ba960592446a3e7c))



# [0.6.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.5.0...v0.6.0) (2021-12-13)



# [0.5.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.4.0...v0.5.0) (2021-12-06)



# [0.4.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.3.0...v0.4.0) (2021-12-01)


### Features

* bump version of core and faye ([#261](https://github.com/forcedotcom/salesforcedx-apex/issues/261)) ([a245dfa](https://github.com/forcedotcom/salesforcedx-apex/commit/a245dfa9b6e56399b55366aa0837502a25cd895e))



# [0.3.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.9...v0.3.0) (2021-10-07)



## [0.2.9](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.8...v0.2.9) (2021-09-27)



## [0.2.8](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.7...v0.2.8) (2021-08-26)



## [0.2.7](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.6...v0.2.7) (2021-08-11)



## [0.2.6](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.5...v0.2.6) (2021-08-11)


### Bug Fixes

* check npm registry ([#230](https://github.com/forcedotcom/salesforcedx-apex/issues/230)) ([c8ce808](https://github.com/forcedotcom/salesforcedx-apex/commit/c8ce80815f838284e12a9e8cf5d3e01a0509b7ba))



## [0.2.5](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.4...v0.2.5) (2021-08-11)


### Bug Fixes

* fix dist tags issue ([#227](https://github.com/forcedotcom/salesforcedx-apex/issues/227)) ([#229](https://github.com/forcedotcom/salesforcedx-apex/issues/229)) ([62beb9f](https://github.com/forcedotcom/salesforcedx-apex/commit/62beb9f9e5b28fe8fb5c3528abb4d371d3a1310d))



## [0.2.4](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.3...v0.2.4) (2021-08-06)


### Bug Fixes

* query registry for dist tags ([#219](https://github.com/forcedotcom/salesforcedx-apex/issues/219)) ([7d5b563](https://github.com/forcedotcom/salesforcedx-apex/commit/7d5b5635293186fdc08bcdc2320ff534c9ea88d6))


### Features

* exit Apex test runs early  ([#215](https://github.com/forcedotcom/salesforcedx-apex/issues/215)) ([6f989dc](https://github.com/forcedotcom/salesforcedx-apex/commit/6f989dc3468a3e30222713fc23f917899fb3d378))



## [0.2.3](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.2...v0.2.3) (2021-07-23)



## [0.2.2](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.1...v0.2.2) (2021-06-03)


### Bug Fixes

* **execute-service:** fix huge delay after command execution ([#196](https://github.com/forcedotcom/salesforcedx-apex/issues/196)) ([ea93a20](https://github.com/forcedotcom/salesforcedx-apex/commit/ea93a20a93f3e9741a57b48cfc34a41085ed8465))


### Features

* changes to subscribe to test runs ([#200](https://github.com/forcedotcom/salesforcedx-apex/issues/200)) ([611d77b](https://github.com/forcedotcom/salesforcedx-apex/commit/611d77b88318fdee7b814d0dd1780271763e08c9)), closes [#198](https://github.com/forcedotcom/salesforcedx-apex/issues/198)



## [0.2.1](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.2.0...v0.2.1) (2021-05-24)


### Bug Fixes

* use autoFetchQuery for >2k test result records ([#190](https://github.com/forcedotcom/salesforcedx-apex/issues/190)) ([76037e5](https://github.com/forcedotcom/salesforcedx-apex/commit/76037e539312a72dd1c4cb07fc0f8c9df70d8eed))



# [0.2.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.21...v0.2.0) (2021-05-04)


### Bug Fixes

* revert RunLocalTests sync bug fix ([#182](https://github.com/forcedotcom/salesforcedx-apex/issues/182)) ([902ea7c](https://github.com/forcedotcom/salesforcedx-apex/commit/902ea7cf55b25b801109c6c3de901ae4c0e0060b))
* set correct exit codes on failure ([#185](https://github.com/forcedotcom/salesforcedx-apex/issues/185)) ([51f7f67](https://github.com/forcedotcom/salesforcedx-apex/commit/51f7f67b58faf31186d15a7b6c07d302b392436d)), closes [forcedotcom/salesforcedx-vscode#3163](https://github.com/forcedotcom/salesforcedx-vscode/issues/3163)
* use correct suiteid ([#187](https://github.com/forcedotcom/salesforcedx-apex/issues/187)) ([62eb074](https://github.com/forcedotcom/salesforcedx-apex/commit/62eb07401dfac550ec0a557cef02549f0684496a))


### Features

* add functionality to build and retrieve test suites ([#184](https://github.com/forcedotcom/salesforcedx-apex/issues/184)) ([d983d47](https://github.com/forcedotcom/salesforcedx-apex/commit/d983d474cbf953624efc602607c5ecdb887e7677))



## [0.1.21](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.20...v0.1.21) (2021-04-02)


### Bug Fixes

* `--json` flag should override `-r json` flag in `force:apex:test:run` and `force:apex:test:report` ([#177](https://github.com/forcedotcom/salesforcedx-apex/issues/177)) ([#178](https://github.com/forcedotcom/salesforcedx-apex/issues/178)) ([0b97751](https://github.com/forcedotcom/salesforcedx-apex/commit/0b97751018b230100204e0cecfb742feb2a5b95e))



## [0.1.20](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.19...v0.1.20) (2021-03-30)



## [0.1.19](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.18...v0.1.19) (2021-03-18)


### Bug Fixes

* fix help text issues ([#163](https://github.com/forcedotcom/salesforcedx-apex/issues/163)) ([60532c7](https://github.com/forcedotcom/salesforcedx-apex/commit/60532c7b73d3f39e0ac1a1cb9333c50485416519))
* follow up to support running tests with class id specified ([#165](https://github.com/forcedotcom/salesforcedx-apex/issues/165)) ([9e8a00e](https://github.com/forcedotcom/salesforcedx-apex/commit/9e8a00e3f5c442906d018d7e6d105207b8edfa8a)), closes [#155](https://github.com/forcedotcom/salesforcedx-apex/issues/155)
* handle class id specified for async tests ([#161](https://github.com/forcedotcom/salesforcedx-apex/issues/161)) ([530b66d](https://github.com/forcedotcom/salesforcedx-apex/commit/530b66d9d50014680ae66851ef9fb83597afea47)), closes [#155](https://github.com/forcedotcom/salesforcedx-apex/issues/155)
* handle invalid test run id with force:apex:test:report command ([#162](https://github.com/forcedotcom/salesforcedx-apex/issues/162)) ([d4a9d72](https://github.com/forcedotcom/salesforcedx-apex/commit/d4a9d72751006bcbbc6feaa379b6a33a9e6e5429)), closes [#153](https://github.com/forcedotcom/salesforcedx-apex/issues/153)
* handle running test class with no tests ([#149](https://github.com/forcedotcom/salesforcedx-apex/issues/149)) ([4619908](https://github.com/forcedotcom/salesforcedx-apex/commit/461990892fb6769da9ed3a3672564d1064547e21))
* process test results with missing stack trace ([#150](https://github.com/forcedotcom/salesforcedx-apex/issues/150)) ([4e3e757](https://github.com/forcedotcom/salesforcedx-apex/commit/4e3e757ab58d5d4742b0e455bd7b6fb4da5926b1))
* set the correct summary status when tests are skipped/do not run ([#160](https://github.com/forcedotcom/salesforcedx-apex/issues/160)) ([490b045](https://github.com/forcedotcom/salesforcedx-apex/commit/490b0455c5ef0c5d1ed6a331a727f6c6ca1ccc4c)), closes [#152](https://github.com/forcedotcom/salesforcedx-apex/issues/152)


### Features

* implement progress api ([#159](https://github.com/forcedotcom/salesforcedx-apex/issues/159)) ([b9a5460](https://github.com/forcedotcom/salesforcedx-apex/commit/b9a5460410e5b2932f659028c8de795fa35fcd5d))



## [0.1.18](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.17...v0.1.18) (2021-03-09)


### Bug Fixes

* add complete result info for getLogs ([#146](https://github.com/forcedotcom/salesforcedx-apex/issues/146)) ([c418305](https://github.com/forcedotcom/salesforcedx-apex/commit/c4183057a95468ae0af668564a37dd015bd9814d))
* remove version update ([b69a908](https://github.com/forcedotcom/salesforcedx-apex/commit/b69a908ef1e5a708f63e50eb951055896c435d91))



## [0.1.17](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.16...v0.1.17) (2021-03-03)



## [0.1.16](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.15...v0.1.16) (2021-02-24)


### Bug Fixes

* fix multiline table formatting ([#137](https://github.com/forcedotcom/salesforcedx-apex/issues/137)) ([80e2b5e](https://github.com/forcedotcom/salesforcedx-apex/commit/80e2b5e2a96131bfa48d4c413710d0dc94f364ec))



## [0.1.15](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.14...v0.1.15) (2021-02-10)



## [0.1.14](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.12...v0.1.14) (2021-02-09)


### Features

* handle namespaces when running tests ([#126](https://github.com/forcedotcom/salesforcedx-apex/issues/126)) ([5f32eea](https://github.com/forcedotcom/salesforcedx-apex/commit/5f32eea0de74b4f2f5731270186d0ed7ac147d69))



## [0.1.12](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.11...v0.1.12) (2021-02-03)


### Bug Fixes

* add complete error info to test:run failures ([#125](https://github.com/forcedotcom/salesforcedx-apex/issues/125)) ([a609712](https://github.com/forcedotcom/salesforcedx-apex/commit/a609712d1d5972a0037897319b176311d3d450b2))



## [0.1.11](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.10...v0.1.11) (2021-01-21)


### Bug Fixes

* handle no coverage records ([#121](https://github.com/forcedotcom/salesforcedx-apex/issues/121)) ([f00f66c](https://github.com/forcedotcom/salesforcedx-apex/commit/f00f66cd47ee0211398ffa1c0389531e238368ce))
* handle test method covering multiple classes ([#122](https://github.com/forcedotcom/salesforcedx-apex/issues/122)) ([abe8149](https://github.com/forcedotcom/salesforcedx-apex/commit/abe8149ef8eb34abf7a438052003e285d8c43952))



## [0.1.10](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.9...v0.1.10) (2021-01-05)


### Bug Fixes

* intermittent authentication issue with test:run command ([#116](https://github.com/forcedotcom/salesforcedx-apex/issues/116)) ([c76d692](https://github.com/forcedotcom/salesforcedx-apex/commit/c76d6927213f5114a013187afc2dfdde36cf53db))



## [0.1.9](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.8...v0.1.9) (2020-12-18)


### Bug Fixes

* format for test-result-codecoverage file ([#114](https://github.com/forcedotcom/salesforcedx-apex/issues/114)) ([8763939](https://github.com/forcedotcom/salesforcedx-apex/commit/8763939772dae22d5f3bc94f9fb8d64642b90ebc))
* move human-readable reporter to library ([#113](https://github.com/forcedotcom/salesforcedx-apex/issues/113)) ([f28c249](https://github.com/forcedotcom/salesforcedx-apex/commit/f28c249c98f3f60495e98673ba4ea93c02775784))



## [0.1.8](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.7...v0.1.8) (2020-12-10)


### Features

* add force:apex:test:report command to the plugin ([#108](https://github.com/forcedotcom/salesforcedx-apex/issues/108)) ([453d22b](https://github.com/forcedotcom/salesforcedx-apex/commit/453d22b008caaa950fbb36c830f16efc2551c7ec))
* add output directory functionality to library and plugin ([#106](https://github.com/forcedotcom/salesforcedx-apex/issues/106)) ([9930305](https://github.com/forcedotcom/salesforcedx-apex/commit/9930305f0e96b2054ce7879b281de2c11dfe09bc))



## [0.1.7](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.6...v0.1.7) (2020-12-03)



## [0.1.6](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.5...v0.1.6) (2020-12-02)


### Features

* add JSON result to test:run command ([#101](https://github.com/forcedotcom/salesforcedx-apex/issues/101)) ([c35c36f](https://github.com/forcedotcom/salesforcedx-apex/commit/c35c36faf06183484a2291a5a0d208fba0d737c3))
* add testRunCoverage and small fixes ([#100](https://github.com/forcedotcom/salesforcedx-apex/issues/100)) ([7c77be3](https://github.com/forcedotcom/salesforcedx-apex/commit/7c77be3837cdb5602faf31d74e0d36203e468f59))



## [0.1.5](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.4...v0.1.5) (2020-11-20)


### Bug Fixes

* correct hanging for apex:test:run command ([#95](https://github.com/forcedotcom/salesforcedx-apex/issues/95)) ([09b3b12](https://github.com/forcedotcom/salesforcedx-apex/commit/09b3b12d6ee9eb133a946f195c0056823c7cf0d6))
* missing message to run test report command ([#94](https://github.com/forcedotcom/salesforcedx-apex/issues/94)) ([6362f8a](https://github.com/forcedotcom/salesforcedx-apex/commit/6362f8ac3edf051e5ec2314ef9a64b5a86bd62a8))


### Features

* add junit result format to test:run command ([#96](https://github.com/forcedotcom/salesforcedx-apex/issues/96)) ([d2b645d](https://github.com/forcedotcom/salesforcedx-apex/commit/d2b645dde77d286be71dd0dfc078e8d7d02890ec))
* add TAP reporter for Apex test results ([#91](https://github.com/forcedotcom/salesforcedx-apex/issues/91)) ([f049965](https://github.com/forcedotcom/salesforcedx-apex/commit/f049965b9eed94713e0854bfc343a621f0ed352d))
* Check for query limits before getting apex test results ([#92](https://github.com/forcedotcom/salesforcedx-apex/issues/92)) ([0bf9940](https://github.com/forcedotcom/salesforcedx-apex/commit/0bf9940c96dee32c10bce5570e292bce93ee8749))
* validate all flags and handle errors ([#84](https://github.com/forcedotcom/salesforcedx-apex/issues/84)) ([95dc2fc](https://github.com/forcedotcom/salesforcedx-apex/commit/95dc2fc004ae991de645c992b61915a1d13e0aca))



## [0.1.4](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.3...v0.1.4) (2020-11-05)


### Bug Fixes

* change how oclif manifest gets generated ([#88](https://github.com/forcedotcom/salesforcedx-apex/issues/88)) ([657978f](https://github.com/forcedotcom/salesforcedx-apex/commit/657978fd4736e3226405b9f675b245e127b60947))
* remove tests from being published on apex-node ([#87](https://github.com/forcedotcom/salesforcedx-apex/issues/87)) ([e360ec1](https://github.com/forcedotcom/salesforcedx-apex/commit/e360ec1ab2d944aefd6b077f19cf73c77fe737ed))



## [0.1.3](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.2...v0.1.3) (2020-11-05)


### Bug Fixes

* get log query for specific number of logs and descending order ([#83](https://github.com/forcedotcom/salesforcedx-apex/issues/83)) ([4d963d9](https://github.com/forcedotcom/salesforcedx-apex/commit/4d963d90e4784378940ef1b2a586ebd5856e867b))
* ignore apex:test:run when publishing ([#85](https://github.com/forcedotcom/salesforcedx-apex/issues/85)) ([a3721ab](https://github.com/forcedotcom/salesforcedx-apex/commit/a3721ab6ada9ff814854d406ec2c3fb837ff536a))


### Features

* add force:test:run command (basic functionality) ([#62](https://github.com/forcedotcom/salesforcedx-apex/issues/62)) ([4b21548](https://github.com/forcedotcom/salesforcedx-apex/commit/4b215489901ebea6dd8f87f95c4252e87e13d94c))



## [0.1.2](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.1...v0.1.2) (2020-10-21)



## [0.1.1](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.1.0...v0.1.1) (2020-10-01)



# [0.1.0](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.0.10...v0.1.0) (2020-09-22)


### Bug Fixes

* use SfdxCommand to do org error handling ([#64](https://github.com/forcedotcom/salesforcedx-apex/issues/64)) ([635ca34](https://github.com/forcedotcom/salesforcedx-apex/commit/635ca343457f306741766bf0d50f8dae16bdfa50))



## [0.0.10](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.0.9...v0.0.10) (2020-09-10)



## [0.0.9](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.0.8...v0.0.9) (2020-08-20)



## [0.0.8](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.0.7...v0.0.8) (2020-08-20)



## [0.0.7](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.0.6...v0.0.7) (2020-08-20)



## [0.0.6](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.0.5...v0.0.6) (2020-08-13)



## [0.0.5](https://github.com/forcedotcom/salesforcedx-apex/compare/v0.0.4...v0.0.5) (2020-08-06)



## 0.0.4 (2020-07-27)



