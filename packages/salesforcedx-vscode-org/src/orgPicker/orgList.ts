/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService, getExtensionScope } from '@salesforce/effect-ext-utils';
import { ICONS, type DefaultOrgInfoSchema, type OrgAuthorizationSummary } from '@salesforce/vscode-services/v2';
import * as Arr from 'effect/Array';
import * as Clock from 'effect/Clock';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as Option from 'effect/Option';
import * as Order from 'effect/Order';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { ORG_OPEN_COMMAND } from '../constants';
import { nls } from '../messages';
import {
  determineOrgMarkers,
  getAuthFieldsFor,
  type getDefaultOrgConfiguration,
  getFreshAuthorizations
} from '../util/orgUtil';

type OrgType = 'DevHub' | 'Sandbox' | 'Scratch' | 'Org';

/** Org type derived from authorization (no async calls) */
const getOrgTypeFromAuth = (orgAuth: OrgAuthorizationSummary): OrgType => {
  if (orgAuth.isDevHub) {
    return 'DevHub';
  }
  if (orgAuth.isSandbox) {
    return 'Sandbox';
  }
  if (orgAuth.isScratchOrg) {
    return 'Scratch';
  }
  return 'Org';
};

const orgTypeToLabel = (type: OrgType): string => {
  switch (type) {
    case 'Scratch':
      return 'Scratch Orgs';
    case 'DevHub':
      return 'Dev Hubs';
    case 'Sandbox':
      return 'Sandboxes';
    default:
      return 'Other Orgs';
  }
};

/** Codicon name for org type */
const getIconForOrgType = (type: OrgType): string => {
  switch (type) {
    case 'DevHub':
      return ICONS.ORG_TYPE_DEVHUB;
    case 'Sandbox':
      return ICONS.ORG_TYPE_SANDBOX;
    case 'Scratch':
      return ICONS.ORG_TYPE_SCRATCH;
    default:
      return ICONS.ORG_TYPE_ORG;
  }
};
/** QuickPickItem for org selection with metadata for handling */
interface OrgQuickPickItem extends vscode.QuickPickItem {
  orgUsername?: string;
  orgAlias?: string;
  commandId?: string;
  orgType?: OrgType;
}

type DefaultOrgConfig = Awaited<ReturnType<typeof getDefaultOrgConfiguration>>;

const byTypeAndMarkers = (): Order.Order<OrgAuthorizationSummary> =>
  Order.mapInput(Order.Number, (o: OrgAuthorizationSummary) => {
    if (o.isScratchOrg) return 0;
    if (o.isSandbox) return 1;
    if (o.isDevHub) return 3;
    return 2;
  });

const byAliasFirst: Order.Order<OrgAuthorizationSummary> = Order.mapInput(
  Order.flip(Order.Boolean),
  (o: OrgAuthorizationSummary) =>
    pipe(
      Arr.head(o.aliases ?? []),
      Option.map(Boolean),
      Option.getOrElse(() => false)
    )
);

const byAliasOrUsername: Order.Order<OrgAuthorizationSummary> = Order.mapInput(
  Order.String,
  (o: OrgAuthorizationSummary) => Option.getOrElse(Arr.head(o.aliases ?? []), () => o.username ?? '').toLowerCase()
);

/** Sort: Scratch, Sandbox, Other, DevHub, Defaults; within each, aliases first then alphabetical. Exported for test. */
const orgOrder = (): Order.Order<OrgAuthorizationSummary> =>
  Order.combineAll([byTypeAndMarkers(), byAliasFirst, byAliasOrUsername]);

