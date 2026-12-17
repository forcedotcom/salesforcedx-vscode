import * as Equal from 'effect/Equal';
import { TextDocument } from 'vscode-languageserver-textdocument';

export type DocumentSnapshot = TextDocument & { readonly liveDocument: TextDocument };

const snapshots = new WeakMap<TextDocument, DocumentSnapshot>();

// TextDocuments mutates a document on edit and creates a new object on reopen.
export const snapshotDocument = (liveDocument: TextDocument): DocumentSnapshot => {
  const { uri, languageId, version } = liveDocument;
  const cached = snapshots.get(liveDocument);
  if (cached?.version === version) {
    return cached;
  }

  const snapshot = Equal.byReferenceUnsafe(
    Object.assign(TextDocument.create(uri, languageId, version, liveDocument.getText()), { liveDocument })
  );
  snapshots.set(liveDocument, snapshot);
  return snapshot;
};

export const forgetDocumentSnapshot = (liveDocument: TextDocument) => snapshots.delete(liveDocument);

export const isCurrentSnapshot = (snapshot: DocumentSnapshot) =>
  snapshot.liveDocument.version === snapshot.version && snapshots.get(snapshot.liveDocument) === snapshot;
