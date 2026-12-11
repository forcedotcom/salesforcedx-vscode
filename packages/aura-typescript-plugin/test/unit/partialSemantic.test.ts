/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  controllerFile,
  controllerText,
  declarations,
  declarationsFile,
  display,
  helperFile,
  makeSession
} from '../sessionHarness.js';

const helper = `({
  /** Original helper documentation. */
  save: function(value) { return value; }
});`;
const snapshots = (text: string | undefined = helper) => [
  { fileName: declarationsFile, text: declarations, version: '1' },
  ...(text === undefined ? [] : [{ fileName: helperFile, text, version: text }])
];
const position = controllerText.indexOf('helper.save') + 8;
const hover = (session: ReturnType<typeof makeSession>, file = controllerFile) =>
  session.service.getQuickInfoAtPosition(file, position);

it.each([controllerFile, `^${controllerFile}`])(
  'cannot recover unreadable siblings from filename normalization alone (%s)',
  file => {
    const session = makeSession({ partialSemantic: true, controllerFileName: file });
    try {
      expect(display(hover(session, file))).toBe('any');
    } finally {
      session.close();
    }
  }
);

it.each([controllerFile, `^${controllerFile}`])('infers cold helper methods with unavailable native FS (%s)', file => {
  const session = makeSession({
    partialSemantic: true,
    controllerFileName: file,
    config: { auraFileSnapshots: snapshots() }
  });
  try {
    expect(display(hover(session, file))).toContain('(property) save: (value: any) => any');
    expect(
      hover(session, file)
        ?.documentation?.map(part => part.text)
        .join('')
    ).toBe('Original helper documentation.');
    expect(session.project.getCompilerOptions().noResolve).toBe(true);
    const component = display(session.service.getQuickInfoAtPosition(file, controllerText.indexOf('component,') + 3));
    expect(component).toContain('Aura.Component');
    expect(component).not.toContain('.__aura_typescript_');
  } finally {
    session.close();
  }
});

it('converts supplied helper offsets through the native definition protocol without opening the helper', () => {
  const session = makeSession({ partialSemantic: true, config: { auraFileSnapshots: snapshots() } });
  try {
    expect(display(hover(session))).toContain('save');
    expect(session.request('definitionAndBoundSpan', { file: controllerFile, line: 6, offset: 14 })).toMatchObject({
      definitions: [{ file: helperFile, start: { line: 3, offset: 3 }, end: { line: 3, offset: 7 } }]
    });
    expect(session.project.projectService.getScriptInfo(helperFile)?.isScriptOpen()).not.toBe(true);
  } finally {
    session.close();
  }
});

it('replaces and removes fallback helper contents without editing the controller', () => {
  const session = makeSession({ partialSemantic: true, config: { auraFileSnapshots: snapshots() } });
  try {
    expect(display(hover(session))).toContain('save');
    session.configure({
      auraFileSnapshots: snapshots(
        helper.replace('function(value)', 'function(value, count)').replace('Original', 'Updated')
      )
    });
    expect(display(hover(session))).toContain('count: any');
    expect(
      hover(session)
        ?.documentation?.map(part => part.text)
        .join('')
    ).toBe('Updated helper documentation.');
    session.configure({ auraFileSnapshots: snapshots().filter(snapshot => snapshot.fileName !== helperFile) });
    expect(display(hover(session))).not.toContain('count: any');
    expect(hover(session)?.documentation ?? []).toEqual([]);
    session.configure({ auraFileSnapshots: snapshots() });
    expect(display(hover(session))).toContain('save');
    session.configure({ roots: [] });
    expect(display(hover(session))).toBe('any');
  } finally {
    session.close();
  }
});

it('prefers native dirty helper buffers over fallback contents', () => {
  const session = makeSession({ partialSemantic: true, config: { auraFileSnapshots: snapshots() } });
  try {
    expect(display(hover(session))).toContain('save');
    session.open(helperFile, helper.replace('function(value)', 'function(value, nativeDirty)'));
    expect(display(hover(session))).toContain('nativeDirty: any');
  } finally {
    session.close();
  }
});

it('still supplies helper contents after a failed native read creates an empty closed ScriptInfo', () => {
  const file = `^${controllerFile}`;
  const nativeHelper = `^${helperFile}`;
  const session = makeSession({
    partialSemantic: true,
    controllerFileName: file,
    config: { auraFileSnapshots: snapshots() }
  });
  try {
    expect(session.project.getScriptSnapshot(nativeHelper)?.getLength()).toBe(0);
    expect(session.project.projectService.getScriptInfo(nativeHelper)?.isScriptOpen()).toBe(false);
    expect(display(hover(session, file))).toContain('(property) save: (value: any) => any');
  } finally {
    session.close();
  }
});

it('does not resurrect fallback methods over a genuinely empty native helper file', () => {
  const session = makeSession({
    partialSemantic: true,
    readableFiles: [helperFile],
    files: new Map([[helperFile, '']]),
    config: { auraFileSnapshots: snapshots() }
  });
  try {
    expect(display(hover(session))).toBe('any');
  } finally {
    session.close();
  }
});

it('disables the fallback for malformed snapshot payloads', () => {
  const session = makeSession({ partialSemantic: true, config: { auraFileSnapshots: snapshots() } });
  try {
    expect(display(hover(session))).toContain('save');
    session.configure({ auraFileSnapshots: [{ fileName: helperFile, text: 42 }] });
    expect(display(hover(session))).toBe('any');
  } finally {
    session.close();
  }
});
