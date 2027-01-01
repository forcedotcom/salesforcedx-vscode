/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Cause from 'effect/Cause';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import { toEntries } from 'effect/Record';
import * as path from 'node:path';
import { getRuntime } from '../services/runtime';

type MetadataFieldInfo = {
  name: string;
  type: string;
  description: string;
  required?: boolean;
};

type MetadataFieldDocumentation = MetadataFieldInfo & { validValues?: string[] };

type MetadataTypeDocumentation = {
  name: string;
  description: string;
  fields?: MetadataFieldInfo[];
  developerGuideUrls?: string[];
};

const logXsdLoadFailure = (error: { readonly message: string }) =>
  Effect.logError('Error loading XSD documentation - no metadata documentation will be available', { error });

const annotationText = (annotation: Option.Option<Xml.Element>, name: 'xsd:documentation' | 'xsd:appinfo') =>
  annotation.pipe(Option.flatMap(Xml.child(name)), Option.map(Xml.text), Option.getOrUndefined)?.trim();

const extractFieldsFromComplexType = (complexType: Xml.Element): MetadataFieldInfo[] => {
  const extension = Xml.child(complexType, 'xsd:complexContent').pipe(Option.flatMap(Xml.child('xsd:extension')));
  const elementsIn = (name: 'xsd:sequence' | 'xsd:choice') =>
    extension.pipe(
      Option.flatMap(Xml.child(name)),
      Option.orElse(() => Xml.child(complexType, name)),
      Option.map(Xml.children('xsd:element')),
      Option.getOrElse(() => [])
    );
  const sequence = elementsIn('xsd:sequence');
  const elements = sequence.length > 0 ? sequence : elementsIn('xsd:choice');

  return elements.flatMap(element => {
    const name = element.attributes.name?.trim();
    if (!name) return [];

    const annotation = Xml.child(element, 'xsd:annotation');
    const appinfoType = annotationText(annotation, 'xsd:appinfo')
      ?.match(/Type:\s*(.+)/)?.[1]
      .trim();
    const fieldType = appinfoType ?? element.attributes.type?.trim() ?? 'string';

    return [
      {
        name,
        type: fieldType.replace('xsd:', '').replace('tns:', ''),
        description: annotationText(annotation, 'xsd:documentation') ?? '',
        required: element.attributes.minOccurs?.trim() !== '0'
      }
    ];
  });
};

/**
 * Load metadata documentation from the Salesforce metadata XSD file
 * This reads descriptions directly from the official XSD schema
 */
const loadMetadataDocumentation = Effect.fn('MetadataDocumentationService.loadMetadataDocumentation')(
  function* (documentationMap: Map<string, MetadataTypeDocumentation>) {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    // Path resolution: works for both development (out/) and production (dist/) builds
    // Find the extension root by looking for package.json
    let extensionRoot = __dirname;
    let found = false;
    while (!found && extensionRoot !== path.dirname(extensionRoot)) {
      found = yield* api.v2.services.FsService.use(service =>
        service.fileOrFolderExists(path.join(extensionRoot, 'package.json'))
      );
      if (!found) extensionRoot = path.dirname(extensionRoot);
    }

    const xsdPath = path.join(extensionRoot, 'resources', 'salesforce_metadata_api_common.xsd');
    yield* Effect.log(`Loading XSD file from: ${xsdPath}`, { xsdPath });

    if (!(yield* api.v2.services.FsService.use(service => service.fileOrFolderExists(xsdPath)))) {
      yield* Effect.logWarning('XSD file not found - no metadata documentation will be available');
      return;
    }

    const schema = yield* api.v2.services.FsService.use(service => service.readFile(xsdPath)).pipe(
      Effect.map(Xml.parse),
      Effect.flatMap(Effect.fromResult)
    );

    const complexTypes = Xml.children(schema, 'xsd:complexType');
    if (schema.name !== 'xsd:schema' || complexTypes.length === 0) {
      yield* Effect.logWarning('Invalid XSD structure - no metadata documentation will be available');
      return;
    }

    for (const complexType of complexTypes) {
      const typeName = complexType.attributes.name?.trim();
      if (!typeName) continue;

      const annotation = Xml.child(complexType, 'xsd:annotation');
      const developerGuideUrl = annotationText(annotation, 'xsd:appinfo')?.match(
        /Documentation:\s*(https?:\/\/[^\s]+)/
      )?.[1];

      documentationMap.set(typeName, {
        name: typeName,
        description: annotationText(annotation, 'xsd:documentation') ?? '',
        fields: extractFieldsFromComplexType(complexType),
        developerGuideUrls: developerGuideUrl ? [developerGuideUrl] : []
      });
    }
  },
  Effect.catchTags({
    FsServiceError: logXsdLoadFailure,
    XmlError: logXsdLoadFailure
  })
);

/**
 * Service for loading and providing metadata type documentation
 */
export class MetadataDocumentationService {
  private documentationMap: Map<string, MetadataTypeDocumentation> = new Map();
  private initialized = false;