/** Build QuickPick items from orgs: icons + (alias(s) | username when alias present) */
const orgAuthToQuickPickItem =
  (defaultConfig: Awaited<ReturnType<typeof getDefaultOrgConfiguration>>) =>
  (orgAuth: OrgAuthorizationSummary): OrgQuickPickItem => {
    const defaultMarkers = determineOrgMarkers(orgAuth, defaultConfig);
    const orgType = getOrgTypeFromAuth(orgAuth);
    const typeIcon = getIconForOrgType(orgType);
    const aliasDisplay = orgAuth.aliases?.length ? orgAuth.aliases.join(', ') : undefined;
    const label = aliasDisplay ? `${typeIcon} ${aliasDisplay}` : `${typeIcon} ${orgAuth.username}`;
    const defaultSuffix =
      defaultMarkers === `${ICONS.SF_DEFAULT_HUB} ${ICONS.SF_DEFAULT_ORG}`
        ? `Default Org ${ICONS.SF_DEFAULT_ORG} · Default Dev Hub ${ICONS.SF_DEFAULT_HUB}`
        : defaultMarkers === ICONS.SF_DEFAULT_ORG
          ? `Default Org ${ICONS.SF_DEFAULT_ORG}`
          : defaultMarkers === ICONS.SF_DEFAULT_HUB
            ? `Default Dev Hub ${ICONS.SF_DEFAULT_HUB}`
            : undefined;
    const descriptionParts = [aliasDisplay ? orgAuth.username : undefined, defaultSuffix].filter(Boolean);
    return {
      label,
      description: descriptionParts.length > 0 ? descriptionParts.join(' — ') : undefined,
      orgUsername: orgAuth.username,
      orgAlias: Option.getOrElse(Arr.head(orgAuth.aliases ?? []), () => undefined),
      orgType
    };
  };

/** Action items for SFDX commands */
const ACTION_ITEMS: OrgQuickPickItem[] = [
  {
    label: `${ICONS.ADD} ${nls.localize('org_login_web_authorize_org_text')}`,
    commandId: 'sf.org.login.web'
  },
  {
    label: `${ICONS.ADD} ${nls.localize('org_login_web_authorize_dev_hub_text')}`,
    commandId: 'sf.org.login.web.dev.hub'
  },
  {
    label: `${ICONS.ADD} ${nls.localize('org_create_default_scratch_org_text')}`,
    commandId: 'sf.org.create'
  },
  {
    label: `${ICONS.ADD} ${nls.localize('org_login_access_token_text')}`,
    commandId: 'sf.org.login.access.token'
  },
  {
    label: `${ICONS.ADD} ${nls.localize('org_list_clean_text')}`,
    commandId: 'sf.org.list.clean'
  }
];

// exported for test
export const isOrgExpired = Effect.fn('OrgList.isOrgExpired')(function* (targetOrgOrAlias: string) {
  const authFields = yield* getAuthFieldsFor(targetOrgOrAlias);
  return authFields.expirationDate ? Date.parse(authFields.expirationDate) < (yield* Clock.currentTimeMillis) : false;
});

export const authorizationsToQuickPickItems = (
  authorizations: OrgAuthorizationSummary[],
  defaultConfig: DefaultOrgConfig
): OrgQuickPickItem[] =>
  authorizations
    .filter(o => o.isExpired !== true)
    .toSorted(orgOrder())
    .map(orgAuthToQuickPickItem(defaultConfig));

/** Type guard: true when a QuickPickItem has an orgUsername property (i.e. is an OrgQuickPickItem). */
export const isOrgItem = (item: vscode.QuickPickItem): item is OrgQuickPickItem => 'orgUsername' in item;

/** Build grouped QuickPick items with type separators, with optional org-type filter. */
export const buildOrgQuickPickItems = (
  authorizations: OrgAuthorizationSummary[],
  defaultConfig: DefaultOrgConfig,
  filter?: (org: OrgAuthorizationSummary) => boolean
): vscode.QuickPickItem[] => {
  const filtered = filter ? authorizations.filter(filter) : authorizations;
  return authorizationsToQuickPickItems(filtered, defaultConfig).flatMap((item, index, array) => {
    if (item.orgType && (index === 0 || item.orgType !== array[index - 1].orgType)) {
      const separator: vscode.QuickPickItem = {
        kind: vscode.QuickPickItemKind.Separator,
        label: orgTypeToLabel(item.orgType)
      };
      return [separator, item];
    }
    return [item];
  });
};

export const setDefaultOrg = Effect.fn('OrgList.setDefaultOrg')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const promptService = yield* api.v2.services.PromptService;
  const { defaultConfig, freshAuthorizations } = yield* getFreshAuthorizations();

  const quickPickList = [...ACTION_ITEMS, ...buildOrgQuickPickItems(freshAuthorizations, defaultConfig)];

  const selection: OrgQuickPickItem = yield* Effect.promise(() =>
    vscode.window.showQuickPick(quickPickList, {
      placeHolder: nls.localize('org_select_text'),
      matchOnDescription: true,
      matchOnDetail: true
    })
  ).pipe(Effect.flatMap(promptService.considerUndefinedAsCancellation));

  if (selection.commandId) {
    vscode.commands.executeCommand(selection.commandId);
    return;
  }

  const usernameOrAlias = selection.orgAlias ?? selection.orgUsername ?? '';
  // picker excludes expired orgs, so no Org.create existence/expiry guard needed
  yield* api.v2.services.ConfigService.use(service => service.setTargetOrg(usernameOrAlias));
  // refresh defaultOrgRef (status bar) via getConnection's forked ref-set
  yield* api.v2.services.ConnectionService.use(service => service.invalidateCachedConnections());
  // tolerate any post-write connection failure
  yield* api.v2.services.ConnectionService.use(service => service.getConnection()).pipe(
    Effect.catch(e => Effect.logWarning('setDefaultOrg: connection refresh failed', e))
  );
});

