/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type TSESLint } from '@typescript-eslint/utils';
import { commandMustBeInPackageJson } from './commandMustBeInPackageJson';
import { effectFnCatchMiddlewareLast } from './effectFnCatchMiddlewareLast';
import { inlineSingleUseYieldBinding } from './inlineSingleUseYieldBinding';
import { noDirectServicesImports } from './noDirectServicesImports';
import { noDuplicateErrorMessageConversion } from './noDuplicateErrorMessageConversion';
import { noDuplicateI18nValues } from './noDuplicateI18nValues';
import { noDuplicatePlaywrightLocators } from './noDuplicatePlaywrightLocators';
import { noEffectFnWrapper } from './noEffectFnWrapper';
import { noEffectServiceAccessorCalls } from './noEffectServiceAccessorCalls';
import { noEffectServicePromiseReturn } from './noEffectServicePromiseReturn';
import { noEffectTag } from './noEffectTag';
import { noExplicitEffectReturnType } from './noExplicitEffectReturnType';
import { noExportTaggedErrorInServices } from './noExportTaggedErrorInServices';
import { noInlineEsbuildPlatform } from './noInlineEsbuildPlatform';
import { noJsforceQuery } from './noJsforceQuery';
import { noLegacyTelemetryService } from './noLegacyTelemetryService';
import { noNestedEffectGenCatchTags } from './noNestedEffectGenCatchTags';
import { noNestedEffectTernary } from './noNestedEffectTernary';
import { noPassThroughExports } from './noPassThroughExports';
import { noRawDuration } from './noRawDuration';
import { noRuntimeVscodeImport } from './noRuntimeVscodeImport';
import { noSchemaIsThrowGuard } from './noSchemaIsThrowGuard';
import { noSchemaIsWrapper } from './noSchemaIsWrapper';
import { noSelfBarrelImport } from './noSelfBarrelImport';
import { noSingleUseLocalConst } from './noSingleUseLocalConst';
import { noStandalonePipeableValue } from './noStandalonePipeableValue';
import { noSuccessiveAnnotateCurrentSpan } from './noSuccessiveAnnotateCurrentSpan';
import { notificationSlotMatchesPackageJson } from './notificationSlotMatchesPackageJson';
import { noUnusedI18nMessages } from './noUnusedI18nMessages';
import { noUriFsPath } from './noUriFsPath';
import { noVscodeMessageLiterals } from './noVscodeMessageLiterals';
import { noVscodeProgressTitleLiterals } from './noVscodeProgressTitleLiterals';
import { noVscodeQuickpickDescriptionLiterals } from './noVscodeQuickpickDescriptionLiterals';
import { noVscodeShowTextDocument } from './noVscodeShowTextDocument';
import { noVscodeUri } from './noVscodeUri';
import { noVscodeValidateInputLiterals } from './noVscodeValidateInputLiterals';
import { noVscodeWithProgress } from './noVscodeWithProgress';
import { packageJsonCatalogDeps } from './packageJsonCatalogDeps';
import { packageJsonCommandRefs } from './packageJsonCommandRefs';
import { packageJsonExtensionIcon } from './packageJsonExtensionIcon';
import { packageJsonI18nDescriptions } from './packageJsonI18nDescriptions';
import { packageJsonIconPaths } from './packageJsonIconPaths';
import { packageJsonNoDefaultTrue } from './packageJsonNoDefaultTrue';
import { packageJsonNoServicesDependency } from './packageJsonNoServicesDependency';
import { packageJsonRequireRootInstall } from './packageJsonRequireRootInstall';
import { packageJsonSalesforceDepVersions } from './packageJsonSalesforceDepVersions';
import { packageJsonViewRefs } from './packageJsonViewRefs';
import { packageJsonWireitNoRedundantLockfile } from './packageJsonWireitNoRedundantLockfile';
import { preferEffectArrayEnsure } from './preferEffectArrayEnsure';
import { preferEffectPipeSteps } from './preferEffectPipeSteps';
import { preferEffectStringTrim } from './preferEffectStringTrim';
import { preferEffectUndefinedPredicate } from './preferEffectUndefinedPredicate';
import { queryBuilderHtmlI18nKeys } from './queryBuilderHtmlI18nKeys';
import { requireEffectFnSpanName } from './requireEffectFnSpanName';
import { vscodeignoreContributesConflict } from './vscodeignoreContributesConflict';
import { vscodeignoreRequiredPatterns } from './vscodeignoreRequiredPatterns';
import { vscodeignoreTextProcessor } from './vscodeignoreTextProcessor';

