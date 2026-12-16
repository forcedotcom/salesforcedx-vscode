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

type Totals = { passed: number; failed: number; skipped: number; duration: number };
type ClassResult = Totals & { messages: vscode.TestMessage[] };

const sumResults = (results: readonly Totals[]) =>
  results.reduce(
    (total, result) => ({
      passed: total.passed + result.passed,
      failed: total.failed + result.failed,
      skipped: total.skipped + result.skipped,
      duration: total.duration + result.duration
    }),
    { passed: 0, failed: 0, skipped: 0, duration: 0 }
  );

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
  provisional?: boolean;
}): void => {
  const { run, testsToRun, methodItems, classItems, humanOutput, provisional = false } = params;
  humanOutput?.split(/\r?\n/).forEach(line => run.appendOutput(`${line}\r\n`));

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
  const classResults = new Map<string, ClassResult>();

  // Update results from TestResult
  params.result.tests.forEach(testResult => {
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

  const applyAggregate = (item: vscode.TestItem, result: Totals, messages?: vscode.TestMessage[]) => {
    if (result.failed > 0) {
      run.failed(
        item,
        messages?.length
          ? messages
          : new vscode.TestMessage(nls.localize('apex_test_aggregate_failed_message', String(result.failed))),
        result.duration
      );
    } else if (result.passed > 0) {
      run.passed(item, result.duration);
    } else if (result.skipped > 0) {
      run.skipped(item);
    }
  };

  const totals = sumResults([...classResults.values()]);
  testsToRun.forEach(test => {
    if (isSuite(test.id)) {
      const children = [...test.children].map(([, child]) => child);
      const results = children.flatMap(child => {
        const result =
          classResults.get(child.label) ?? [...classResults].find(([name]) => name.endsWith(`.${child.label}`))?.[1];
        return result ? [result] : [];
      });
      applyAggregate(test, sumResults(results));
      children.forEach(child => {
        const result = classResults.get(child.label);
        if (result) applyAggregate(child, result, result.messages);
      });
    } else if (isClass(test.id)) {
      const result = classResults.get(getTestName(test));
      applyAggregate(test, result ?? totals, result?.messages);
    }
  });
};
