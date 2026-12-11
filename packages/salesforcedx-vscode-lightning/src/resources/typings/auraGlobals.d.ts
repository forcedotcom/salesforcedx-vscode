/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Aura as AuraTypes, $A as auraInstance } from './aura';

export as namespace Aura;
export import Component = AuraTypes.Component;
export import Event = AuraTypes.Event;
export import Action = AuraTypes.Action;
export import ActionState = AuraTypes.ActionState;
export import ActionError = AuraTypes.ActionError;
export import CallbackState = AuraTypes.CallbackState;
export import DateTime = AuraTypes.DateTime;
export import Duration = AuraTypes.Duration;
export import NumberFormat = AuraTypes.NumberFormat;
export import Parameters = AuraTypes.Parameters;
export import Aura = AuraTypes.Aura;
export import Util = AuraTypes.Util;
export import LocalizationService = AuraTypes.LocalizationService;

declare global {
  const $A: typeof auraInstance;
}