const plugin: TSESLint.FlatConfig.Plugin = {
  processors: {
    vscodeignoreText: vscodeignoreTextProcessor
  },
  rules: {
    'command-must-be-in-package-json': commandMustBeInPackageJson,
    'inline-single-use-yield-binding': inlineSingleUseYieldBinding,
    'no-duplicate-error-message-conversion': noDuplicateErrorMessageConversion,
    'no-duplicate-i18n-values': noDuplicateI18nValues,
    'no-duplicate-playwright-locators': noDuplicatePlaywrightLocators,
    'no-direct-services-imports': noDirectServicesImports,
    'notification-slot-matches-package-json': notificationSlotMatchesPackageJson,
    'no-self-barrel-import': noSelfBarrelImport,
    'no-effect-fn-wrapper': noEffectFnWrapper,
    'no-successive-annotate-current-span': noSuccessiveAnnotateCurrentSpan,
    'no-export-tagged-error-in-services': noExportTaggedErrorInServices,
    'no-runtime-vscode-import': noRuntimeVscodeImport,
    'effect-fn-catch-middleware-last': effectFnCatchMiddlewareLast,
    'require-effect-fn-span-name': requireEffectFnSpanName,
    'no-effect-service-accessor-calls': noEffectServiceAccessorCalls,
    'no-effect-service-promise-return': noEffectServicePromiseReturn,
    'no-jsforce-query': noJsforceQuery,
    'no-explicit-effect-return-type': noExplicitEffectReturnType,
    'no-inline-esbuild-platform': noInlineEsbuildPlatform,
    'no-legacy-telemetry-service': noLegacyTelemetryService,
    'no-nested-effect-gen-catch-tags': noNestedEffectGenCatchTags,
    'no-nested-effect-ternary': noNestedEffectTernary,
    'no-effect-tag': noEffectTag,
    'no-pass-through-exports': noPassThroughExports,
    'no-raw-duration': noRawDuration,
    'no-schema-is-throw-guard': noSchemaIsThrowGuard,
    'no-schema-is-wrapper': noSchemaIsWrapper,
    'no-single-use-local-const': noSingleUseLocalConst,
    'no-standalone-pipeable-value': noStandalonePipeableValue,
    'no-unused-i18n-messages': noUnusedI18nMessages,
    'prefer-effect-array-ensure': preferEffectArrayEnsure,
    'prefer-effect-pipe-steps': preferEffectPipeSteps,
    'prefer-effect-string-trim': preferEffectStringTrim,
    'prefer-effect-undefined-predicate': preferEffectUndefinedPredicate,
    'query-builder-html-i18n-keys': queryBuilderHtmlI18nKeys,
    'no-vscode-message-literals': noVscodeMessageLiterals,
    'no-vscode-progress-title-literals': noVscodeProgressTitleLiterals,
    'no-vscode-quickpick-description-literals': noVscodeQuickpickDescriptionLiterals,
    'no-vscode-show-text-document': noVscodeShowTextDocument,
    'no-vscode-uri': noVscodeUri,
    'no-uri-fs-path': noUriFsPath,
    'no-vscode-validateinput-literals': noVscodeValidateInputLiterals,
    'no-vscode-with-progress': noVscodeWithProgress,
    'package-json-i18n-descriptions': packageJsonI18nDescriptions,
    'package-json-extension-icon': packageJsonExtensionIcon,
    'package-json-icon-paths': packageJsonIconPaths,
    'package-json-catalog-deps': packageJsonCatalogDeps,
    'package-json-command-refs': packageJsonCommandRefs,
    'package-json-no-default-true': packageJsonNoDefaultTrue,
    'package-json-no-services-dependency': packageJsonNoServicesDependency,
    'package-json-require-root-install': packageJsonRequireRootInstall,
    'package-json-salesforce-dep-versions': packageJsonSalesforceDepVersions,
    'package-json-view-refs': packageJsonViewRefs,
    'package-json-wireit-no-redundant-lockfile': packageJsonWireitNoRedundantLockfile,
    'vscodeignore-contributes-conflict': vscodeignoreContributesConflict,
    'vscodeignore-required-patterns': vscodeignoreRequiredPatterns
  }
};
export = plugin;
