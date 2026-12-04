import fs from 'node:fs';
import ts from 'typescript';

// Already bundled and checked in V3, then checked again after dependency rewriting by this package's tsc.
// Rebundling would follow the Resource re-export back into this package's V4 OpenTelemetry dependency.
fs.copyFileSync('src/externalServices.d.ts', 'out/services.d.ts');

// Keep the generated source entry's type-only exports; bundlers can promote them to values.
const source = ts.createSourceFile(
  'src/index.ts',
  fs.readFileSync('src/index.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const statements = source.statements.map(statement =>
  ts.isExportDeclaration(statement) &&
  statement.moduleSpecifier &&
  ts.isStringLiteral(statement.moduleSpecifier) &&
  statement.moduleSpecifier.text === './externalServices'
    ? ts.factory.updateExportDeclaration(
        statement,
        statement.modifiers,
        statement.isTypeOnly,
        statement.exportClause,
        ts.factory.createStringLiteral('./services'),
        statement.attributes
      )
    : statement
);
fs.writeFileSync(
  'out/index.d.ts',
  ts.createPrinter({ newLine: ts.NewLineKind.LineFeed }).printFile(ts.factory.updateSourceFile(source, statements))
);
