import fs from 'node:fs';

const snapshot = fs.readFileSync(
  new URL('../../salesforcedx-vscode-services-types/legacy/services.d.ts', import.meta.url),
  'utf8'
);
// Preserve the original CommonJS declaration scope, including extensionless SDK type imports.
const sdkDeclarations = snapshot
  .replace(
    "import { Resource } from '@effect/opentelemetry';",
    "import * as Resource from '@salesforce/vscode-services-effect-v3';"
  )
  .replaceAll("'@effect/opentelemetry/Resource'", "'@salesforce/vscode-services-effect-v3'");
const declarations = `${sdkDeclarations}\nexport type { ConnectionService, AliasService, ConfigService, ApexLogService, FsService, ProjectService, ComponentSetService, MetadataDescribeService, getDefaultOrgRef, SdkLayerFor, getSdkLayerConfigFromContext };\n`;
for (const relative of ['../src/legacy/services.d.cts', '../out/legacy/services.d.cts']) {
  const destination = new URL(relative, import.meta.url);
  fs.mkdirSync(new URL('.', destination), { recursive: true });
  fs.writeFileSync(destination, declarations);
}
