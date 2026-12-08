// esbuild injects this binding only into the Salesforce bundle. Do not install
// globalThis.process: other extensions use process.versions.node to detect Node,
// including VS Code's browser TypeScript semantic-service capability check.
import process from './process-polyfill.js';

export { process };