/** Create and initialize OrgList with Effect-based TargetOrgRef watching */
export const createOrgPicker = Effect.fn('OrgPicker.createOrgPicker')(function* () {
  const api = yield* (yield* ExtensionProviderService).getServicesApi;
  const orgPickerStatuBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 47);
  const orgOpenStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 48);

  yield* Effect.addFinalizer(() => Effect.sync(() => orgPickerStatuBarItem.dispose()));
  yield* Effect.addFinalizer(() => Effect.sync(() => orgOpenStatusBarItem.dispose()));

  orgPickerStatuBarItem.command = 'sf.set.default.org';

  // these don't change, we just show/hide based on there being an org
  orgOpenStatusBarItem.tooltip = nls.localize('status_bar_open_org_tooltip');
  orgOpenStatusBarItem.command = ORG_OPEN_COMMAND;
  orgOpenStatusBarItem.text = ICONS.BROWSER;

  // we always show this one, even if there is no org
  orgPickerStatuBarItem.show();

  // watch for org changes
  const targetOrgRef = yield* api.v2.services.TargetOrgRef;
  const extensionScope = yield* getExtensionScope();

  yield* pipe(
    targetOrgRef,
    SubscriptionRef.changes,
    Stream.tap(orgInfo => Effect.log('Org Extension:orgChange', orgInfo)),
    Stream.tap(orgInfo =>
      Effect.sync(() => (orgInfo.username ? orgOpenStatusBarItem.show() : orgOpenStatusBarItem.hide()))
    ),
    Stream.mapEffect(orgInfo => getStatusBarContent(orgInfo)),
    Stream.runForEach(({ text, tooltip }) =>
      Effect.sync(() => {
        orgPickerStatuBarItem.text = text;
        orgPickerStatuBarItem.tooltip = tooltip;
      })
    ),
    Effect.forkIn(extensionScope)
  );

  // These statusBarItems stay on the page until the extension is deactivated
  yield* Effect.sleep(Duration.infinity);
});

type OrgTypeFromInfo = 'Scratch' | 'Sandbox' | 'Org';

const getOrgTypeFromInfo = (orgInfo: typeof DefaultOrgInfoSchema.Type): OrgTypeFromInfo =>
  orgInfo.isScratch ? 'Scratch' : orgInfo.isSandbox ? 'Sandbox' : 'Org';

const getStatusBarContent = Effect.fn('updateTargetOrgDisplay', {
  root: true,
  attributes: { telemetryIgnore: true }
})(function* (orgInfo: typeof DefaultOrgInfoSchema.Type) {
  const { username, aliases, isScratch } = orgInfo;
  if (!username) {
    return {
      text: nls.localize('missing_default_org'),
      tooltip: nls.localize('status_bar_org_picker_tooltip')
    };
  }
  const isExpired = isScratch
    ? yield* isOrgExpired(username).pipe(
        Effect.tapError(e => Effect.logWarning('isOrgExpired failed, treating as not expired', e)),
        Effect.orElseSucceed(() => false)
      )
    : false;
  const orgType = getOrgTypeFromInfo(orgInfo);
  const typeIcon = getIconForOrgType(orgType);
  const displayName = Option.getOrElse(Arr.head(aliases ?? []), () => username);
  const text = `${typeIcon} ${displayName}${isExpired ? ` ${ICONS.WARNING}` : ''}`;

  const tooltip = new vscode.MarkdownString();
  tooltip.appendMarkdown(`**Type: ${orgType}**${isExpired ? ' — Expired' : ''}\n\n`);
  if (aliases?.length) {
    tooltip.appendMarkdown(`Alias: ${aliases.join(', ')}\n\n`);
  }
  tooltip.appendMarkdown(`Username: ${username}\n\n---\n\n*Click to switch default org*`);

  return { text, tooltip };
});
