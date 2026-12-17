import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as TestClock from 'effect/testing/TestClock';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { forgetDocumentSnapshot, snapshotDocument } from '../../src/documentSnapshot';
import { getLanguageModelCache } from '../../src/languageModelCache';

const uri = 'file:///page';
const parse = (document: TextDocument) => Effect.sync(() => ({ text: document.getText() }));

it('parses the queued revision after an in-place edit and caches the new revision separately', () =>
  Effect.gen(function* () {
    const cache = yield* getLanguageModelCache(parse);
    const document = TextDocument.create(uri, 'html', 1, 'original');
    const pending = cache.get(snapshotDocument(document));
    TextDocument.update(document, [{ text: 'edited' }], 2);

    expect(yield* pending).toEqual({ text: 'original' });
    const edited = yield* cache.get(snapshotDocument(document));
    expect(edited).toEqual({ text: 'edited' });
    expect(yield* cache.get(snapshotDocument(document))).toBe(edited);
  }).pipe(Effect.scoped, Effect.runPromise));

it('keeps queued lookups from repopulating a closed document or affecting a reopened one', () =>
  Effect.gen(function* () {
    const cache = yield* getLanguageModelCache(parse);
    const document = TextDocument.create(uri, 'html', 1, 'first');
    const other = snapshotDocument(TextDocument.create(`${uri}2`, 'html', 1, 'other'));
    yield* cache.get(snapshotDocument(document));
    TextDocument.update(document, [{ text: 'second' }], 2);
    const pending = cache.get(snapshotDocument(document));
    const otherModel = yield* cache.get(other);

    forgetDocumentSnapshot(document);
    yield* cache.onDocumentRemoved(document);
    const closedModel = yield* pending;
    expect(closedModel).toEqual({ text: 'second' });
    expect(yield* pending).not.toBe(closedModel);
    const reopened = snapshotDocument(TextDocument.create(uri, 'html', 2, 'reopened'));
    expect(yield* cache.get(reopened)).toEqual({ text: 'reopened' });
    expect(yield* cache.get(other)).toBe(otherModel);
  }).pipe(Effect.scoped, Effect.runPromise));

it('keeps ten entries and evicts the least recently used one on overflow', () =>
  Effect.gen(function* () {
    const cache = yield* getLanguageModelCache(parse);
    const documents = Array.from({ length: 11 }, (_, index) => TextDocument.create(`${uri}${index}`, 'html', 1, ''));
    const models = yield* Effect.forEach(documents.slice(0, 10).map(snapshotDocument), cache.get);

    TextDocument.update(documents[9], [{ text: 'edited' }], 2);
    yield* cache.get(snapshotDocument(documents[9]));
    expect(yield* cache.get(snapshotDocument(documents[0]))).toBe(models[0]);
    yield* cache.get(snapshotDocument(documents[10]));
    expect(yield* cache.get(snapshotDocument(documents[0]))).toBe(models[0]);
    expect(yield* cache.get(snapshotDocument(documents[1]))).not.toBe(models[1]);
  }).pipe(Effect.scoped, Effect.runPromise));

it('expires 60 seconds after parsing even if accessed shortly before expiry', () =>
  Effect.gen(function* () {
    const cache = yield* getLanguageModelCache(parse);
    const document = snapshotDocument(TextDocument.create(uri, 'html', 1, 'original'));
    const original = yield* cache.get(document);
    yield* TestClock.adjust(Duration.seconds(59));
    expect(yield* cache.get(document)).toBe(original);
    yield* TestClock.adjust(Duration.seconds(1));
    expect(yield* cache.get(document)).not.toBe(original);
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise));
