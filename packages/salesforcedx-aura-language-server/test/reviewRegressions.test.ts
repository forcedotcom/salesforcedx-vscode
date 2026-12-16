/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { getLanguageService } from 'vscode-html-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { attributeCatalog } from '../src/attributeCatalog';
import { attributeValueRule } from '../src/attributeValueSchemas';
import { auraLiteralSchema } from '../src/auraLiteralSchemas';
import { markupDiagnostics } from '../src/markupDiagnostics';
import { tableAttributeReferences } from '../src/tableColumnSchemas';

const html = getLanguageService();
const diagnose = (text: string) =>
  markupDiagnostics(html)(TextDocument.create('memfs://host/Test.cmp', 'aura', 1, text));

describe('review: shared relaxed Aura literal decoder', () => {
  it.each([
    '{foo:1/**/}',
    '{foo:true/**/}',
    '{foo:null/**/}',
    '{foo/**/:1}',
    '{foo:1/* block */,bar:false/**/}',
    '{foo:1// line\n}',
    '{foo// key\n:1}',
    '[1/**/,true/**/,null/**/]',
    '{foo:/* before value */1/**/}'
  ])('accepts trivia directly at token boundaries: %s', source => {
    expect(Result.isSuccess(Schema.decodeUnknownResult(auraLiteralSchema(Schema.Unknown))(source))).toBe(true);
  });
  it.each(['"', "'"])('does not recognize comments inside %s strings or re-interpret escaped slashes', quote => {
    const source = `{url:${quote}http://example.test/path/**/literal${quote},escaped:${quote}${String.raw`http:\/\/example.test\/path`}${quote}}`;
    expect(Schema.decodeUnknownResult(auraLiteralSchema(Schema.Unknown))(source)).toEqual(
      Result.succeed({ url: 'http://example.test/path/**/literal', escaped: 'http://example.test/path' })
    );
  });
  it.each([
    '<aura:attribute name="counts" type="Integer[]" default="/* leading */[1,2]"/>',
    '<aura:attribute name="counts" type="Integer[]" default="// leading&#10;[1/**/,2]"/>',
    '<aura:attribute name="counts" type="Integer[]" default="/* leading */&#91;1,2&#93;"/>',
    '<aura:attribute name="strings" type="String[]" default="http://example.test/a,path/with/slashes"/>'
  ])('dispatches structured arrays after shared trivia, preserving legacy CSV: %s', text =>
    expect(diagnose(text)).toEqual([])
  );
  it.each([
    '<aura:attribute name="counts" type="Integer[]" default="/* only trivia */"/>',
    '<aura:attribute name="counts" type="Integer[]" default="/* unterminated"/>',
    '<aura:attribute name="counts" type="Integer[]" default="/* leading */[1,\'oops\']"/>'
  ])('reports malformed/comment-only typed arrays without throwing or looping: %s', text =>
    expect(diagnose(text)).toHaveLength(1)
  );
  it.each(['"', "'"])('decodes all reader escapes once inside %s strings', quote => {
    const source = `{text:${quote}${String.raw`it\'s \" \/ \v \0 \\ \u0041 \uD83D\uDE00`}${quote}}`;
    expect(Schema.decodeUnknownResult(auraLiteralSchema(Schema.Unknown))(source)).toEqual(
      Result.succeed({ text: 'it\'s " / \v \0 \\ A 😀' })
    );
  });
  it('accepts escaped apostrophes in XML entity-encoded double quotes', () => {
    expect(diagnose(String.raw`<force:canvasApp parameters="{label:&quot;it\'s&quot;}"/>`)).toEqual([]);
  });
  it.each([
    '{text:1/**/2}',
    '{text:true/**/false}',
    String.raw`{text:'\x41'}`,
    String.raw`{text:"\q"}`,
    String.raw`{text:'\u12xz'}`,
    '{text:"unfinished}',
    '{/* unfinished'
  ])('rejects malformed data without evaluating it: %s', source => {
    expect(Result.isFailure(Schema.decodeUnknownResult(auraLiteralSchema(Schema.Unknown))(source))).toBe(true);
  });
  it.each([
    String.raw`<lightning:inputRichText formats="['\u0062old']"/>`,
    String.raw`<lightning:inputRichText formats="[&quot;\u0062old&quot;]"/>`,
    String.raw`<lightning:inputRichText formats="[/* comment */'bold',]"/>`
  ])('validates decoded array vocabulary: %s', text => expect(diagnose(text)).toEqual([]));
  it.each([
    String.raw`<lightning:inputRichText formats="['\u0062ork']"/>`,
    String.raw`<lightning:inputRichText formats="['\\u0062old']"/>`,
    String.raw`<lightning:inputRichText formats="['\q']"/>`
  ])('rejects unknown decoded tokens, retaining the entire raw UTF-16 range: %s', text => {
    const doc = TextDocument.create('memfs://host/Test.cmp', 'aura', 1, `😀\r\n${text}`);
    const start = doc.getText().indexOf('="') + 2;
    expect(markupDiagnostics(html)(doc)).toMatchObject([
      { range: { start: doc.positionAt(start), end: doc.positionAt(doc.getText().lastIndexOf('"')) } }
    ]);
  });
});

