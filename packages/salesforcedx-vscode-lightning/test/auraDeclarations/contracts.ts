/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isNotNull } from 'effect/Predicate';

// Compile-only contracts. Run tsc -p packages/salesforcedx-vscode-lightning/test/auraDeclarations.
// Explicit files + types:[] isolates the real declaration from test-runner globals.
declare const component: Aura.Component;
declare const event: Aura.Event;
declare const action: Aura.Action;
declare const dynamicExpression: string;
declare const date: Date;

// Chaining is supported by events, NOT actions.
event.setParams({ value: 1 }).fire();
event.setParam('other', false);
// @ts-expect-error Event.setParam, unlike setParams, returns void.
$A.log(event.setParam('other', false).fire);
event.pause().resume();
action.setParams({ accountId: '001' });
// @ts-expect-error Action.setParams returns void, not Action or any.
$A.log(action.setParams({ accountId: '001' }).setCallback);
action.setCallback(null, response => {
  const state: Aura.ActionState = response.getState();
  $A.log(state);
  // @ts-expect-error Unknown Apex results must be narrowed before property access.
  response.getReturnValue().Id;
});
action.setCallback(null, () => {}, 'ABORTED');
action.setCallback(null, () => {}, 'ALL');
// @ts-expect-error Unknown callback states are not accepted.
action.setCallback(null, () => {}, 'COMPLETE');
$A.enqueueAction(action);
// @ts-expect-error Action.setCallback also returns void.
$A.enqueueAction(action.setCallback(null, () => {}));

const applicationEvent = $A.get('e.force:showToast');
applicationEvent?.setParams({ title: 'Saved' }).fire();
// @ts-expect-error Event definition may be unavailable.
applicationEvent.fire();
// @ts-expect-error Arbitrary providers are not assumed to return events (nor any).
$A.log($A.get(dynamicExpression).fire);
// @ts-expect-error An e prefix without a namespace separator is not a typed event lookup.
$A.log($A.get('e.malformed').fire);
// @ts-expect-error Locale/provider values are unknown, not any.
$A.log($A.get('$Locale.langLocale').setParams);
// @ts-expect-error Event callback lookups return dynamic values, not necessarily events.
$A.log($A.get('e.force:showToast', () => 42).fire);

component.getEvent('change')?.fire();
// @ts-expect-error Missing component event returns null.
component.getEvent('missing').fire();
component.get('c.load')?.setParams({});
// @ts-expect-error Dynamic attributes are unknown, not actions.
$A.log(component.get('v.record').setParams);
const instances: Aura.Component[] = component.find({ instancesOf: 'c:example' });
$A.log(instances);
const found = component.find('input');
if (Array.isArray(found)) {
  found.forEach(item => item.isValid());
} else {
  found?.isValid();
}
// @ts-expect-error find may return multiple components or undefined.
const singleComponent: Aura.Component = component.find('input');
$A.log(singleComponent);
$A.getComponent('globalId')?.isValid();
// @ts-expect-error getComponent may return undefined.
$A.getComponent(document.body).isValid();
// @ts-expect-error getElement may return null.
component.getElement().classList.add('visible');
const toggled: boolean = $A.util.toggleClass(component, 'visible');
$A.log(toggled);
// @ts-expect-error toggleClass returns boolean, not a chainable util or any.
$A.log($A.util.toggleClass(document.body, 'visible').addClass);

const callback = $A.getCallback((count: number, prefix: string) => `${prefix}: ${count}`);
const label: string = callback(1, 'count');
$A.log(label);
// @ts-expect-error getCallback preserves argument types.
callback('not a number', 'count');
// @ts-expect-error getCallback has no invented scope or state arguments.
$A.getCallback(() => {}, null);

const localization = $A.localizationService;
localization.formatDate(date, null, null);
localization.formatDateTime(0, 'yyyy-MM-dd', 'en_US');
localization.formatTimeUTC('2026-01-01T00:00:00Z', 'HH:mm', 'en_US');
localization.isAfter('2026-01-01', 0, 'day');
localization.isBetween(0, date, '2026-01-01', 'hour');
localization.parseDateTime('2026', 'yyyy', true);
localization.parseDateTimeUTC('2026', 'yyyy', 'en_US', true);
localization.parseDateTimeISO8601(null);
// @ts-expect-error Invalid parsed dates return null.
localization.parseDateTime('invalid').getTime();
// @ts-expect-error Formatting does not accept arbitrary objects.
localization.formatDate({ date: 0 });
// @ts-expect-error Formatted numbers are strings, not numbers or any.
const numericCurrency: number = localization.formatCurrency(10);
$A.log(numericCurrency);
localization.getDefaultNumberFormat().format(10).toUpperCase();
localization.displayDurationInDays(localization.duration(48, 'hours'));

