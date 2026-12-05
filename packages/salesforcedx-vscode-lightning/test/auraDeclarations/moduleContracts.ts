/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { $A, type Aura } from '../../src/resources/typings/aura';

const instance: Aura.Aura = $A;
const component: Aura.Component | undefined = instance.getComponent('id');
component?.get('v.value');
const event: Aura.Event | undefined = instance.get('e.c:Example');
event?.fire();
