/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { expect, test } from '@playwright/test';
import { builder, emitState, focusTextfieldInput, makeField, mountBuilder, selectValue } from './helpers.js';

const whereEditor = (page: Parameters<typeof builder>[0]) => builder(page).locator('soql-builder-where');

const fieldSelect = (page: Parameters<typeof builder>[0]) =>
  whereEditor(page).locator('soql-search-select[data-where-select="field"]');

const selectFieldValue = (page: Parameters<typeof builder>[0], value: string): Promise<void> =>
  selectValue(fieldSelect(page), value);

test('adds, publishes, and removes WHERE rows with predictable focus', async ({ page }) => {
  await mountBuilder(page, { metadata: { fields: [makeField('Name', 'Account Name')] } });

  const editor = whereEditor(page);
  const add = editor.getByRole('button', { name: 'Add' });
  await expect(editor.locator('.where-row')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'AND' })).toHaveCount(0);
  await expect(add).toBeEnabled();
  await add.click();
  await expect(add).toHaveAttribute('disabled', '');
  await selectFieldValue(page, 'Name');
  await selectValue(editor.locator('vscode-single-select[data-where-select="operator"]'), 'LIKE_CONTAINS');
  const value = editor.locator('vscode-textfield.where-value');
  await focusTextfieldInput(value);
  await page.keyboard.type('Acme');
  await expect(editor.getByRole('button', { name: 'Save Filter' })).toBeEnabled();
  await editor.getByRole('button', { name: 'Save Filter' }).click();
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.soqlBuilderHarness.recordedActions()).filter(action => action._tag === 'WhereRootChanged')
      )
    )
    .toEqual([
      {
        _tag: 'WhereRootChanged',
        root: {
          compareValue: { type: 'STRING', value: "'%Acme%'" },
          field: { fieldName: 'Name' },
          kind: 'fieldCompare',
          operator: 'LIKE'
        }
      }
    ]);
  await expect(add).toBeEnabled();

  await add.click();
  await expect(editor.locator('.where-row')).toHaveCount(2);
  await editor.getByRole('button', { name: 'Remove 1' }).click();
  await expect(editor.getByRole('button', { name: 'Remove 2' })).toBeFocused();
});

test('enables Save Filter after selecting a field', async ({ page }) => {
  await mountBuilder(page, { query: { sObject: 'Account' } });

  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const field = page.getByRole('combobox', { name: 'Field', exact: true });
  await field.fill('Name');
  await field.press('ArrowDown');
  await field.press('Enter');
  await selectValue(page.locator('vscode-single-select[data-where-select="operator"]'), 'LIKE');
  await page.locator('vscode-textfield.where-value').evaluate(control => {
    if (!('value' in control)) throw new Error('Expected a value textfield');
    control.value = 'Acme%';
    control.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  });

  await expect(page.getByRole('button', { name: 'Save Filter' })).toBeEnabled();
});

test('selects a filtered field with a pointer', async ({ page }) => {
  await mountBuilder(page, {
    metadata: {
      fields: [makeField('Id', 'Record ID'), makeField('Name', 'Account Name'), makeField('Phone', 'Business Phone')]
    },
    query: { sObject: 'Account' }
  });

  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const field = page.getByRole('combobox', { name: 'Field', exact: true });
  await field.fill('Account');
  await page.getByRole('option', { name: 'Account Name' }).click();

  await expect(page.locator('soql-search-select[data-where-select="field"]')).toHaveJSProperty('value', 'Name');
  await expect(field).toHaveValue('Name — Account Name');
});

test('disables the Filter Field picker while fields are loading', async ({ page }) => {
  await mountBuilder(page, { metadata: { fields: [makeField('Name', 'Account Name')] } });
  await page.getByRole('button', { name: 'Add', exact: true }).click();

  await emitState(page, { isFieldsLoading: true });

  await expect(fieldSelect(page).getByRole('combobox')).toBeDisabled();
});

test('restores model conditions and updates a complete multi-condition conjunction', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name'), makeField('Industry', 'Industry')] },
    query: {
      where: {
        andOr: 'OR',
        conditions: [
          {
            condition: {
              compareValue: { type: 'STRING', value: "'Acme'" },
              field: { fieldName: 'Name' },
              operator: '='
            },
            index: 0
          },
          {
            condition: {
              compareValue: { type: 'STRING', value: "'Technology'" },
              field: { fieldName: 'Industry' },
              operator: '='
            },
            index: 1
          }
        ]
      }
    }
  });

  const editor = whereEditor(page);
  await expect(editor.locator('vscode-textfield.where-value').first()).toHaveJSProperty('value', 'Acme');
  await editor.getByRole('button', { name: 'OR' }).click();
  await editor.getByRole('button', { name: 'Save Filter' }).click();
  await expect
    .poll(() => page.evaluate(() => window.soqlBuilderHarness.recordedActions()))
    .toMatchObject([{ _tag: 'WhereRootChanged', root: { kind: 'andOr', andOr: 'AND' } }]);
});

