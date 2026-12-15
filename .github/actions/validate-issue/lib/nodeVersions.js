"use strict";
/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.isAnyVersionValid = void 0;
const DateTime = __importStar(require("effect/DateTime"));
const Effect = __importStar(require("effect/Effect"));
const HttpClient = __importStar(require("effect/http/HttpClient"));
const HttpClientResponse = __importStar(require("effect/http/HttpClientResponse"));
const Option = __importStar(require("effect/Option"));
const Predicate_1 = require("effect/Predicate");
const Schema = __importStar(require("effect/Schema"));
const VersionInfo = Schema.Struct({ start: Schema.String, end: Schema.String });
const VersionSchedule = Schema.Record(Schema.String, VersionInfo);
exports.isAnyVersionValid = Effect.fn('nodeVersions.isAnyVersionValid')(function* (versions) {
    const currentDate = yield* DateTime.now;
    const client = yield* HttpClient.HttpClient;
    const schedule = yield* client
        .get('https://raw.githubusercontent.com/nodejs/Release/main/schedule.json')
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(VersionSchedule)));
    return versions.some(version => {
        const release = schedule[`v${version}`];
        if ((0, Predicate_1.isNotUndefined)(release)) {
            const start = DateTime.make(release.start);
            const end = DateTime.make(release.end);
            return (Option.isSome(start) &&
                Option.isSome(end) &&
                DateTime.isGreaterThanOrEqualTo(currentDate, start.value) &&
                DateTime.isLessThanOrEqualTo(currentDate, end.value));
        }
        return false;
    });
});
//# sourceMappingURL=nodeVersions.js.map