/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import { isSpanValidForProductionTelemetry } from 'salesforcedx-vscode-services/out/src/observability/spanUtils';
import * as vscode from 'vscode';
import { rewriteNamespaceLens } from '../../src/namespaceLensRewriter';
import { createRecordingRuntimeMock, type RecordedSpan } from './testUtils/recordingTracer';

vi.mock('../../src/services/runtime', () => ({
  getRuntime: () => ({ runFork: () => undefined })
}));

describe('rewriteNamespaceLens Unit Tests', () => {
  const createMockCodeLens = (title: string, args?: string[]): vscode.CodeLens => ({
    range: new vscode.Range(0, 0, 0, 10),
    isResolved: true,
    command: {
      title,
      command: 'test.command',
      arguments: args
    }
  });

  describe('production telemetry', () => {
    it.each([
      { title: 'Run Test', namespaceFromProject: 'MyNamespace' },
      { title: 'Debug Test', namespaceFromProject: 'MyNamespace' },
      { title: 'Run All Tests', namespaceFromProject: 'MyNamespace' },
      { title: 'Debug All Tests', namespaceFromProject: 'MyNamespace' },
      { title: 'Run Test', namespaceFromProject: 'MyNamespace', namespaceFromOrg: 'MyNamespace' },
      { title: 'Run Test' },
      { title: '' },
      { title: 'Other Command', namespaceFromProject: 'MyNamespace' }
    ])('excludes per-lens spans for %j but retains command telemetry', options => {
      const spans: RecordedSpan[] = [];
      const runtime = createRecordingRuntimeMock(() => spans).getRuntime();
      const rewriter = rewriteNamespaceLens(options.namespaceFromOrg)(options.namespaceFromProject);

      // CodeLens rendering runs without a parent span, so each lens would otherwise export.
      runtime.runSync(rewriter(createMockCodeLens(options.title, ['MyNamespace.MyClass.testMethod'])));
      runtime.runSync(
        rewriter(createMockCodeLens(options.title)).pipe(
          Effect.withSpan('sf.apex.test.method.run', { attributes: { command: 'sf.apex.test.method.run' } })
        )
      );

      const lensSpans = spans.filter(span => span.name === 'apex.rewriteNamespaceLens');
      expect(lensSpans).toHaveLength(2);
      lensSpans.forEach(span => {
        expect(span.ended).toBe(true);
        expect(span.attributes.get('telemetryIgnore')).toBe(true);
      });
      // The production filter only reads attributes and parentSpanContext. Treat every recorded
      // span as top-level to prove exclusion does not depend on having a parent.
      expect(
        spans
          .filter(span =>
            isSpanValidForProductionTelemetry({
              attributes: Object.fromEntries(span.attributes),
              parentSpanContext: undefined
            } as Parameters<typeof isSpanValidForProductionTelemetry>[0])
          )
          .map(span => span.name)
      ).toEqual(['sf.apex.test.method.run']);
    });
  });

  describe('when the org has a namespace set in it', () => {
    it('should return lens unchanged', () => {
      const lens = createMockCodeLens('Run Test', ['MyNamespace.MyClass.testMethod']);
      const rewriter = rewriteNamespaceLens('MyNamespace')('MyNamespace');
      const result = Effect.runSync(rewriter(lens));

      expect(result).toBe(lens);
      expect(result.command?.arguments).toEqual(['MyNamespace.MyClass.testMethod']);
    });

    it('should return lens with no project namespace', () => {
      const lens = createMockCodeLens('Run Test', ['MyNamespace.MyClass.testMethod']);
      const rewriter = rewriteNamespaceLens('MyNamespace')();
      const result = Effect.runSync(rewriter(lens));

      expect(result).toBe(lens);
      expect(result.command?.arguments).toEqual(['MyNamespace.MyClass.testMethod']);
    });

    it('should not rewrite arguments with different namespace than project namespace', () => {
      const lens = createMockCodeLens('Run Test', ['OtherNamespace.MyClass.testMethod']);
      const rewriter = rewriteNamespaceLens()('MyNamespace');

      const result = Effect.runSync(rewriter(lens));

      expect(result.command?.arguments).toEqual(['OtherNamespace.MyClass.testMethod']);
    });
  });

  describe('when lens has no command or title', () => {
    it('should return lens unchanged when command is undefined', () => {
      const lens: vscode.CodeLens = {
        range: new vscode.Range(0, 0, 0, 10),
        isResolved: true
      };
      const rewriter = rewriteNamespaceLens()();

      const result = Effect.runSync(rewriter(lens));

      expect(result).toBe(lens);
    });

    it('should return lens unchanged when title is empty string', () => {
      const lens: vscode.CodeLens = {
        range: new vscode.Range(0, 0, 0, 10),
        isResolved: true,
        command: {
          title: '',
          command: 'test.command'
        }
      };
      const rewriter = rewriteNamespaceLens()();

      const result = Effect.runSync(rewriter(lens));

      expect(result).toBe(lens);
    });

    it('should return lens unchanged when namespaceFromProject is undefined', () => {
      const lens = createMockCodeLens('Run Test', ['MyNamespace.MyClass.testMethod']);
      const rewriter = rewriteNamespaceLens()();

      const result = Effect.runSync(rewriter(lens));

      expect(result).toBe(lens);
      expect(result.command?.arguments).toEqual(['MyNamespace.MyClass.testMethod']);
    });
  });

  describe('single test scenarios', () => {
    const singleTestTitles = ['Run Test', 'Debug Test'];
    const rewriter = rewriteNamespaceLens()('MyNamespace');

    singleTestTitles.forEach(title => {
      describe(`with title "${title}"`, () => {
        it('should rewrite namespace.class.method to class.method', () => {
          const lens = createMockCodeLens(title, ['MyNamespace.MyClass.testMethod']);

          const result = Effect.runSync(rewriter(lens));

          expect(result.command?.arguments).toEqual(['MyClass.testMethod']);
        });

        it('should handle multiple arguments', () => {
          const lens = createMockCodeLens(title, [
            'MyNamespace.MyClass.testMethod1',
            'MyNamespace.AnotherClass.testMethod2'
          ]);

          const result = Effect.runSync(rewriter(lens));

          expect(result.command?.arguments).toEqual(['MyClass.testMethod1', 'AnotherClass.testMethod2']);
        });

        it('should not modify arguments that do not match pattern', () => {
          const lens = createMockCodeLens(title, [
            'MyClass.testMethod', // no namespace
            'MyNamespace.MyClass', // only namespace.class, no method (insufficient segments for single test)
            'SomeOtherArg'
          ]);

          const result = Effect.runSync(rewriter(lens));
          expect(result.command?.arguments).toEqual(['MyClass.testMethod', 'MyNamespace.MyClass', 'SomeOtherArg']);
        });

        it('should handle empty arguments array', () => {
          const lens = createMockCodeLens(title, []);
          const result = Effect.runSync(rewriter(lens));
          expect(result.command?.arguments).toEqual([]);
        });

        it('should handle undefined arguments', () => {
          const lens = createMockCodeLens(title);
          const result = Effect.runSync(rewriter(lens));
          expect(result.command?.arguments).toBeUndefined();
        });
      });
    });
  });

  describe('all tests scenarios', () => {
    const allTestTitles = ['Run All Tests', 'Debug All Tests'];
    const rewriter = rewriteNamespaceLens()('MyNamespace');

    allTestTitles.forEach(title => {
      describe(`with title "${title}"`, () => {
        it('should rewrite namespace.class to class', () => {
          const lens = createMockCodeLens(title, ['MyNamespace.MyClass']);

          const result = Effect.runSync(rewriter(lens));

          expect(result.command?.arguments).toEqual(['MyClass']);
        });

        it('should handle multiple arguments', () => {
          const lens = createMockCodeLens(title, ['MyNamespace.MyClass', 'MyNamespace.AnotherClass']);

          const result = Effect.runSync(rewriter(lens));

          expect(result.command?.arguments).toEqual(['MyClass', 'AnotherClass']);
        });

        it('should not modify arguments that do not match pattern', () => {
          const lens = createMockCodeLens(title, [
            'MyClass', // no namespace
            'SomeOtherArg'
          ]);

          const result = Effect.runSync(rewriter(lens));

          expect(result.command?.arguments).toEqual(['MyClass', 'SomeOtherArg']);
        });

        it('should handle empty arguments array', () => {
          const lens = createMockCodeLens(title, []);

          const result = Effect.runSync(rewriter(lens));

          expect(result.command?.arguments).toEqual([]);
        });

        it('should handle undefined arguments', () => {
          const lens = createMockCodeLens(title);

          const result = Effect.runSync(rewriter(lens));

          expect(result.command?.arguments).toBeUndefined();
        });
      });
    });
  });

  describe('other', () => {
    it('should not modify lens with unrecognized title', () => {
      const lens = createMockCodeLens('Some Other Command', ['MyNamespace.MyClass.testMethod']);
      const rewriter = rewriteNamespaceLens()('MyNamespace');

      const result = Effect.runSync(rewriter(lens));

      expect(result.command?.arguments).toEqual(['MyNamespace.MyClass.testMethod']);
    });

    it('should preserve original lens properties', () => {
      const originalRange = new vscode.Range(1, 5, 2, 10);
      const lens: vscode.CodeLens = {
        range: originalRange,
        isResolved: true,
        command: {
          title: 'Run Test',
          command: 'test.command',
          arguments: ['MyNamespace.MyClass.testMethod']
        }
      };
      const rewriter = rewriteNamespaceLens()('MyNamespace');

      const result = Effect.runSync(rewriter(lens));

      expect(result.range).toBe(originalRange);
      expect(result.command?.title).toBe('Run Test');
      expect(result.command?.command).toBe('test.command');
      expect(result.command?.arguments).toEqual(['MyClass.testMethod']);
    });

    it('should handle mixed matching and non-matching arguments', () => {
      const lens = createMockCodeLens('Run Test', [
        'MyNamespace.TestClass.testMethod', // should be rewritten
        'OtherNamespace.TestClass.testMethod', // should not be rewritten
        'TestClass.testMethod' // should not be rewritten
      ]);
      const rewriter = rewriteNamespaceLens()('MyNamespace');

      const result = Effect.runSync(rewriter(lens));

      expect(result.command?.arguments).toEqual([
        'TestClass.testMethod',
        'OtherNamespace.TestClass.testMethod',
        'TestClass.testMethod'
      ]);
    });

    it('should handle different namespace names', () => {
      const lens = createMockCodeLens('Run Test', ['VeryDeepNamespace.MyClass.testMethod']);
      const rewriter = rewriteNamespaceLens()('VeryDeepNamespace');

      const result = Effect.runSync(rewriter(lens));

      expect(result.command?.arguments).toEqual(['MyClass.testMethod']);
    });

    it('should work with both single and all test commands in sequence', () => {
      const singleTestLens = createMockCodeLens('Run Test', ['MyNamespace.TestClass.testMethod']);
      const allTestsLens = createMockCodeLens('Run All Tests', ['MyNamespace.TestClass']);
      const rewriter = rewriteNamespaceLens()('MyNamespace');

      const singleResult = Effect.runSync(rewriter(singleTestLens));
      const allResult = Effect.runSync(rewriter(allTestsLens));

      expect(singleResult.command?.arguments).toEqual(['TestClass.testMethod']);
      expect(allResult.command?.arguments).toEqual(['TestClass']);
    });
  });
});
