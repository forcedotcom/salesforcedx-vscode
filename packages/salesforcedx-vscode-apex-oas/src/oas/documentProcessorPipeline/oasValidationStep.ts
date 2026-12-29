/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Document, type ISpectralDiagnostic, Spectral } from '@stoplight/spectral-core';
import { Yaml as SpectralYaml } from '@stoplight/spectral-parsers';
import * as Effect from 'effect/Effect';
import * as Yaml from 'effect/encoding/Yaml';
import * as Result from 'effect/Result';
import * as vscode from 'vscode';
import { SpectralRunFailed } from '../../errors';
import ruleset from './ruleset.spectral';

const mapSeverity = (severity: number): vscode.DiagnosticSeverity => {
  switch (severity) {
    case 0:
      return vscode.DiagnosticSeverity.Error; // Spectral severity 0 = Error
    case 1:
      return vscode.DiagnosticSeverity.Warning; // Spectral severity 1 = Warning
    case 2:
      return vscode.DiagnosticSeverity.Information; // Spectral severity 2 = Info
    case 3:
      return vscode.DiagnosticSeverity.Hint; // Spectral severity 3 = Hint
    default:
      return vscode.DiagnosticSeverity.Information;
  }
};

const resultToDiagnostic = (result: ISpectralDiagnostic): vscode.Diagnostic =>
  new vscode.Diagnostic(
    new vscode.Range(
      result.range.start.line,
      result.range.start.character,
      result.range.end.line,
      result.range.end.character
    ),
    result.message,
    mapSeverity(result.severity)
  );

export const validateOasYaml = Effect.fn('ApexOas.Process.oasValidation')(function* (yaml: string) {
  const parsed = Yaml.parse(yaml);
  if (Result.isFailure(parsed)) {
    return [
      new vscode.Diagnostic(new vscode.Range(0, 0, 0, 0), parsed.failure.message, vscode.DiagnosticSeverity.Error)
    ];
  }

  const spectral = new Spectral();
  spectral.setRuleset(ruleset);
  return yield* Effect.tryPromise({
    try: () =>
      spectral.run(
        new Document(yaml, {
          ...SpectralYaml,
          // Retain the original source ranges; Effect supplies the values and syntax errors.
          parse: input => ({ ...SpectralYaml.parse(input), data: parsed.success, diagnostics: [] })
        })
      ),
    catch: cause => new SpectralRunFailed({ cause })
  }).pipe(Effect.map(results => results.map(resultToDiagnostic)));
});
