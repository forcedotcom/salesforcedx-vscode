/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Mock as VitestMock } from 'vitest';
import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Xml from 'effect/encoding/Xml';
import * as Yaml from 'effect/encoding/Yaml';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as path from 'node:path';
import type { OpenAPIV3 } from 'openapi-types';
import {
  FsService,
  FsServiceError,
  MetadataRegistryService,
  PromptService,
  UserCancellationError,
  WorkspaceService,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import * as vscode from 'vscode';
import { nls } from '../../../src/messages/nls';
import type { ProcessorInputOutput } from '../../../src/oas/documentProcessorPipeline/processorStep';
import { OasDiagnosticsService } from '../../../src/services/oasDiagnosticsService';
import { OasUiService } from '../../../src/services/oasUiService';
import {
  buildEsrMetadata,
  buildESRYaml,
  type EsrContext,
  extractInfoProperties,
  type FullPath,
  generateEsrMD,
  getFolderForArtifact,
  getOperationsFromYaml,
  handleExistingESR,
  replaceXmlToYaml
} from '../../../src/oas/externalServiceRegistrationManager';

const fakeWorkspace = path.join('test', 'workspace');
const esrPath = '/path/to/Test.externalServiceRegistration-meta.xml';
const yamlPath = '/path/to/Test.yaml';
const existingRegistrationXml = `<?xml version="1.0" encoding="UTF-8"?>
<ExternalServiceRegistration xmlns="http://soap.sforce.com/2006/04/metadata" xmlns:ext="urn:example" ext:key="a &amp; b">
  <description language="en">existing &amp; unchanged</description>
  <label>Existing label</label>
  <status>Complete</status>
  <ext:setting mode="custom">001<ext:detail code="02"/> true</ext:setting>
  <ext:setting mode="other">002</ext:setting>
  <operations><name>oldOperation</name><active>false</active></operations>
  <registrationProviderType>ApexRest</registrationProviderType>
</ExternalServiceRegistration>`;

const readText = (root: Xml.Element, name: string) =>
  Xml.child(root, name).pipe(Option.map(Xml.text), Option.getOrUndefined);

const buildExtensionProviderLayer = (registryAccess: any) =>
  Layer.mergeAll(
    Layer.succeed(ExtensionProviderService, {
      getServicesApi: Effect.succeed({
        v2: { services: { MetadataRegistryService, WorkspaceService, PromptService, FsService } }
      } as unknown as SalesforceVSCodeServicesApiV2)
    } as unknown as ExtensionProviderService['Service']),
    Layer.succeed(MetadataRegistryService, {
      getRegistryAccess: () => Effect.succeed(registryAccess)
    } as unknown as MetadataRegistryService['Service']),
    Layer.succeed(WorkspaceService, {
      getWorkspaceInfoOrThrow: () => Effect.succeed({ fsPath: fakeWorkspace })
    } as unknown as WorkspaceService['Service']),
    Layer.succeed(PromptService, {
      considerUndefinedAsCancellation: <T>(value: T | undefined) =>
        value === undefined
          ? Effect.fail(new UserCancellationError({ message: 'User canceled' }))
          : Effect.succeed(value)
    } as unknown as PromptService['Service'])
  );

const runEffect = <A, E>(eff: Effect.Effect<A, E, any>, registryAccess: any) =>
  Effect.runPromise(
    eff.pipe(Effect.provide(buildExtensionProviderLayer(registryAccess))) as Effect.Effect<A, E, never>
  );

const mockOperations: OpenAPIV3.OperationObject = {
  operationId: 'getPets',
  summary: 'Get all pets',
  description: 'Returns all pets the user can access',
  responses: {
    200: {
      description: 'A list of pets.',
      content: { 'application/json': { schema: { type: 'object' } } }
    }
  }
};

const baseOasSpec: OpenAPIV3.Document = {
  openapi: '3.0.0',
  info: { description: 'oas description', title: 'Test API', version: '1.0.0' },
  paths: { '/pets': { get: mockOperations } }
} as OpenAPIV3.Document;

const baseFullPath: FullPath = ['/path/to/original', '/path/to/new'];

const processedOasResult: ProcessorInputOutput = {
  openAPIDoc: baseOasSpec,
  errors: []
};

const buildFsService = (overrides: Partial<FsService['Service']>): Partial<FsService['Service']> => ({
  fileOrFolderExists: () => Effect.succeed(false),
  writeFile: () => Effect.void,
  ...overrides
});

const generateRegistration = (isESRDecomposed: boolean, fsService: Partial<FsService['Service']>) => {
  const layer = Layer.succeed(ExtensionProviderService, {
    getServicesApi: Effect.succeed({
      v2: { services: { FsService } }
    } as unknown as SalesforceVSCodeServicesApiV2)
  } as unknown as ExtensionProviderService['Service']);
  return generateEsrMD(isESRDecomposed, processedOasResult, [esrPath, esrPath]).pipe(
    Effect.provide(layer),
    Effect.provideService(FsService, fsService as FsService['Service']),
    Effect.provideService(OasDiagnosticsService, { replace: () => Effect.void }),
    Effect.provideService(OasUiService, {
      chooseExistingEsrAction: () => Effect.succeed('Overwrite'),
      openDiff: () => Effect.void,
      withSteppedProgress: () => () => Effect.void
    } as OasUiService['Service'])
  );
};

const runGenerateAndGetFailure = (isESRDecomposed: boolean, fsService: Partial<FsService['Service']>) =>
  generateRegistration(isESRDecomposed, fsService).pipe(Effect.flip, Effect.runPromise);

const buildFsServiceError = (operation: string, filePath: string) => {
  const cause = new Error(`${operation} failed`);
  return new FsServiceError({ cause, message: cause.message, function: operation, filePath });
};

const buildCtx = (overrides: Partial<EsrContext> = {}): EsrContext => ({
  isESRDecomposed: false,
  oasSpec: baseOasSpec,
  overwrite: false,
  originalPath: baseFullPath[0],
  newPath: baseFullPath[1],
  providerType: 'AuraEnabled',
  ...overrides
});

describe('externalServiceRegistrationManager', () => {
  it('handleExistingESR returns the warning message selection', async () => {
    (vscode.window.showWarningMessage as VitestMock).mockResolvedValue('merge');
    const result = await handleExistingESR();
    expect(result).toBe('merge');
  });

  describe('getFolderForArtifact', () => {
    it('returns the selected folder path', async () => {
      const mockDirectoryName = 'externalServiceRegistrations';
      const mockFolderPath = '/path/to/folder';
      const mockDefaultESRFolder = path.join(fakeWorkspace, 'force-app', 'main', 'default', mockDirectoryName);

      (vscode.window.showInputBox as VitestMock).mockResolvedValue(mockFolderPath);

      const result = await runEffect(getFolderForArtifact(), {
        getTypeByName: () => ({ directoryName: mockDirectoryName })
      });

      expect(result).toBe(path.resolve(mockFolderPath));
      expect(vscode.window.showInputBox).toHaveBeenCalledWith({
        prompt: nls.localize('select_folder_for_oas'),
        value: mockDefaultESRFolder
      });
    });

    it('fails with UserCancellationError if no folder is selected', async () => {
      (vscode.window.showInputBox as VitestMock).mockResolvedValue(undefined);
      const exit = await Effect.runPromiseExit(
        getFolderForArtifact().pipe(
          Effect.provide(
            buildExtensionProviderLayer({
              getTypeByName: () => ({ directoryName: 'externalServiceRegistrations' })
            })
          )
        ) as Effect.Effect<unknown, unknown, never>
      );
      if (Exit.isFailure(exit)) expect(JSON.stringify(exit.cause)).toContain('UserCancellationError');
    });

    it('throws if registry access fails', async () => {
      await expect(
        runEffect(getFolderForArtifact(), {
          getTypeByName: () => {
            throw new Error('fail');
          }
        })
      ).rejects.toThrow();
    });
  });

  it('replaceXmlToYaml swaps the extension', () => {
    const filePath = '/path/to/esr.externalServiceRegistration-meta.xml';
    expect(replaceXmlToYaml(filePath)).toBe('/path/to/esr.yaml');
  });

  describe('extractInfoProperties', () => {
    it('returns the description from info', () => {
      expect(extractInfoProperties(baseOasSpec)).toEqual({ description: 'oas description' });
    });

    it('returns empty string when description is missing', () => {
      const spec = { ...baseOasSpec, info: { title: 'x', version: '1.0.0' } } as OpenAPIV3.Document;
      expect(extractInfoProperties(spec)).toEqual({ description: '' });
    });
  });

  describe('getOperationsFromYaml', () => {
    it('extracts active operations from paths', () => {
      expect(getOperationsFromYaml(baseOasSpec)).toEqual([{ name: 'getPets', active: true }]);
    });

    it('returns empty array when paths is missing', () => {
      const spec = { ...baseOasSpec, paths: {} } as OpenAPIV3.Document;
      expect(getOperationsFromYaml(spec)).toEqual([]);
    });

    it('skips operations without operationId', () => {
      const spec = {
        ...baseOasSpec,
        paths: { '/pets': { get: { responses: { 200: { description: 'ok' } } } } }
      } as OpenAPIV3.Document;
      expect(getOperationsFromYaml(spec)).toEqual([]);
    });
  });

  describe('buildEsrMetadata', () => {
    const runBuild = (ctx: EsrContext, existing: string | undefined) =>
      buildEsrMetadata(ctx, existing).pipe(
        Effect.map(({ xml }) => xml),
        Effect.runPromise
      );

    it('writes the registration metadata and round-trips embedded YAML with XML characters', async () => {
      const oasSpec = {
        ...baseOasSpec,
        info: { ...baseOasSpec.info, title: 'Pets & <friends> &amp; "quoted"' },
        'x-example': 'first line\n  <second> & last\n\n'
      };
      const ctx = buildCtx({
        newPath: esrPath,
        oasSpec
      });
      const registration = Result.getOrThrow(Xml.parse(await runBuild(ctx, undefined)));
      expect(registration.name).toBe('ExternalServiceRegistration');
      expect(registration.attributes).toEqual({ xmlns: 'http://soap.sforce.com/2006/04/metadata' });
      expect(readText(registration, 'label')).toBe('Test');
      expect(readText(registration, 'description')).toBe('oas description');
      expect(readText(registration, 'schemaType')).toBe('OpenApi3');
      expect(readText(registration, 'schemaUploadFileExtension')).toBe('yaml');
      expect(readText(registration, 'schemaUploadFileName')).toBe('test_openapi');
      expect(readText(registration, 'registrationProviderAsset')).toBe('Test');
      expect(readText(registration, 'registrationProviderType')).toBe('AuraEnabled');
      expect(Result.getOrThrow(Yaml.parse(readText(registration, 'schema')!))).toEqual(oasSpec);
    });

    it('preserves whitespace in plain description strings in the generated YAML', async () => {
      const description = '  first  line\n\n  second line  ';
      const oasSpec: OpenAPIV3.Document = {
        ...baseOasSpec,
        info: { ...baseOasSpec.info, description },
        paths: { '/pets': { description, get: { ...mockOperations, description } } },
        components: { schemas: { Pet: { type: 'object', description } } }
      };

      const { yaml } = await buildEsrMetadata(buildCtx({ oasSpec }), undefined).pipe(Effect.runPromise);

      expect(Result.getOrThrow(Yaml.parse(yaml))).toEqual(oasSpec);
    });

    it('replaces embedded YAML and operations while preserving other XML fields and attributes', async () => {
      const existingXml = existingRegistrationXml.replace(
        '<status>',
        '<schema encoding="yaml">old schema</schema>\n  <status>'
      );
      const before = Result.getOrThrow(Xml.parse(existingXml));
      const after = Result.getOrThrow(Xml.parse(await runBuild(buildCtx({ newPath: esrPath }), existingXml)));
      const unrelatedFields = (root: Xml.Element) =>
        Xml.children(root, '*').filter(child => child.name !== 'schema' && child.name !== 'operations');
      expect(after.attributes).toEqual(before.attributes);
      expect(unrelatedFields(after)).toEqual(unrelatedFields(before));
      expect(Xml.children(after, '*').map(child => child.name)).toEqual(
        Xml.children(before, '*').map(child => child.name)
      );
      const [schema] = Xml.children(after, 'schema');
      expect(schema.attributes).toEqual({ encoding: 'yaml' });
      expect(Result.getOrThrow(Yaml.parse(Xml.text(schema)))).toEqual(baseOasSpec);
      expect(
        Xml.children(after, 'operations').map(operation => [readText(operation, 'name'), readText(operation, 'active')])
      ).toEqual([['getPets', 'true']]);
    });

    it('strips merge timestamp suffix from className', async () => {
      const ctx = buildCtx({
        newPath: '/ws/esr_files_for_merge/MyClass_01012025_120000.externalServiceRegistration-meta.xml',
        originalPath: '/ws/esr/MyClass.externalServiceRegistration-meta.xml'
      });
      const registration = Result.getOrThrow(Xml.parse(await runBuild(ctx, undefined)));
      expect(readText(registration, 'label')).toBe('MyClass');
    });
  });

  describe('buildESRYaml', () => {
    it('writes YAML alongside the ESR XML via the FsService', async () => {
      const writeFile = vi.fn(() => Effect.void);
      const layer = Layer.succeed(ExtensionProviderService, {
        getServicesApi: Effect.succeed({
          v2: { services: { FsService } }
        } as unknown as SalesforceVSCodeServicesApiV2)
      } as unknown as ExtensionProviderService['Service']);
      await Effect.runPromise(
        buildESRYaml('/path/to/esr.externalServiceRegistration-meta.xml', 'safeSpec').pipe(
          Effect.provide(layer),
          Effect.provideService(FsService, { writeFile } as unknown as FsService['Service'])
        ) as Effect.Effect<void, never, never>
      );
      expect(writeFile).toHaveBeenCalledWith('/path/to/esr.yaml', 'safeSpec');
    });
  });

  describe('generateEsrMD', () => {
    it.each([false, true])('writes decomposed XML and YAML (existing registration: %s)', async exists => {
      const writeFile = vi.fn<FsService['Service']['writeFile']>(() => Effect.void);
      await generateRegistration(
        true,
        buildFsService({
          fileOrFolderExists: () => Effect.succeed(exists),
          readFile: () => Effect.succeed(existingRegistrationXml),
          writeFile,
          showTextDocument: () => Effect.succeed({} as vscode.TextEditor)
        })
      ).pipe(Effect.runPromise);

      const written = new Map(writeFile.mock.calls);
      const after = Result.getOrThrow(Xml.parse(written.get(esrPath)!));
      expect(Result.getOrThrow(Yaml.parse(written.get(yamlPath)!))).toEqual(baseOasSpec);
      expect(Xml.children(after, 'schema')).toEqual([]);
      if (exists) {
        const before = Result.getOrThrow(Xml.parse(existingRegistrationXml));
        const unrelatedFields = (root: Xml.Element) =>
          Xml.children(root, '*').filter(child => child.name !== 'operations');
        expect(after.attributes).toEqual(before.attributes);
        expect(unrelatedFields(after)).toEqual(unrelatedFields(before));
      } else {
        expect(readText(after, 'label')).toBe('Test');
        expect(readText(after, 'registrationProviderType')).toBe('AuraEnabled');
      }
    });

    it('preserves FsServiceError from reading an existing ESR', async () => {
      const error = buildFsServiceError('readFile', esrPath);

      const failure = await runGenerateAndGetFailure(
        false,
        buildFsService({
          fileOrFolderExists: () => Effect.succeed(true),
          readFile: () => Effect.fail(error)
        })
      );

      expect(failure).toStrictEqual(error);
    });

    it('preserves FsServiceError from writing decomposed YAML', async () => {
      const error = buildFsServiceError('writeFile', yamlPath);

      const failure = await runGenerateAndGetFailure(true, buildFsService({ writeFile: () => Effect.fail(error) }));

      expect(failure).toStrictEqual(error);
    });

    it('preserves FsServiceError from writing ESR XML', async () => {
      const error = buildFsServiceError('writeFile', esrPath);

      const failure = await runGenerateAndGetFailure(false, buildFsService({ writeFile: () => Effect.fail(error) }));

      expect(failure).toStrictEqual(error);
    });

    it('preserves FsServiceError from opening the generated ESR', async () => {
      const error = buildFsServiceError('showTextDocument', esrPath);

      const failure = await runGenerateAndGetFailure(
        false,
        buildFsService({ showTextDocument: () => Effect.fail(error) })
      );

      expect(failure).toStrictEqual(error);
    });
  });
});
