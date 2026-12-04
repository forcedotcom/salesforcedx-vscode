/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

// Apex-only conflict tests exclude profile updates and the scratch org's generated widget space.
// Install before authenticating/initializing SourceTracking, which caches .forceignore.
export const trackingConflictForceignore = '\n**/profiles/**\n**/digitalExperiences/fragment_space/DefaultWidgetSpace/**\n';
