import { nodeModulesPolyfillPlugin } from 'esbuild-plugins-node-modules-polyfill';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import fs from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const emptyPolyfillsPath = join(__dirname, 'empty-polyfills.js');
const modulePolyfillPath = join(__dirname, 'module-polyfill.mjs');
// A lexical esbuild injection: never change other extensions' global Node detection.
const processInjectPath = join(__dirname, 'process-global.js');
const processPolyfillPath = join(__dirname, 'process-polyfill.js');
const bufferGlobalPath = join(__dirname, 'buffer-global.js');
const fsPolyfillPath = join(__dirname, 'fs-polyfill.js');
const urlPolyfillPath = join(__dirname, 'url-polyfill.js');
const ttyPolyfillPath = join(__dirname, 'tty-polyfill.js');

// The ESBUILD_PLATFORM branch drops the Node SDK calls, but static imports can still retain
// the Azure SDK and filesystem exporters for their top-level initialization. The web SDK
// needs none of that initialization, so allow esbuild to drop the unused import entirely.
const dropUnusedNodeObservability = {
  name: 'drop-unused-node-observability',
  setup(build) {
    build.onResolve({ filter: /^\.\/(?:observability\/)?spansNode(?:\.js)?$/ }, async args => {
      if (!/[/\\]salesforcedx-vscode-services[/\\](?:out[/\\])?src[/\\]/.test(args.importer)) return;
      const resolved = await build.resolve(join(args.resolveDir, args.path), {
        kind: args.kind,
        resolveDir: args.resolveDir
      });
      return { ...resolved, sideEffects: false };
    });
  }
};

