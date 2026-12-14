/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { TestResult } from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as vscode from 'vscode';
import { FAIL_RESULT, PASS_RESULT, SKIP_RESULT } from '../constants';
import { nls } from '../messages';
import { getTestName, isClass, isMethod, isSuite } from './testItemUtils';

/**
 * Parses a stack trace string and returns a Location if the class and line number can be determined
 */
export const parseStackTrace = (
  stackTrace: string,
  classItems: Map<string, vscode.TestItem>
): vscode.Location | undefined => {
  // Try to parse line number from stack trace
  const lineMatch = stackTrace.match(/line (\d+)/);
  if (lineMatch) {
    const lineNumber = parseInt(lineMatch[1], 10) - 1; // Convert to 0-based
    // Try to find the file from the stack trace
    const fileMatch = stackTrace.match(/((?:[^.\n]+\.)*[^.\n]+)\.([^.\n]+):/);

    if (fileMatch) {
      const fullClassName = fileMatch[1]; // e.g., "namespace.MyTestClass" or "MyTestClass"

      const items = Array.from(classItems.values());
      // Try to find the class item by matching the full class name (with namespace);
      // if not found, fall back to matching just the last part (class name without namespace).
      // This handles cases where the classItems map only has the class name without namespace.
      const classNameWithoutNamespace = fullClassName.includes('.') ? fullClassName.split('.').pop() : undefined;
      const classItem =
        items.find(item => item.label === fullClassName) ??
        (classNameWithoutNamespace ? items.find(item => item.label === classNameWithoutNamespace) : undefined);

      if (classItem?.uri) {
        return new vscode.Location(classItem.uri, new vscode.Range(lineNumber, 0, lineNumber, 0));
      }
    }
  }
  return undefined;
};

/**
 * Updates test run results in the Test Explorer UI
 */