test('projects nested groups into row parentheses and per-boundary conjunction toggles', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name'), makeField('Industry', 'Industry')] },
    query: {
      where: {
        conditions: [],
        root: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Acme'" }
          },
          right: {
            kind: 'nested',
            condition: {
              kind: 'andOr',
              andOr: 'OR',
              left: {
                kind: 'fieldCompare',
                field: { fieldName: 'Industry' },
                operator: '=',
                compareValue: { type: 'STRING', value: "'Technology'" }
              },
              right: {
                kind: 'fieldCompare',
                field: { fieldName: 'Industry' },
                operator: '=',
                compareValue: { type: 'STRING', value: "'Media'" }
              }
            }
          }
        }
      }
    }
  });

  const editor = whereEditor(page);
  await expect(editor.locator('.where-row')).toHaveCount(3);
  await expect(editor.getByLabel('Open groups').nth(1)).toHaveJSProperty('value', '(');
  await expect(editor.getByLabel('Close groups').nth(2)).toHaveJSProperty('value', ')');
  await editor.getByRole('button', { name: 'OR' }).click();
  await editor.getByRole('button', { name: 'Save Filter' }).click();
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.soqlBuilderHarness.recordedActions()).findLast(action => action._tag === 'WhereRootChanged')
      )
    )
    .toMatchObject({
      _tag: 'WhereRootChanged',
      root: { right: { condition: { andOr: 'AND', kind: 'andOr' }, kind: 'nested' } }
    });
});

test('saves NOT on the first predicate without dropping its sibling predicates', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name'), makeField('Industry', 'Industry')] },
    query: {
      where: {
        andOr: 'AND',
        conditions: [
          {
            index: 0,
            condition: {
              field: { fieldName: 'Name' },
              operator: '=',
              compareValue: { type: 'STRING', value: "'Acme'" }
            }
          },
          {
            index: 1,
            condition: {
              field: { fieldName: 'Industry' },
              operator: '=',
              compareValue: { type: 'STRING', value: "'Technology'" }
            }
          }
        ]
      }
    }
  });

  const editor = whereEditor(page);
  const negation = editor.getByRole('button', { name: 'NOT' }).first();
  await negation.click();
  await expect(negation).toHaveAttribute('aria-pressed', 'true');
  await expect(negation).toHaveClass(/where-negation-active/);
  await expect(editor.getByRole('button', { name: 'Save Filter' })).toBeEnabled();
  await editor.getByRole('button', { name: 'Save Filter' }).click();
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.soqlBuilderHarness.recordedActions()).findLast(action => action._tag === 'WhereRootChanged')
      )
    )
    .toMatchObject({
      _tag: 'WhereRootChanged',
      root: {
        kind: 'andOr',
        andOr: 'AND',
        left: { kind: 'not', condition: { kind: 'fieldCompare', field: { fieldName: 'Name' } } },
        right: { kind: 'fieldCompare', field: { fieldName: 'Industry' } }
      }
    });
});

test('applies NOT to the explicit group opened by its row', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [makeField('Name', 'Account Name'), makeField('Industry', 'Industry')] },
    query: {
      where: {
        conditions: [],
        root: {
          kind: 'andOr',
          andOr: 'AND',
          left: {
            kind: 'fieldCompare',
            field: { fieldName: 'Name' },
            operator: '=',
            compareValue: { type: 'STRING', value: "'Acme'" }
          },
          right: {
            kind: 'nested',
            condition: {
              kind: 'andOr',
              andOr: 'OR',
              left: {
                kind: 'fieldCompare',
                field: { fieldName: 'Industry' },
                operator: '=',
                compareValue: { type: 'STRING', value: "'Technology'" }
              },
              right: {
                kind: 'fieldCompare',
                field: { fieldName: 'Industry' },
                operator: '=',
                compareValue: { type: 'STRING', value: "'Media'" }
              }
            }
          }
        }
      }
    }
  });

  const editor = whereEditor(page);
  await editor.getByRole('button', { name: 'NOT' }).nth(1).click();
  await editor.getByRole('button', { name: 'Save Filter' }).click();
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.soqlBuilderHarness.recordedActions()).findLast(action => action._tag === 'WhereRootChanged')
      )
    )
    .toMatchObject({
      root: {
        kind: 'andOr',
        right: { kind: 'not', condition: { kind: 'nested', condition: { kind: 'andOr', andOr: 'OR' } } }
      }
    });
});