// Global DOM Event must retain its own identity, with no ambient Aura merge.
const domEvent = new Event('click');
// @ts-expect-error DOM events do not acquire Aura methods.
$A.log(domEvent.setParams);

const componentType: string = component.getType();
const concrete: boolean = component.isConcrete();
const automaticDestruction: boolean = component.autoDestroy();
const destructionUpdate: void = component.autoDestroy(false);
const handler = (auraEvent: Aura.Event) => $A.log(auraEvent.getParams());
component.addEventHandler('c:changed', handler, 'capture', true);
component.removeEventHandler('c:changed', handler, 'capture');
const controllerReference = component.getReference('c.handleChange');
if (isNotNull(controllerReference)) {
  component.addEventHandler('change', controllerReference);
  component.addValueHandler({ value: 'v.name', event: 'change', action: controllerReference });
}
component.addHandler('change', component, 'c.handleChange', false, 'bubble', true);
const valueReference = component.getReference('v.name');
if (isNotNull(valueReference)) {
  component.addValueHandler({ value: valueReference, event: 'change', method: handler });
}
// @ts-expect-error Destroyed components have no live reference.
component.getReference('v.name').getExpression();
component.clearReference('v.name');
component.addValueProvider('custom', { get: key => key, set: (key, value) => $A.log(key, value) });
const componentVersion: string | null | undefined = component.getVersion();
const configurationToken: unknown = $A.getToken('section.configuration');
const coerced: boolean = $A.util.getBooleanValue('false');
const actionName: string = action.getName();
const parameterUpdate: void = action.setParam('recordId', '001');
$A.log([
  componentType,
  concrete,
  automaticDestruction,
  destructionUpdate,
  componentVersion,
  configurationToken,
  coerced,
  actionName,
  parameterUpdate
]);
// @ts-expect-error A required parameter name and value cannot be omitted.
action.setParam('recordId');
// @ts-expect-error Action.setParam is not chainable.
action.setParam('recordId', '001').setParams({});
// @ts-expect-error Component.autoDestroy setter does not return a component.
component.autoDestroy(false).isValid();
// @ts-expect-error Event phases are constrained by Aura's event dispatcher.
component.addEventHandler('change', handler, 'invalid');
// @ts-expect-error Handlers must be a function or live expression, not a resolved arbitrary value.
component.addEventHandler('change', 'c.handleChange');
// @ts-expect-error Value providers require get(expression).
component.addValueProvider('custom', { set: handler });
// @ts-expect-error Tokens require a name.
$A.getToken();
const storage = $A.storageService.initStorage({ name: 'application', persistent: true, expiration: 600 });
const stored: Promise<unknown> = storage.get('key');
const size: Promise<number> = storage.getSize();
const storedValues: Promise<Aura.Parameters> = storage.getAll(['key']);
const write: Promise<void> = storage.set('key', { dynamic: true });
$A.log([stored, size, storedValues, write]);
$A.log($A.storageService.getStorage('application')?.removeAll(['key']));
// @ts-expect-error Named storage initialization is required.
$A.storageService.initStorage({ persistent: true });
// @ts-expect-error A missing storage is undefined, not an always-available instance.
$A.log($A.storageService.getStorage('missing').clear());

$A.localizationService.getToday('UTC', dateString => {
  // @ts-expect-error Both runtime date patterns can fail and supply null.
  dateString.toUpperCase();
  if (isNotNull(dateString)) $A.log(dateString.toUpperCase());
});
$A.localizationService.getDateStringBasedOnTimezone('UTC', date, dateString => {
  // @ts-expect-error The callback must narrow the runtime null result.
  dateString.toUpperCase();
  if (isNotNull(dateString)) $A.log(dateString.toUpperCase());
});

export {};
