/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type {
  DrivableVscodeActionRecord,
  DrivableVscodeFinding,
  DrivableVscodeManifest,
  DrivableVscodeRendererConsoleEntry,
  DrivableVscodeSummary
} from './schemas';
import { redactValue } from '@salesforce/playwright-vscode-ext';
import { getErrorMessage } from '@salesforce/salesforcedx-utils';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Layer from 'effect/Layer';
import * as Path from 'effect/Path';
import { isUndefined } from 'effect/Predicate';
import * as Semaphore from 'effect/Semaphore';
import { DrivableVscodeArtifactError } from './errors';

type ArtifactWrite = { filePath: string; contents: string; append: boolean };
const json = (value: unknown, pretty = false) =>
  `${JSON.stringify(redactValue(value), undefined, pretty ? 2 : undefined)}\n`;
type ArtifactWriter = {
  artifactDir: string;
  screenshotsDir: string;
  writeManifest: (manifest: DrivableVscodeManifest) => Effect.Effect<void, DrivableVscodeArtifactError>;
  appendAction: (action: DrivableVscodeActionRecord) => Effect.Effect<void, DrivableVscodeArtifactError>;
  appendRendererConsole: (
    entry: DrivableVscodeRendererConsoleEntry
  ) => Effect.Effect<void, DrivableVscodeArtifactError>;
  appendFinding: (finding: DrivableVscodeFinding) => Effect.Effect<void, DrivableVscodeArtifactError>;
  finish: (summary: DrivableVscodeSummary) => Effect.Effect<void, DrivableVscodeArtifactError>;
  flush: Effect.Effect<void, DrivableVscodeArtifactError>;
};

const markdownValue = (value: string) => value.replaceAll('\n', ' ');
const findingsMarkdown = (findings: readonly DrivableVscodeFinding[]) =>
  findings.length === 0
    ? '# Findings\n\nNo findings recorded.\n'
    : `# Findings\n\n${findings.map((finding, index) => `## ${index + 1}. ${markdownValue(finding.title)}\n\n- Severity: ${finding.severity}\n- Area: ${markdownValue(finding.area)}\n- Confidence: ${finding.confidence}\n- Expected: ${markdownValue(finding.expected)}\n- Actual: ${markdownValue(finding.actual)}\n- Steps:\n${finding.steps.map((step, stepIndex) => `  ${stepIndex + 1}. ${markdownValue(step)}`).join('\n')}\n${isUndefined(finding.evidence) ? '' : `- Evidence: ${finding.evidence.map(markdownValue).join(', ')}\n`}`).join('\n')}\n`;
const summaryMarkdown = (summary: DrivableVscodeSummary) =>
  `# Drivable VS Code Summary\n\n- Objective: ${markdownValue(summary.objective)}\n- Run ID: ${summary.runId}\n- Status: ${summary.status}\n- Explored: ${summary.exploredCount}\n- Actions: ${summary.actionCount}\n- Observations: ${summary.observationCount}\n- Findings: ${summary.findingCount}\n- Limitations: ${summary.limitations.length === 0 ? 'None' : summary.limitations.map(markdownValue).join('; ')}\n`;

const makeArtifactService = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const create = Effect.fn('ArtifactService.create')(function* (artifactRoot: string, runId: string) {
    const artifactDir = path.join(artifactRoot, runId);
    const screenshotsDir = path.join(artifactDir, 'screenshots');
    yield* fs.makeDirectory(screenshotsDir, { recursive: true }).pipe(
      Effect.mapError(
        cause =>
          new DrivableVscodeArtifactError({
            message: 'Failed to create artifact directory',
            cause: getErrorMessage(cause)
          })
      )
    );
    const semaphore = yield* Semaphore.make(1);
    const findings: DrivableVscodeFinding[] = [];
    const write = Effect.fn('ArtifactService.write')((item: ArtifactWrite) =>
      semaphore.withPermits(1)(
        fs.writeFileString(item.filePath, item.contents, item.append ? { flag: 'a' } : undefined).pipe(
          Effect.mapError(
            cause =>
              new DrivableVscodeArtifactError({
                message: `Failed to write ${item.filePath}`,
                cause: getErrorMessage(cause)
              })
          )
        )
      )
    );
    return {
      artifactDir,
      screenshotsDir,
      writeManifest: (manifest: DrivableVscodeManifest) =>
        write({ filePath: path.join(artifactDir, 'manifest.json'), contents: json(manifest, true), append: false }),
      appendAction: (action: DrivableVscodeActionRecord) =>
        write({ filePath: path.join(artifactDir, 'actions.jsonl'), contents: json(action), append: true }),
      appendRendererConsole: (entry: DrivableVscodeRendererConsoleEntry) =>
        write({ filePath: path.join(artifactDir, 'renderer-console.jsonl'), contents: json(entry), append: true }),
      appendFinding: (finding: DrivableVscodeFinding) =>
        semaphore.withPermits(1)(
          fs.writeFileString(path.join(artifactDir, 'findings.jsonl'), json(finding), { flag: 'a' }).pipe(
            Effect.tap(() => Effect.sync(() => findings.push(finding))),
            Effect.mapError(
              cause =>
                new DrivableVscodeArtifactError({ message: 'Failed to write finding', cause: getErrorMessage(cause) })
            )
          )
        ),
      finish: (summary: DrivableVscodeSummary) =>
        semaphore.withPermits(1)(
          Effect.all(
            [
              fs.writeFileString(path.join(artifactDir, 'findings.json'), json(findings, true)),
              fs.writeFileString(path.join(artifactDir, 'findings.md'), findingsMarkdown(findings)),
              fs.writeFileString(path.join(artifactDir, 'summary.json'), json(summary, true)),
              fs.writeFileString(path.join(artifactDir, 'summary.md'), summaryMarkdown(summary))
            ],
            { concurrency: 1, discard: true }
          ).pipe(
            Effect.mapError(
              cause =>
                new DrivableVscodeArtifactError({
                  message: 'Failed to write final artifacts',
                  cause: getErrorMessage(cause)
                })
            )
          )
        ),
      flush: semaphore.withPermits(1)(Effect.void)
    } satisfies ArtifactWriter;
  });
  return { create };
});

export class ArtifactService extends Context.Service<ArtifactService, Effect.Success<typeof makeArtifactService>>()(
  'DrivableVscode/ArtifactService'
) {}

export const ArtifactServiceLayer = Layer.effect(ArtifactService, makeArtifactService);
