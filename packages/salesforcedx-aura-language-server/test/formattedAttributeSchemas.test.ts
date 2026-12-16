/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { getLanguageService } from 'vscode-html-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { markupDiagnostics } from '../src/markupDiagnostics';

const html = getLanguageService();
const diagnostics = (text: string) =>
  markupDiagnostics(html)(TextDocument.create('memfs://host/Test.cmp', 'aura', 1, text));

describe('documented attribute formats', () => {
  it.each([
    ['ui:menuItem', 'type', 'c:customMenu', 'corgi'],
    ['ui:radioMenuItem', 'type', 'radio', 'not-a:component-name'],
    ['lightning:avatar', 'fallbackIconName', 'custom:custom1', 'utility:down'],
    ['lightning:tab', 'iconName', 'utility:down', 'standard:account'],
    ['lightning:icon', 'iconName', 'future_category:future_icon', 'missing-category'],
    ['lightning:fileUpload', 'accept', "['.pdf', '.png']", 'image/png'],
    ['lightning:formattedTime', 'value', '14:30+05:00', '25:00'],
    ['ui:outputDate', 'value', '2024-02-29', '2023-02-29'],
    ['wave:update', 'id', '001000000000000AAA', '123'],
    ['lightning:formattedDateTime', 'value', '1547250828000', 'yesterday'],
    ['lightning:input', 'pattern', '[a-z]{2,4}', '[a-z'],
    ['aura:dependency', 'type', 'COMPONENT, MODULE, ATTRIBUTE', 'COMPONENT,corgi'],
    ['aura:dependency', 'type', '*', '*,COMPONENT'],
    ['force:canvasApp', 'parameters', "{param1:'value1',param2:'value2'}", '{param:alert(1)}'],
    ['wave:update', 'value', "{'datasets':{'name':[{fields:['field'],selection:['one']}]}}", '{broken:}'],
    ['lightning:combobox', 'options', "[{label:'New',value:'new',iconName:'standard:account'}]", "[{value:'new'}]"],
    [
      'lightning:datatable',
      'columns',
      "[{label:'Name',fieldName:'Name',type:'text'}]",
      "[{label:'Name',type:'corgi'}]"
    ],
    [
      'lightning:datatable',
      'columns',
      "[{type:'number',typeAttributes:{minimumIntegerDigits:2}}]",
      "[{type:'number',typeAttributes:{minimumIntegerDigits:22}}]"
    ],
    [
      'lightning:datatable',
      'columns',
      "[{type:'number',typeAttributes:{minimumIntegerDigits:{fieldName:'Digits'}}}]",
      "[{type:'number',cellAttributes:{alignment:'corgi'}}]"
    ],
    [
      'lightning:tree',
      'items',
      "[{label:'Parent',items:[{label:'Child',disabled:true}]}]",
      "[{label:'Parent',items:[{label:'Child',disabled:'yes'}]}]"
    ],
    [
      'lightning:pillContainer',
      'items',
      "[{label:'Person',type:'avatar',src:'/img.png',fallbackIconName:'standard:account'}]",
      "[{label:'Person',type:'icon',iconName:'not-a-descriptor'}]"
    ]
  ])('%s.%s validates its documented format', (tag, attribute, valid, invalid) => {
    expect(diagnostics(`<${tag} ${attribute}="${valid}"/>`)).toEqual([]);
    expect(diagnostics(`<${tag} ${attribute}="${invalid}"/>`)).toHaveLength(1);
  });
  it.each([
    '<aura:attribute type="Integer" default="6"/>',
    '<aura:attribute default="9223372036854775807" type="Long"/>',
    '<aura:attribute type="Long" default="-9223372036854775808"/>',
    '<aura:attribute type="Decimal" default="1e1000"/>',
    '<aura:attribute type="Double" default="-1.5e30"/>',
    '<aura:attribute type="Boolean" default="TRUE"/>',
    '<aura:attribute type="Date" default="2024-02-29"/>',
    '<aura:attribute type="CustomApexType" default="unresolvedLiteral"/>',
    '<lightning:input type="number" min="-1.5" max="2e2" value="1.2" step="any"/>',
    '<lightning:input value="text is not a number" type="text"/>',
    '<lightning:input type="date" min="2025-1-1" max="2025-12-31"/>',
    '<lightning:input type="time" value="14:00:00.000"/>',
    '<lightning:layoutItem><aura:set attribute="size" value="12"/></lightning:layoutItem>',
    '<lightning:combobox value="new" options="[{label:\'New\',value:\'new\'}]"/>',
    "<lightning:checkboxGroup value=\"one,two\" options=\"[{label:'One',value:'one'},{label:'Two',value:'two'}]\"/>",
    '<lightning:radioGroup options="{!v.options}" value="not-locally-resolvable"/>',
    '<lightning:input value="{#v.number}" type="number"/>',
    '<aura:attribute type="Integer" default="{!v.number}"/>',
    '<lightning:dualListbox messageWhenRangeOverflow="Too many" messageWhenRangeUnderflow="Too few" messageWhenValueMissing="Choose some"/>'
  ])('accepts context-proven or deliberately unresolved forms %s', text => expect(diagnostics(text)).toEqual([]));
  it.each([
    '<aura:attribute type="Integer" default="1.5"/>',
    '<aura:attribute type="Long" default="9223372036854775808"/>',
    '<aura:attribute type="Double" default="1e1000"/>',
    '<aura:attribute type="Boolean" default="6"/>',
    '<aura:attribute type="Date" default="2024-02-30"/>',
    '<lightning:input type="number" value="corgi"/>',
    '<lightning:input max="corgi" type="number"/>',
    '<lightning:input type="number" step="0"/>',
    '<lightning:input type="time" value="26:00"/>',
    '<lightning:layoutItem><aura:set value="13" attribute="size"/></lightning:layoutItem>',
    '<lightning:combobox value="unknown" options="[{label:\'New\',value:\'new\'}]"/>',
    '<lightning:checkboxGroup options="[{label:\'One\',value:\'one\'}]" value="one,unknown"/>',
    '<lightning:treeGrid columns="[{type:\'action\'}]"/>'
  ])('rejects invalid context-proven literals %s', text => expect(diagnostics(text)).toHaveLength(1));
  it('never evaluates object literals or rewrites punctuation inside quoted text', () => {
    expect(diagnostics(String.raw`<force:canvasApp parameters="{param:'comma, colon: key: and \'quote\''}"/>`)).toEqual(
      []
    );
    expect(diagnostics('<force:canvasApp parameters="{param:globalThis.process.exit()}"/>')).toHaveLength(1);
  });
  it.each([
    '<lightning:input type="number" min="-2" max="2" value="2"/>',
    '<lightning:slider min="-10" max="-1" value="-5"/>',
    '<lightning:slider min="-10" max="-1" value="0"/>',
    '<lightning:slider min="{!v.minimum}" value="-100"/>',
    '<lightning:layoutItem smallDeviceSize="4" size="{!v.size}"/>',
    '<lightning:layoutItem smallDeviceSize="4" size="12"/>',
    '<lightning:map center="{location:{Latitude:90,Longitude:-180}}"/>',
    "<lightning:map mapMarkers=\"[{location:{City:'San Francisco'},type:'Circle',radius:200,fillOpacity:0.5}]\"/>"
  ])('accepts statically provable boundaries and does not guess dynamic bounds %s', text =>
    expect(diagnostics(text)).toEqual([])
  );
  it.each([
    '<lightning:input value="3" type="number" min="-2" max="2"/>',
    '<lightning:input type="number" min="2" max="1"/>',
    '<lightning:layoutItem smallDeviceSize="4"/>',
    '<lightning:map center="{location:{Latitude:91,Longitude:0}}"/>',
    '<lightning:map center="{location:{Street:\'One Market\'}}"/>',
    '<lightning:map mapMarkers="[{location:{City:\'San Francisco\'},fillOpacity:1.1}]"/>',
    "<lightning:map mapMarkers=\"[{location:{City:'San Francisco'},type:'Circle',mapIcon:{path:'M0,0'}}]\"/>"
  ])('rejects statically provable cross-attribute or nested constraints %s', text =>
    expect(diagnostics(text)).toHaveLength(1)
  );
  it.each([
    '<lightning:button ariaExpanded="undefined"/>',
    '<lightning:buttonIcon ariaExpanded="UNDEFINED"/>',
    '<ui:menuItem type="markup://c:CustomMenu"/>',
    '<lightning:fileUpload accept=".tar.gz,.c++"/>',
    '<lightning:formattedDateTime value="2024-02-29T12:30:00"/>',
    '<lightning:formattedDateTime value="2024-02-29T24:00:00.000"/>',
    '<lightning:formattedNumber minimumSignificantDigits="{!v.minimum}" maximumSignificantDigits="2"/>',
    '<lightning:formattedNumber minimumFractionDigits="4" maximumFractionDigits="2" maximumSignificantDigits="3"/>',
    '<wave:waveDashboard dashboardId="{!v.dashboardId}" developerName="Dashboard"/>',
    '<wave:waveDashboard dashboardId="0fk000000000000aaa"/>',
    '<aura:attribute type="Decimal" default="1e2147483648"/>',
    '<lightning:availableForFlowScreens availableActions="NEXT,BACK,RESUME"/>',
    '<lightning:flexipageRegionInfo width="Xlarge"/>',
    '<force:canvasApp parameters="null"/>',
    '<force:canvasApp parameters="{你好:1}"/>',
    '<force:canvasApp parameters="{label:\'first\r\nsecond\'}"/>',
    '<lightning:map center="{location:{Latitude:.5,Longitude:-.5}}"/>',
    '<lightning:slider step="any"/>',
    '<lightning:datatable minColumnWidth="10" columns="[{initialWidth:20}]"/>',
    '<lightning:datatable minColumnWidth="{!v.minimum}" columns="[{initialWidth:20}]"/>',
    '<lightning:datatable columns="[{initialWidth:20,fixedWidth:200}]"/>'
  ])('accepts compatibility form %s', text => expect(diagnostics(text)).toEqual([]));
  it.each([
    '<lightning:button ariaExpanded="mixed"/>',
    '<lightning:formattedDateTime value="2023-02-29T12:30:00"/>',
    '<wave:waveDashboard dashboardId="001000000000000AAA"/>',
    '<lightning:input type="number" value="1e1000"/>',
    '<lightning:input type="number" step="Infinity"/>',
    '<lightning:formattedNumber minimumSignificantDigits="3" maximumSignificantDigits="2"/>',
    '<lightning:formattedNumber minimumFractionDigits="4" maximumFractionDigits="2"/>',
    '<lightning:formattedNumber maximumFractionDigits="1000"/>',
    '<wave:waveDashboard dashboardId="0FK000000000000AAA" developerName="Dashboard"/>',
    '<aura:attribute type="Decimal" default="1e2147483649"/>',
    '<lightning:availableForFlowScreens availableActions="PREVIOUS"/>',
    '<lightning:flexipageRegionInfo width="corgi"/>',
    '<lightning:datatable columns="[{initialWidth:20}]"/>',
    '<lightning:datatable columns="[{type:\'number\',typeAttributes:{minimumSignificantDigits:3,maximumSignificantDigits:2}}]"/>',
    '<lightning:datatable columns="[{type:\'currency\',typeAttributes:{step:0}}]"/>'
  ])('rejects audited invalid form %s', text => expect(diagnostics(text)).toHaveLength(1));
  it('counts only literal geocoded addresses; 100 total markers is a recommendation, not a hard limit', () => {
    const addresses = (count: number) =>
      `[${Array.from({ length: count }, (_, index) => `{location:{City:'City${index}'}}`).join(',')}]`;
    expect(diagnostics(`<lightning:map mapMarkers="${addresses(10)}"/>`)).toEqual([]);
    expect(diagnostics(`<lightning:map mapMarkers="${addresses(11)}"/>`)).toHaveLength(1);
    expect(
      diagnostics(`<lightning:map center="{location:{City:'Center'}}" mapMarkers="${addresses(10)}"/>`)
    ).toHaveLength(1);
    const coordinates = `[${Array.from({ length: 101 }, () => '{location:{Latitude:0,Longitude:0}}').join(',')}]`;
    expect(diagnostics(`<lightning:map mapMarkers="${coordinates}"/>`)).toEqual([]);
  });
});