describe('review: scoped aura:set and complete-owner presence', () => {
  it.each([
    '<lightning:layoutItem smallDeviceSize="4"><aura:set attribute="size" value="12"/></lightning:layoutItem>',
    '<lightning:layoutItem smallDeviceSize="4"><aura:set attribute="size" value="{!v.size}"/></lightning:layoutItem>',
    '<lightning:layoutItem smallDeviceSize="4" size="12"/>',
    '<lightning:layoutItem smallDeviceSize="4">'
  ])('recognizes own child setters or incomplete context: %s', text => expect(diagnose(text)).toEqual([]));
  it.each([
    '<lightning:layoutItem smallDeviceSize="4"><aura:set attribute="size" value="0"/></lightning:layoutItem>',
    '<lightning:layoutItem smallDeviceSize="4"/>',
    '<lightning:layoutItem smallDeviceSize="4"><lightning:layoutItem><aura:set attribute="size" value="12"/></lightning:layoutItem></lightning:layoutItem>'
  ])('keeps ranges and true absence checked, without borrowing unrelated setters: %s', text =>
    expect(diagnose(text)).toHaveLength(1)
  );
});

describe('review: complete known property constraints', () => {
  it.each([
    "<lightning:dualListbox options=\"[{label:'A',value:'a'}]\" value=\"['a']\" requiredOptions=\"['a']\"/>",
    '<lightning:dualListbox options="{!v.options}" value="[\'unknown\']"/>',
    '<aura:attribute name="counts" type="Integer[]" default="[1,\'2\',-3]"/>',
    '<aura:attribute name="flags" type="Boolean[]" default="[true,false,\'true\']"/>',
    '<aura:attribute name="longs" type="Long[]" default="[-9223372036854775808,9223372036854775807]"/>',
    '<aura:attribute name="decimals" type="Decimal[]" default="[1e1000,1.12345678901234567890123456789]"/>',
    '<aura:attribute name="objects" type="Object[]" default="[{},false,1,null]"/>',
    '<aura:attribute name="counts" type="Integer[]" default="1,2,-3"/>',
    '<aura:attribute name="doubles" type="Double[]" default="[1.25,-2e3]"/>',
    '<aura:attribute name="dates" type="Date[]" default="[\'2024-02-29\']"/>',
    '<aura:attribute name="timestamps" type="DateTime[]" default="[\'2024-02-29T12:00:00.000Z\']"/>',
    String.raw`<aura:attribute name="strings" type="String[]" default="[&quot;it\'s&quot;,'\u0062lue']"/>`,
    '<lightning:input minlength="2" maxlength="10"/>',
    '<lightning:input minlength="{!v.minimum}" maxlength="2"/>',
    '<lightning:input type="time" min="23:00" max="02:00" value="01:00"/>',
    '<lightning:buttonIcon variant="bare" size="large"/>',
    '<lightning:buttonIcon variant="{!v.variant}" size="large"/>',
    '<lightning:buttonIcon variant="bare-inverse" size="large"/>',
    '<lightning:buttonIcon variant="bare-inverse" size="xx-small"/>',
    '<lightning:openFiles recordIds="[\'record-id\']"/>',
    '<lightning:openFiles recordIds="record-one,record-two"/>',
    '<lightning:openFiles recordIds="{!v.ids}"/>',
    "<ui:inputSelect options=\"[{value:'a',selected:'true',disabled:false}]\"/>",
    "<lightning:datatable columns=\"[{type:'action',typeAttributes:{rowActions:[{label:'X',name:'x'}]}}]\"/>",
    "<lightning:pillContainer items=\"[{type:'icon',label:'Icon Pill',iconName:'standard:account'}]\"/>"
  ])('accepts a source-backed constraint witness: %s', text => expect(diagnose(text)).toEqual([]));
  it.each([
    "<lightning:dualListbox options=\"[{label:'A',value:'a'}]\" value=\"['bogus']\"/>",
    "<lightning:dualListbox options=\"[{label:'A',value:'a'}]\" requiredOptions=\"['bogus']\"/>",
    '<aura:attribute name="counts" type="Integer[]" default="[\'oops\']"/>',
    '<aura:attribute name="flags" type="Boolean[]" default="[\'notBoolean\']"/>',
    '<aura:attribute name="longs" type="Long[]" default="[9223372036854775808]"/>',
    '<aura:attribute name="doubles" type="Double[]" default="[1e1000]"/>',
    '<aura:attribute name="dates" type="Date[]" default="[\'2023-02-29\']"/>',
    '<aura:attribute name="timestamps" type="DateTime[]" default="[\'2023-02-29T12:00:00.000Z\']"/>',
    '<aura:method name="get"/>',
    '<aura:method name="destroy"/>',
    '<aura:attribute name="9bad" type="String"/>',
    '<lightning:input minlength="10" maxlength="2"/>',
    '<lightning:textarea minlength="10" maxlength="2"/>',
    '<lightning:dualListbox min="4" max="2"/>',
    '<lightning:datatable minColumnWidth="500" maxColumnWidth="100"/>',
    '<lightning:treeGrid minColumnWidth="500" maxColumnWidth="100"/>',
    '<lightning:input type="date" min="2026-12-31" max="2026-01-01"/>',
    '<lightning:buttonIcon variant="border" size="large"/>',
    '<lightning:buttonIcon size="large"/>',
    '<lightning:openFiles recordIds="[]"/>',
    "<lightning:datatable columns=\"[{type:'action',typeAttributes:{rowActions:'garbage'}}]\"/>",
    "<lightning:datatable columns=\"[{type:'text',actions:[{label:'X',name:'x',checked:'garbage'}]}]\"/>",
    "<ui:inputSelect options=\"[{value:'a',disabled:'garbage'}]\"/>"
  ])('rejects the independent reviewer counterexample: %s', text => expect(diagnose(text)).toHaveLength(1));

  it('checks every owned table delegation against actual catalog attributes, rather than silently accepting dead references', () => {
    tableAttributeReferences.forEach(({ component, attribute, literals }) => {
      expect(
        attributeCatalog[component]?.attributes.some(info => info.name === attribute),
        `${component}.${attribute}`
      ).toBe(true);
      const metadata = attributeCatalog[component].attributes.find(info => info.name === attribute);
      if (metadata?.type.toLowerCase() !== 'string')
        expect(attributeValueRule(component, attribute, literals), `${component}.${attribute}`).toBeDefined();
    });
  });
});
