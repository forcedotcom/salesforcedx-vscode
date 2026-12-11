/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See OSSREADME.json in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as Effect from 'effect/Effect';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { FormattingOptions, Range, TextDocument, type TextEdit } from 'vscode-languageserver-types';
import { snapshotDocument } from '../../src/documentSnapshot';
import { format } from '../../src/modes/formatting';
import { getLanguageModes } from '../../src/modes/languageModes';

describe('HTML Embedded Formatting', () => {
  const assertFormat = async (
    value: string,
    expected: string,
    options?: any,
    formatOptions: FormattingOptions = FormattingOptions.create(2, true),
    message?: string
  ): Promise<void> => {
    await Effect.gen(function* () {
      const languageModes = yield* getLanguageModes({ css: true, javascript: true });
      if (options) {
        languageModes
          .getAllModes()
          .filter(m => m.configure)
          .map(m => m.configure(options));
      }

      let rangeStartOffset = value.indexOf('|');
      let rangeEndOffset;
      if (rangeStartOffset !== -1) {
        value = value.substr(0, rangeStartOffset) + value.substr(rangeStartOffset + 1);

        rangeEndOffset = value.indexOf('|');
        value = value.substr(0, rangeEndOffset) + value.substr(rangeEndOffset + 1);
      } else {
        rangeStartOffset = 0;
        rangeEndOffset = value.length;
      }
      const document = TextDocument.create('test://test/test.html', 'html', 0, value);
      const range = Range.create(document.positionAt(rangeStartOffset), document.positionAt(rangeEndOffset));

      const result = yield* format(languageModes, snapshotDocument(document), range, formatOptions, undefined, {
        css: true,
        javascript: true
      });

      const actual = applyEdits(document, result);
      assert.equal(actual, expected, message);
    }).pipe(Effect.scoped, Effect.runPromise);
  };

  const assertFormatWithFixture = async (
    fixtureName: string,
    expectedPath: string,
    options?: any,
    formatOptions?: FormattingOptions
  ): Promise<void> => {
    const input = fs.readFileSync(path.join(__dirname, 'fixtures', 'inputs', fixtureName)).toString();
    const expected = fs.readFileSync(path.join(__dirname, 'fixtures', 'expected', expectedPath)).toString();
    await assertFormat(input, expected, options, formatOptions, expectedPath);
  };

  it('Should handle HTML only', async () => {
    await assertFormat(
      '<html><body><p>Hello</p></body></html>',
      '<html>\n\n<body>\n  <p>Hello</p>\n</body>\n\n</html>'
    );
    await assertFormat(
      '|<html><body><p>Hello</p></body></html>|',
      '<html>\n\n<body>\n  <p>Hello</p>\n</body>\n\n</html>'
    );
    await assertFormat('<html>|<body><p>Hello</p></body>|</html>', '<html><body>\n  <p>Hello</p>\n</body></html>');
  });

  it('Should handle HTML & Scripts', async () => {
    await assertFormat(
      '<html><head><script></script></head></html>',
      '<html>\n\n<head>\n  <script></script>\n</head>\n\n</html>'
    );
    await assertFormat(
      '<html><head><script>var x=1;</script></head></html>',
      '<html>\n\n<head>\n  <script>var x = 1;</script>\n</head>\n\n</html>'
    );
    await assertFormat(
      '<html><head><script>\nvar x=2;\n</script></head></html>',
      '<html>\n\n<head>\n  <script>\n    var x = 2;\n  </script>\n</head>\n\n</html>'
    );
    await assertFormat(
      '<html><head>\n  <script>\nvar x=3;\n</script></head></html>',
      '<html>\n\n<head>\n  <script>\n    var x = 3;\n  </script>\n</head>\n\n</html>'
    );
    await assertFormat(
      '<html><head>\n  <script>\nvar x=4;\nconsole.log("Hi");\n</script></head></html>',
      '<html>\n\n<head>\n  <script>\n    var x = 4;\n    console.log("Hi");\n  </script>\n</head>\n\n</html>'
    );
    await assertFormat(
      '<html><head>\n  |<script>\nvar x=5;\n</script>|</head></html>',
      '<html><head>\n  <script>\n    var x = 5;\n  </script></head></html>'
    );
  });

  it('HTML & Scripts - Fixtures', async () => {
    await assertFormatWithFixture('19813.html', '19813.html');
    await assertFormatWithFixture('19813.html', '19813-4spaces.html', void 0, FormattingOptions.create(4, true));
    await assertFormatWithFixture('19813.html', '19813-tab.html', void 0, FormattingOptions.create(1, false));
    await assertFormatWithFixture('21634.html', '21634.html');
  });

  it('Should handle script end tag', async () => {
    await assertFormat(
      '<html>\n<head>\n  <script>\nvar x  =  0;\n</script></head></html>',
      '<html>\n\n<head>\n  <script>\n    var x = 0;\n  </script>\n</head>\n\n</html>'
    );
  });

  it('Should handle HTML & multiple scripts', async () => {
    await assertFormat(
      '<html><head>\n<script>\nif(x){\nbar(); }\n</script><script>\nfunction(x){    }\n</script></head></html>',
      '<html>\n\n<head>\n  <script>\n    if (x) {\n      bar();\n    }\n  </script>\n  <script>\n    function(x) {}\n  </script>\n</head>\n\n</html>'
    );
  });

  it('Should handle HTML & styles', async () => {
    await assertFormat(
      '<html><head>\n<style>\n.foo{display:none;}\n</style></head></html>',
      '<html>\n\n<head>\n  <style>\n    .foo {\n      display: none;\n    }\n  </style>\n</head>\n\n</html>'
    );
  });

  it('Should handle EndWithNewline', async () => {
    const options = {
      visualforce: {
        format: {
          endWithNewline: true
        }
      }
    };
    await assertFormat(
      '<html><body><p>Hello</p></body></html>',
      '<html>\n\n<body>\n  <p>Hello</p>\n</body>\n\n</html>\n',
      options
    );
    await assertFormat(
      '<html>|<body><p>Hello</p></body>|</html>',
      '<html><body>\n  <p>Hello</p>\n</body></html>',
      options
    );
    await assertFormat(
      '<html><head><script>\nvar x=1;\n</script></head></html>',
      '<html>\n\n<head>\n  <script>\n    var x = 1;\n  </script>\n</head>\n\n</html>\n',
      options
    );
  });

  it('Should handle inside script', async () => {
    await assertFormat(
      '<html><head>\n  <script>\n|var x=6;|\n</script></head></html>',
      '<html><head>\n  <script>\n  var x = 6;\n</script></head></html>'
    );
    await assertFormat(
      '<html><head>\n  <script>\n|var x=6;\nvar y=  9;|\n</script></head></html>',
      '<html><head>\n  <script>\n  var x = 6;\n  var y = 9;\n</script></head></html>'
    );
  });

  it('Should handle range after new line', async () => {
    await assertFormat(
      '<html><head>\n  |<script>\nvar x=6;\n</script>\n|</head></html>',
      '<html><head>\n  <script>\n    var x = 6;\n  </script>\n</head></html>'
    );
  });
});

const applyEdits = (document: TextDocument, edits: TextEdit[]): string => {
  let text = document.getText();
  const sortedEdits = edits.toSorted((a, b) => {
    const startDiff = document.offsetAt(b.range.start) - document.offsetAt(a.range.start);
    if (startDiff === 0) {
      return document.offsetAt(b.range.end) - document.offsetAt(a.range.end);
    }
    return startDiff;
  });
  let lastOffset = text.length;
  sortedEdits.forEach(e => {
    const startOffset = document.offsetAt(e.range.start);
    const endOffset = document.offsetAt(e.range.end);
    assert.ok(startOffset <= endOffset);
    assert.ok(endOffset <= lastOffset);
    text = text.substring(0, startOffset) + e.newText + text.substring(endOffset, text.length);
    lastOffset = startOffset;
  });
  return text;
};