  /**
   * Initialize the service by loading metadata documentation from XSD
   */
  public async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    const exit = await getRuntime().runPromise(Effect.exit(loadMetadataDocumentation(this.documentationMap)));
    if (Exit.isSuccess(exit)) {
      this.initialized = true;
    } else if (!Cause.hasInterruptsOnly(exit.cause)) {
      Console.error('Failed to initialize metadata documentation service:', Cause.squash(exit.cause)).pipe(
        Effect.runSync
      );
    }
  }

  /**
   * Check if a metadata type is valid (exists in the XSD)
   */
  public isValidMetadataType(metadataType: string): boolean {
    return this.documentationMap.has(metadataType);
  }

  /**
   * Get documentation for a specific metadata type
   */
  public getDocumentation(metadataType: string): MetadataTypeDocumentation | null {
    return this.documentationMap.get(metadataType) ?? null;
  }

  /**
   * Get documentation for a specific field within a metadata type
   */
  public getFieldDocumentation(
    metadataType: string,
    fieldName: string,
    intermediateLayers: string[] = []
  ): MetadataFieldDocumentation | null {
    // Resolve the actual type by traversing intermediate layers
    let currentType = metadataType;

    for (const layerName of intermediateLayers) {
      const layerTypeDoc = this.documentationMap.get(currentType);
      if (!layerTypeDoc?.fields) {
        break;
      }

      const layerField = layerTypeDoc.fields.find(f => f.name === layerName);
      if (!layerField) {
        break;
      }

      // Get the type of this layer field and strip array notation if present
      currentType = layerField.type.endsWith('[]') ? layerField.type.slice(0, -2) : layerField.type;
    }

    // Now look up the field in the resolved type (not the original metadataType)
    const typeDoc = this.documentationMap.get(currentType);
    if (typeDoc?.fields) {
      const field = typeDoc.fields.find(f => f.name === fieldName);
      if (field?.description.trim()) {
        // Only use XSD field if it has meaningful documentation
        return field;
      }
    }

    // Fall back to hardcoded field definitions only for common fields or when XSD data is insufficient
    const fieldDoc = this.getFieldDefinitionsForCommonFields(fieldName);
    if (fieldDoc) {
      return fieldDoc;
    }

    // If we have XSD field data but no description, use it with pattern-based description
    if (typeDoc?.fields) {
      const field = typeDoc.fields.find(f => f.name === fieldName);
      if (field) {
        const patternDoc = this.extractFieldFromXSDPatterns(currentType, fieldName);
        return {
          ...field,
          description:
            patternDoc?.description ?? field.description ?? `The ${fieldName} field for ${currentType} metadata.`
        };
      }
    }

    // If no definition found, try to extract from XSD patterns
    return this.extractFieldFromXSDPatterns(currentType, fieldName);
  }

  /**
   * Get hardcoded field definitions for common metadata fields
   */
  private getFieldDefinitionsForCommonFields(fieldName: string): MetadataFieldDocumentation | null {
    const commonFields: Record<string, MetadataFieldDocumentation> = {
      // Common fields across all metadata types
      fullName: {
        name: 'fullName',
        type: 'string',
        description: 'The unique name of the metadata component. This is the API name used to reference the component.',
        required: false
      },
      description: {
        name: 'description',
        type: 'string',
        description: 'A description of the metadata component. This field is optional and provides additional context.',
        required: false
      }
    };

    if (commonFields[fieldName]) {
      return commonFields[fieldName];
    }

    return null;
  }

  /**
   * Extract field information from XSD patterns (fallback method)
   */
  private extractFieldFromXSDPatterns(metadataType: string, fieldName: string): MetadataFieldDocumentation | null {
    // Basic pattern-based field documentation
    const patterns: Record<string, Partial<MetadataFieldDocumentation>> = {
      // Boolean patterns
      enable: {
        type: 'boolean',
        description: `Indicates whether ${fieldName.replace('enable', '').toLowerCase()} is enabled.`
      },
      is: {
        type: 'boolean',
        description: `Indicates whether this component is ${fieldName.replace('is', '').toLowerCase()}.`
      },
      allow: {
        type: 'boolean',
        description: `Indicates whether ${fieldName.replace('allow', '').toLowerCase()} is allowed.`
      },

      // String patterns
      name: { type: 'string', description: `The name of the ${fieldName.replace('Name', '').toLowerCase()}.` },
      label: {
        type: 'string',
        description: `The display label for the ${fieldName.replace('Label', '').toLowerCase()}.`
      },
      url: { type: 'string', description: `The URL for the ${fieldName.replace('Url', '').toLowerCase()}.` },

      // Numeric patterns
      version: {
        type: 'double',
        description: `The version number for ${fieldName.replace('Version', '').toLowerCase()}.`
      },
      number: { type: 'int', description: `The numeric value for ${fieldName.replace('Number', '').toLowerCase()}.` }
    };

    for (const [pattern, info] of toEntries(patterns)) {
      if (fieldName.toLowerCase().includes(pattern)) {
        return {
          name: fieldName,
          type: info.type ?? 'string',
          description: info.description ?? `The ${fieldName} field for ${metadataType}.`,
          required: false
        };
      }
    }

    // Generic fallback
    return {
      name: fieldName,
      type: 'string',
      description: `The ${fieldName} field for ${metadataType} metadata.`,
      required: false
    };
  }
}
