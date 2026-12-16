/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Aura as ExportedAura } from '../../../src/resources/typings/aura';

declare const component: ExportedAura.Component;
component.get('v.value');
// @ts-expect-error Importing the canonical module must not install project-wide globals.
$A.getRoot();
// @ts-expect-error The Aura namespace is available only through an explicit import.
export declare const unrelatedComponent: Aura.Component;