export const updateTestRunResults = (params: {
  result: TestResult;
  run: vscode.TestRun;
  testsToRun: vscode.TestItem[];
  methodItems: Map<string, vscode.TestItem>;
  classItems: Map<string, vscode.TestItem>;
  humanOutput?: string;
  showTextOutput?: boolean;
  provisional?: boolean;
}): void => {
  const {
    result,
    run,
    testsToRun,
    methodItems,
    classItems,
    humanOutput,
    showTextOutput = true,
    provisional = false
  } = params;
  if (showTextOutput && humanOutput) {
    // Split by lines and add each line separately with \r\n to ensure newlines are preserved
    // This is important for table formatting in VS Code's Test Results panel
    const lines = humanOutput.split('\n');
    lines.forEach(line => run.appendOutput(`${line}\r\n`));
  } else if (showTextOutput && !provisional) {
    // Fall back to the summary if formatting produced no output.
    run.appendOutput(
      `Test execution completed. Tests ran: ${result.summary.testsRan ?? 0}, Passed: ${result.summary.passing ?? 0}, Failed: ${result.summary.failing ?? 0}\r\n`
    );
  }

  // Recursively collect all method items under suites/classes as [testName, item] pairs
  const collectMethods = (item: vscode.TestItem): (readonly [string, vscode.TestItem])[] =>
    isMethod(item.id)
      ? [[getTestName(item), item] as const]
      : [...item.children].flatMap(([, child]) => collectMethods(child));

  // Build a map of test names to test items from all available items so we can match results even
  // if the suite wasn't expanded. testsToRun entries come last so they win over methodItems on
  // duplicate keys (preserving the original insertion order's precedence).
  const testMap = new Map<string, vscode.TestItem>([
    ...[...methodItems.values()].map(methodItem => [getTestName(methodItem), methodItem] as const),
    ...testsToRun.flatMap(collectMethods)
  ]);

  // Track results per class for proper aggregation
  const classResults = new Map<
    string,
    { passed: number; failed: number; skipped: number; duration: number; messages: vscode.TestMessage[] }
  >();

  // Update results from TestResult
  result.tests.forEach(testResult => {
    const { name, namespacePrefix } = testResult.apexClass;
    const apexClassName = namespacePrefix ? `${namespacePrefix}.${name}` : name;
    const fullTestName = testResult.methodName ? `${apexClassName}.${testResult.methodName}` : apexClassName;

    const testItem = testResult.methodName === undefined ? classItems.get(apexClassName) : testMap.get(fullTestName);
    if (testItem) {
      const outcomeStr = testResult.outcome.toString();
      const runTime = testResult.runTime ?? 0;

      // VS Code cannot downgrade a terminal failure to passed or replace its messages.
      // Keep provisional failures/skips running until the authoritative result arrives.
      if (provisional && outcomeStr !== PASS_RESULT) {
        run.started(testItem);
        return;
      }

      // Track results per class for aggregation
      if (!classResults.has(apexClassName)) {
        classResults.set(apexClassName, { passed: 0, failed: 0, skipped: 0, duration: 0, messages: [] });
      }
      const classResult = classResults.get(apexClassName)!;

      if (outcomeStr === PASS_RESULT) {
        run.passed(testItem, runTime);
        classResult.passed++;
        classResult.duration += runTime;
      } else if (outcomeStr === FAIL_RESULT || outcomeStr === 'CompileFail') {
        // Format the error message with both message and stack trace
        const errorMessage = testResult.message ?? '';
        const stackTrace = testResult.stackTrace ?? '';
        const fullMessage =
          errorMessage && stackTrace
            ? `${errorMessage}\n\n${stackTrace}`
            : errorMessage || stackTrace || nls.localize('apex_test_failed_no_details_message');

        const message = new vscode.TestMessage(fullMessage);

        // Set location for clickable link - this makes the stack trace line clickable in the Test Results panel
        // When you click on a failed test, the location appears as a clickable link
        if (stackTrace) {
          const location = parseStackTrace(stackTrace, classItems);
          if (location) {
            message.location = location;
          }
        }

        run.failed(testItem, message, runTime);
        if (testResult.methodName === undefined) classResult.messages.push(message);
        classResult.failed++;
        classResult.duration += runTime;
      } else if (outcomeStr === SKIP_RESULT) {
        run.skipped(testItem);
        classResult.skipped++;
      }
    } else {
      // Test result doesn't match any known test item
      // This can happen if the test was run as part of a suite but isn't in our tree
      Effect.runSync(
        Effect.logDebug(`Test result for ${fullTestName} doesn't match any test item`, { availableItems: testMap.size })
      );
    }
  });

  // A partial snapshot cannot determine a selected class/suite's aggregate outcome.
  if (provisional) return;

  // Aggregate totals across all classes for parent items (suites, classes)
  const totals = Array.from(classResults.values()).reduce(
    (acc, classResult) => ({
      passed: acc.passed + classResult.passed,
      failed: acc.failed + classResult.failed,
      skipped: acc.skipped + classResult.skipped,
      duration: acc.duration + classResult.duration
    }),
    { passed: 0, failed: 0, skipped: 0, duration: 0 }
  );

  // Helper to update all class items under a suite with their aggregate results
  const updateClassItemsUnderSuite = (suiteItem: vscode.TestItem): void => {
    [...suiteItem.children]
      .flatMap(([, classItem]) => {
        const classResult = classResults.get(classItem.label);
        return classResult ? [[classItem, classResult] as const] : [];
      })
      .forEach(([classItem, classResult]) => {
        if (classResult.failed > 0) {
          run.failed(
            classItem,
            classResult.messages.length > 0
              ? classResult.messages
              : new vscode.TestMessage(nls.localize('apex_test_aggregate_failed_message', String(classResult.failed))),
            classResult.duration
          );
        } else if (classResult.passed > 0) {
          run.passed(classItem, classResult.duration);
        } else if (classResult.skipped > 0) {
          run.skipped(classItem);
        }
      });
  };

  // Update parent items (suites, classes) that were originally selected
  // This ensures the checkmark appears on the suite/class, not just the methods
  testsToRun.forEach(test => {
    if (isSuite(test.id)) {
      // For suites, aggregate results only for classes that belong to THIS suite
      const suiteChildren: vscode.TestItem[] = [];
      test.children.forEach(child => suiteChildren.push(child));

      const suiteTotals = suiteChildren.reduce(
        (acc, child) => {
          // Try matching by label directly (e.g., "Class1"); if not found, try matching with
          // namespace prefix (className ends with .child.label, e.g. "namespace.Class1" -> "Class1").
          const childResult =
            classResults.get(child.label) ??
            Array.from(classResults).find(
              ([className]) => className === child.label || className.endsWith(`.${child.label}`)
            )?.[1];

          return childResult
            ? {
                passed: acc.passed + childResult.passed,
                failed: acc.failed + childResult.failed,
                skipped: acc.skipped + childResult.skipped,
                duration: acc.duration + childResult.duration
              }
            : acc;
        },
        { passed: 0, failed: 0, skipped: 0, duration: 0 }
      );

      // Mark the suite based on its own aggregate results
      if (suiteTotals.failed > 0) {
        run.failed(
          test,
          new vscode.TestMessage(nls.localize('apex_test_aggregate_failed_message', String(suiteTotals.failed))),
          suiteTotals.duration
        );
      } else if (suiteTotals.passed > 0) {
        run.passed(test, suiteTotals.duration);
      } else if (suiteTotals.skipped > 0) {
        run.skipped(test);
      }
      // Recursively update class items under the suite
      updateClassItemsUnderSuite(test);
    } else if (isClass(test.id)) {
      // For classes, update based on aggregate results for that class
      const className = getTestName(test);
      const classResult = classResults.get(className);

      if (classResult) {
        if (classResult.failed > 0) {
          run.failed(
            test,
            classResult.messages.length > 0
              ? classResult.messages
              : new vscode.TestMessage(nls.localize('apex_test_aggregate_failed_message', String(classResult.failed))),
            classResult.duration
          );
        } else if (classResult.passed > 0) {
          run.passed(test, classResult.duration);
        } else if (classResult.skipped > 0) {
          run.skipped(test);
        }
      } else {
        // Fallback to total results if class-specific results aren't available
        if (totals.failed > 0) {
          run.failed(
            test,
            new vscode.TestMessage(nls.localize('apex_test_aggregate_failed_message', String(totals.failed))),
            totals.duration
          );
        } else if (totals.passed > 0) {
          run.passed(test, totals.duration);
        } else if (totals.skipped > 0) {
          run.skipped(test);
        }
      }
    }
  });
};