// Plugin to transform jszip's nodestream check to always return true
const jszipNodestreamTransformPlugin = () => ({
  name: 'jszip-nodestream-transform',
  setup(build) {
    build.onLoad({ filter: /\.js$/ }, async args => {
      const originalContents = await fs.promises.readFile(args.path, 'utf8');

      // Only transform if the file contains the jszip nodestream check pattern
      if (originalContents.includes('nodestream') && args.path.includes('jszip')) {
        return {
          contents: originalContents
            // Remove the checkSupport("nodestream") call and trailing comma
            .replace(/(\w+)\.checkSupport\(['""]nodestream['"]\)\s*,\s*/g, '')
            // Fix the broken readable-stream module (module 16) that tries to export native 'stream'
            // This is the root cause of "o2 is not a constructor" error
            .replace(
              'exports=e("stream")},{stream:void 0}],17:[function(e,t,r',
              'exports={Readable:require("readable-stream").Readable}},{stream:void 0}],17:[function(e,t,r'
            ),
          loader: 'js'
        };
      }
    });
  }
});

export const commonConfigBrowser = {
  mainFields: ['browser', 'module', 'main'],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  // Resolve effect's ESM build so unused submodules (e.g. fast-check via Schema) tree-shake out.
  // Global on purpose: alters resolution for EVERY dep in each browser bundle (ships to web/Web Console).
  // Validated by per-package web e2e specs before going always-on. Do not re-scope to opt-in or delete.
  conditions: ['import', 'module', 'default'],
  external: ['vscode'],
  // TODO: we need a way to turn this off for debugging and local dev
  minify: process.env.DEBUG_BUNDLE !== '1',
  sourcemap: true,
  // keepNames: false, // Disabled to fix "Cannot redefine property: name" error
  resolveExtensions: ['.js', '.ts', '.json'],
  inject: [processInjectPath, bufferGlobalPath],
  logOverride: {
    'unsupported-dynamic-import': 'error'
  },
  define: {
    'process.env.ESBUILD_PLATFORM': "'web'", // use this to intelligently drop node-only code
    'process.env.SF_DISABLE_LOG_FILE': "'true'",
    'process.env.FORCE_MEMFS': "'true'", // Added this line    // Ensure global is available for Node.js modules
    global: 'globalThis'
    // Other global polyfills
  },
  alias: {
    async_hooks: emptyPolyfillsPath,
    module: modulePolyfillPath,
    'node:module': modulePolyfillPath,
    // proper-lockfile and SDR use graceful-fs
    'graceful-fs': fsPolyfillPath,
    // SDR's compute-app source bundling and PAC proxy config are Node-only in web builds.
    'fs/promises': emptyPolyfillsPath,
    fs: fsPolyfillPath,
    'node:fs': fsPolyfillPath,
    'node:fs/promises': fsPolyfillPath,
    jsonwebtoken: 'jsonwebtoken-esm',
    // Redirect jsforce-node to browser-compatible jsforce.  This is important, it won't auth without it but I don't understand why.
    '@jsforce/jsforce-node': 'jsforce/browser',
    '@jsforce/jsforce-node/lib': 'jsforce/browser',
    // Force use of our custom process polyfill instead of esbuild's built-in
    process: processPolyfillPath,
    'node:process': processPolyfillPath,
    // Force all readable-stream imports to use the main one to avoid duplication
    'readable-stream': 'readable-stream',
    events: 'events', // Node.js built-in module polyfills
    'node:path': 'path-browserify',
    'node:http': 'stream-http',
    'node:https': 'https-browserify',
    'node:os': 'os-browserify',
    'node:buffer': 'buffer',
    'node:stream': 'readable-stream',
    'node:stream/consumers': emptyPolyfillsPath,
    'node:stream/promises': emptyPolyfillsPath,
    'readable-stream/promises': emptyPolyfillsPath,
    'node:util': 'util',
    'node:events': 'events',
    'node:v8': emptyPolyfillsPath,
    readline: emptyPolyfillsPath,
    'node:readline': emptyPolyfillsPath,

    'node:url': urlPolyfillPath,
    'node:crypto': 'crypto-browserify',
    'node:querystring': 'querystring-es3',
    'node:assert': 'assert',
    'node:path/posix': 'path-browserify',
    'node:assert/strict': 'assert',
    // Polyfills for jsforce-node dependencies and @salesforce/templates (basic-ftp, pac-proxy-agent)
    // Empty polyfills for modules that can't be polyfilled
    'node:child_process': emptyPolyfillsPath,
    'node:dns': emptyPolyfillsPath,
    'node:net': emptyPolyfillsPath,
    'node:tls': emptyPolyfillsPath,
    net: emptyPolyfillsPath,
    tls: emptyPolyfillsPath,
    dns: emptyPolyfillsPath,
    'node:http2': emptyPolyfillsPath,
    got: emptyPolyfillsPath, // has a lot of very node-focused references in its dependencies.
    // tty is Node.js built-in, provide polyfill with isatty function
    tty: ttyPolyfillPath,
    // Standard Node.js modules (without node: prefix)
    path: 'path-browserify',
    os: 'os-browserify',
    buffer: 'buffer',
    stream: 'readable-stream',
    util: 'util',
    url: urlPolyfillPath,
    crypto: 'crypto-browserify',
    http: 'stream-http',
    https: 'https-browserify',
    querystring: 'querystring-es3',
    assert: 'assert',
    zlib: 'browserify-zlib',
    'node:zlib': 'browserify-zlib',
    timers: 'timers-browserify',
    'node:timers': 'timers-browserify',
    'node:string_decoder': 'string_decoder'
  },
  plugins: [
    dropUnusedNodeObservability,
    jszipNodestreamTransformPlugin(),
    nodeModulesPolyfillPlugin({
      modules: {
        // Empty polyfills for modules that can't be polyfilled
        child_process: 'empty',
        dns: 'empty',
        net: 'empty',
        tls: 'empty',
        http2: 'empty',
        readline: 'empty',
        v8: 'empty'
      },
      globals: {
        process: false,
        Buffer: false
      }
    })
  ]
};
