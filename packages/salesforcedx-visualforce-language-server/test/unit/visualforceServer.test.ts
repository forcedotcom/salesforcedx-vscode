import * as Cache from 'effect/Cache';
import * as Effect from 'effect/Effect';
import { PassThrough } from 'node:stream';
import {
  createConnection,
  createProtocolConnection,
  DidChangeTextDocumentNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  DocumentRangeFormattingRequest,
  DocumentSymbolRequest,
  FormattingOptions,
  InitializedNotification,
  InitializeRequest,
  PublishDiagnosticsNotification,
  type PublishDiagnosticsParams,
  Range,
  ShutdownRequest,
  StreamMessageReader,
  StreamMessageWriter
} from 'vscode-languageserver/node';
import * as formatting from '../../src/modes/formatting';
import { registerVisualforceServer } from '../../src/registerVisualforceServer';

vi.mock(import('effect/Cache'), { spy: true });

const withServer = async (use: (client: ReturnType<typeof createProtocolConnection>) => Promise<void>) => {
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const connection = createConnection(new StreamMessageReader(toServer), new StreamMessageWriter(toClient));
  const client = createProtocolConnection(new StreamMessageReader(toClient), new StreamMessageWriter(toServer));
  registerVisualforceServer(connection);
  client.listen();
  connection.listen();
  try {
    await client.sendRequest(InitializeRequest.type, { processId: null, rootUri: null, capabilities: {} });
    await client.sendNotification(InitializedNotification.type, {});
    try {
      await use(client);
    } finally {
      await client.sendRequest(ShutdownRequest.type);
    }
  } finally {
    client.dispose();
    connection.dispose();
    toServer.destroy();
    toClient.destroy();
  }
};

const uri = 'file:///page';
const open = (client: ReturnType<typeof createProtocolConnection>, text: string) =>
  client.sendNotification(DidOpenTextDocumentNotification.type, {
    textDocument: { uri, text, version: 1, languageId: 'visualforce' }
  });

afterEach(() => {
  vi.restoreAllMocks();
});

it('clears the language model caches before responding to LSP shutdown', async () => {
  const invalidateAll = vi.mocked(Cache.invalidateAll);

  await withServer(async client => {
    await open(client, '<script>const beforeShutdown = 1;</script>');
    const symbols = await client.sendRequest(DocumentSymbolRequest.type, { textDocument: { uri } });
    expect(symbols).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'beforeShutdown' })]));
    expect(invalidateAll).not.toHaveBeenCalled();
  });

  expect(invalidateAll).toHaveBeenCalledTimes(4); // regions, HTML, CSS and embedded JavaScript
  for (const [cache] of invalidateAll.mock.calls) {
    expect(Effect.runSync(Cache.size(cache))).toBe(0);
  }
});

it.each(['edit', 'reopen'])('discards formatting edits after a concurrent %s', async change => {
  const original = '<div><p>Original</p></div>';
  const replacement = '<h1>Replacement</h1>';
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const format = formatting.format;
  const formatRequest = vi.spyOn(formatting, 'format').mockImplementation((...args) =>
    Effect.promise(() => {
      started.resolve();
      return resume.promise;
    }).pipe(
      Effect.tap(() => Effect.sync(() => expect(args[1].getText()).toBe(original))),
      Effect.andThen(format(...args))
    )
  );

  await withServer(async client => {
    await open(client, original);
    const edits = client.sendRequest(DocumentRangeFormattingRequest.type, {
      textDocument: { uri },
      range: Range.create(0, 0, 0, original.length),
      options: FormattingOptions.create(2, true)
    });
    try {
      await Promise.race([started.promise, edits]);
      expect(formatRequest).toHaveBeenCalledOnce();
      if (change === 'edit') {
        await client.sendNotification(DidChangeTextDocumentNotification.type, {
          textDocument: { uri, version: 2 },
          contentChanges: [{ text: replacement }]
        });
      } else {
        await client.sendNotification(DidCloseTextDocumentNotification.type, { textDocument: { uri } });
        await open(client, replacement);
      }
      const symbols = await client.sendRequest(DocumentSymbolRequest.type, { textDocument: { uri } });
      expect(symbols).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'h1' })]));
    } finally {
      resume.resolve();
    }
    expect(await edits).toEqual([]);
  });
});

it('publishes embedded diagnostics for a visualforce document and clears them on close', async () => {
  const published: PublishDiagnosticsParams[] = [];

  await withServer(async client => {
    client.onNotification(PublishDiagnosticsNotification.type, params => {
      published.push(params);
    });
    await open(client, '<style>.broken { colr: red; }</style><script>const broken = ;</script>');

    // Validation is debounced on the server; wait for the publishDiagnostics notification.
    await vi.waitFor(
      () => {
        expect(published.at(-1)?.diagnostics.map(diagnostic => diagnostic.message)).toEqual(
          expect.arrayContaining([expect.stringContaining("Unknown property: 'colr'"), 'Expression expected.'])
        );
      },
      { timeout: 10_000, interval: 50 }
    );

    await client.sendNotification(DidCloseTextDocumentNotification.type, { textDocument: { uri } });

    await vi.waitFor(
      () => {
        expect(published.at(-1)?.diagnostics).toEqual([]);
      },
      { timeout: 10_000, interval: 50 }
    );
  });
});
