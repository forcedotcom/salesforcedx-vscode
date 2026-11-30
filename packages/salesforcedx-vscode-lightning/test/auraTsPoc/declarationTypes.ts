/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
// Compile-only contract checks against the shipped runtime; never loaded by either host.
declare const action: AuraAction;
declare const component: AuraComponent;
// A fluent AuraAction return would fail this assignment: Action.setParams is not chainable.
export const actionParams: void = action.setParams({});
export const toggled: boolean = $A.util.toggleClass(component, 'active', true);
export const formatted: string = $A.localizationService.formatNumber(12);
// @ts-expect-error -- Shipped localization formatNumber accepts no format argument.
$A.localizationService.formatNumber(12, '0.00');