test('renders parsed field and WHERE selections before org metadata arrives', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [], objects: [] },
    query: {
      fields: ['Id', 'Name'],
      sObject: 'Account',
      where: {
        conditions: [
          {
            condition: {
              compareValue: { type: 'STRING', value: "'Acme'" },
              field: { fieldName: 'Name' },
              operator: '='
            },
            index: 0
          }
        ]
      }
    }
  });

  await expect(builder(page).locator('soql-search-multi-select[name="fields"]')).toHaveJSProperty('value', [
    'Id',
    'Name'
  ]);
  await expect(fieldSelect(page)).toHaveJSProperty('value', 'Name');
  await expect(whereEditor(page).locator('vscode-textfield.where-value')).toHaveJSProperty('value', 'Acme');

  await emitState(page, { metadata: { fields: [makeField('Name', 'Account Name')] } });
  await expect(fieldSelect(page)).toHaveJSProperty('value', 'Name');
});

test('does not publish an invalid condition and exposes its validation message', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [{ ...makeField('IsActive', 'Active'), nillable: false, type: 'boolean' }] }
  });

  const editor = whereEditor(page);
  await editor.getByRole('button', { name: 'Add' }).click();
  await selectFieldValue(page, 'IsActive');
  const value = editor.locator('vscode-textfield.where-value');
  await focusTextfieldInput(value);
  await page.keyboard.type('maybe');

  await expect(editor.getByRole('alert')).toContainText('TRUE or FALSE');
  await expect(editor.getByRole('button', { name: 'Save Filter' })).toHaveAttribute('disabled', '');
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.soqlBuilderHarness.recordedActions()).filter(action => action._tag === 'WhereRootChanged')
      )
    )
    .toEqual([]);
});

test('publishes a raw 18-character ID entered through the native text field', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [{ ...makeField('Id', 'Account ID'), nillable: false, type: 'id' }] },
    query: { fields: ['Id'], sObject: 'Account' }
  });

  const editor = whereEditor(page);
  await editor.getByRole('button', { name: 'Add' }).click();
  await selectFieldValue(page, 'Id');
  const value = editor.locator('vscode-textfield.where-value');
  await focusTextfieldInput(value);
  await page.keyboard.type('001Ec00002zNPbHIAW');
  await editor.getByRole('button', { name: 'Save Filter' }).click();

  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.soqlBuilderHarness.recordedActions()).filter(action => action._tag === 'WhereRootChanged')
      )
    )
    .toEqual([
      {
        _tag: 'WhereRootChanged',
        root: {
          compareValue: { type: 'STRING', value: "'001Ec00002zNPbHIAW'" },
          field: { fieldName: 'Id' },
          kind: 'fieldCompare',
          operator: '='
        }
      }
    ]);
});

test('publishes an 18-character ID when entered with a leading SOQL quote', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [{ ...makeField('Id', 'Account ID'), nillable: false, type: 'id' }] },
    query: { fields: ['Id'], sObject: 'Account' }
  });

  const editor = whereEditor(page);
  await editor.getByRole('button', { name: 'Add' }).click();
  await selectFieldValue(page, 'Id');
  const value = editor.locator('vscode-textfield.where-value');
  await focusTextfieldInput(value);
  await page.keyboard.type("'001Ec00002zNPbHIAW");
  await editor.getByRole('button', { name: 'Save Filter' }).click();

  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.soqlBuilderHarness.recordedActions()).filter(action => action._tag === 'WhereRootChanged')
      )
    )
    .toEqual([
      {
        _tag: 'WhereRootChanged',
        root: {
          compareValue: { type: 'STRING', value: "'001Ec00002zNPbHIAW'" },
          field: { fieldName: 'Id' },
          kind: 'fieldCompare',
          operator: '='
        }
      }
    ]);
});

test('publishes an 18-character ID from the native text field paste/input sequence', async ({ page }) => {
  await mountBuilder(page, {
    metadata: { fields: [{ ...makeField('Id', 'Account ID'), nillable: false, type: 'id' }] },
    query: { fields: ['Id'], sObject: 'Account' }
  });

  const editor = whereEditor(page);
  await editor.getByRole('button', { name: 'Add' }).click();
  await selectFieldValue(page, 'Id');
  await editor.locator('vscode-textfield.where-value').evaluate(control => {
    if (!('wrappedElement' in control) || !(control.wrappedElement instanceof HTMLInputElement)) {
      throw new Error('Expected a VSCode textfield with an accessible wrapped input');
    }
    const input = control.wrappedElement;
    input.value = '001Ec00002zNPbHIAW';
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, composed: true }));
    input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
  });
  await editor.getByRole('button', { name: 'Save Filter' }).click();

  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.soqlBuilderHarness.recordedActions()).filter(action => action._tag === 'WhereRootChanged')
      )
    )
    .toEqual([
      {
        _tag: 'WhereRootChanged',
        root: {
          compareValue: { type: 'STRING', value: "'001Ec00002zNPbHIAW'" },
          field: { fieldName: 'Id' },
          kind: 'fieldCompare',
          operator: '='
        }
      }
    ]);
});
