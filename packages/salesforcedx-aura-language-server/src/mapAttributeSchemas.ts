/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import { auraLiteralSchema } from './auraLiteralSchemas';

// https://developer.salesforce.com/docs/platform/lightning-component-reference/guide/aura-map.html
const number = Schema.Union([Schema.Number, Schema.NumberFromString]).pipe(Schema.check(Schema.isFinite()));
const latitude = number.pipe(Schema.check(Schema.isBetween({ minimum: -90, maximum: 90 })));
const longitude = number.pipe(Schema.check(Schema.isBetween({ minimum: -180, maximum: 180 })));
const opacity = number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1 })));
const addressPart = Schema.optional(Schema.Union([Schema.String, Schema.Number]));
const location = Schema.Struct({
  Latitude: Schema.optional(latitude),
  Longitude: Schema.optional(longitude),
  Street: addressPart,
  City: addressPart,
  Country: addressPart,
  PostalCode: addressPart,
  State: addressPart
}).pipe(
  Schema.check(
    Schema.makeFilter(
      value =>
        (isNotUndefined(value.Latitude) && isNotUndefined(value.Longitude)) ||
        [value.City, value.Country, value.PostalCode, value.State].some(
          part => isNotUndefined(part) && String(part).length > 0
        ),
      {
        message:
          'Expected Latitude and Longitude, or at least one of City, Country, PostalCode and State. Street alone cannot be geocoded.'
      }
    )
  )
);
const shapeAppearance = {
  strokeColor: Schema.optional(Schema.String),
  strokeOpacity: Schema.optional(opacity),
  strokeWeight: Schema.optional(number),
  fillColor: Schema.optional(Schema.String),
  fillOpacity: Schema.optional(opacity)
};
const marker = Schema.Struct({
  location,
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  value: Schema.optional(Schema.String),
  icon: Schema.optional(Schema.String),
  type: Schema.optional(Schema.Literals(['Circle', 'Rectangle', 'Polygon'])),
  radius: Schema.optional(number),
  bounds: Schema.optional(Schema.Struct({ north: latitude, south: latitude, east: longitude, west: longitude })),
  paths: Schema.Struct({ lat: latitude, lng: longitude }).pipe(Schema.Array, Schema.optional),
  ...shapeAppearance,
  mapIcon: Schema.optional(
    Schema.Struct({
      path: Schema.optional(Schema.String),
      scale: Schema.optional(number),
      anchor: Schema.optional(Schema.Struct({ x: number, y: number })),
      ...shapeAppearance
    })
  )
}).pipe(
  Schema.check(
    Schema.makeFilter(value => !(isNotUndefined(value.type) && isNotUndefined(value.mapIcon)), {
      message: 'A marker can specify a shape type or a mapIcon, not both.'
    })
  )
);

const center = auraLiteralSchema(Schema.Struct({ location }));
const requiresGeocoding = (value: Schema.Schema.Type<typeof location>) =>
  !(isNotUndefined(value.Latitude) && isNotUndefined(value.Longitude));
/** Count only fully literal address lookups; unknown centers never consume an assumed lookup. */
export const mapMarkersLiteral = (centerLiteral?: string) => {
  const centerLookups = Schema.decodeUnknownOption(center)(centerLiteral).pipe(
    Option.map(value => (requiresGeocoding(value.location) ? 1 : 0)),
    Option.getOrElse(() => 0)
  );
  return marker.pipe(
    Schema.Array,
    Schema.check(
      Schema.makeFilter(
        markers => markers.filter(value => requiresGeocoding(value.location)).length + centerLookups <= 10,
        {
          message:
            'At most 10 address locations can require geocoding, including a literal center. Use coordinates for additional locations.'
        }
      )
    ),
    auraLiteralSchema
  );
};

/** Validate literal structures; geocoding accuracy, IP restrictions and Google service availability remain runtime concerns. */
export const mapAttributeSchemas = [
  { tag: 'lightning:map', attribute: 'center', schema: center },
  { tag: 'lightning:map', attribute: 'mapMarkers', schema: mapMarkersLiteral() }
];
