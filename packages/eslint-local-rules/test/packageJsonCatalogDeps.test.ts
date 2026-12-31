/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { packageJsonCatalogDeps } from '../src/packageJsonCatalogDeps';
import { createJsonLinter, filterByRule } from './jsonLintHelper';

const RULE_NAME = 'package-json-catalog-deps';
const catalogs = {
  default: { '@lwc/engine-dom': '^9.0.0', prettier: '3.8.3' },
  legacy: { '@playwright/test': '^1.64.1' }
};

describe('package-json-catalog-deps', () => {
  const lint = createJsonLinter(RULE_NAME, packageJsonCatalogDeps, undefined, [catalogs]);
  const lintJson = (code: string, filename = 'packages/test/package.json') => lint(code, filename);
  const depsJson = (sections: Record<string, Record<string, string>>) =>
    JSON.stringify({ name: 'test', ...sections }, null, 2);

  it('should be exported', () => {
    expect(packageJsonCatalogDeps).toBeDefined();
    expect(packageJsonCatalogDeps.meta?.type).toBe('problem');
  });

  it('passes when cataloged devDependencies use catalog:', () => {
    const code = depsJson({ devDependencies: { '@lwc/engine-dom': 'catalog:', prettier: 'catalog:' } });
    expect(filterByRule(lintJson(code), RULE_NAME)).toHaveLength(0);
  });

  it('passes when a dep uses its named catalog', () => {
    const code = depsJson({ devDependencies: { '@playwright/test': 'catalog:legacy' } });
    expect(filterByRule(lintJson(code), RULE_NAME)).toHaveLength(0);
  });

  it('passes when a dep uses a named catalog with a different range than the default catalog', () => {
    const lintBoth = createJsonLinter(RULE_NAME, packageJsonCatalogDeps, undefined, [
      { default: { prettier: '3.8.3' }, legacy: { prettier: '2.8.8' } }
    ]);
    const code = depsJson({ devDependencies: { prettier: 'catalog:legacy' } });
    expect(filterByRule(lintBoth(code), RULE_NAME)).toHaveLength(0);
  });

  it('errors when a cataloged devDependency uses a literal range, even one equal to the catalog range', () => {
    const code = depsJson({
      devDependencies: { '@lwc/engine-dom': '^9.0.0', prettier: '3.8.3' }
    });
    const errors = filterByRule(lintJson(code), RULE_NAME);
    expect(errors).toHaveLength(2);
    expect(errors.map(error => error.messageId)).toEqual(['mustUseCatalog', 'mustUseCatalog']);
    expect(errors[0].message).toContain('"catalog:"');
  });

  it('errors when a dep cataloged only in a named catalog uses a literal range', () => {
    const code = depsJson({ devDependencies: { '@playwright/test': '^1.64.1' } });
    const errors = filterByRule(lintJson(code), RULE_NAME);
    expect(errors).toHaveLength(1);
    expect(errors[0].messageId).toBe('mustUseCatalog');
    expect(errors[0].message).toContain('"catalog:legacy"');
  });

  it('errors when catalog: refers to a dep missing from the default catalog', () => {
    const code = depsJson({ devDependencies: { '@playwright/test': 'catalog:' } });
    const errors = filterByRule(lintJson(code), RULE_NAME);
    expect(errors).toHaveLength(1);
    expect(errors[0].messageId).toBe('missingCatalogEntry');
  });

  it('errors when catalog: refers to an unknown catalog name', () => {
    const code = depsJson({ devDependencies: { prettier: 'catalog:nope' } });
    const errors = filterByRule(lintJson(code), RULE_NAME);
    expect(errors).toHaveLength(1);
    expect(errors[0].messageId).toBe('missingCatalogEntry');
  });

  it('passes literal ranges for non-cataloged devDependencies and workspace deps', () => {
    const code = depsJson({
      devDependencies: { '@salesforce/some-local-pkg': 'workspace:*', lodash: '^4.17.21' }
    });
    expect(filterByRule(lintJson(code), RULE_NAME)).toHaveLength(0);
  });

  it('does not check runtime dependencies, which keep literal ranges for packed publishing', () => {
    const code = depsJson({
      dependencies: { '@lwc/engine-dom': '^9.0.0', prettier: 'catalog:' }
    });
    expect(filterByRule(lintJson(code), RULE_NAME)).toHaveLength(0);
  });

  it('applies to the root manifest', () => {
    const code = depsJson({ devDependencies: { '@lwc/engine-dom': '^9.0.0' } });
    const errors = filterByRule(lintJson(code, 'package.json'), RULE_NAME);
    expect(errors).toHaveLength(1);
    expect(errors[0].messageId).toBe('mustUseCatalog');
  });

  it('skips unrelated manifests', () => {
    const code = depsJson({ devDependencies: { '@lwc/engine-dom': '^9.0.0' } });
    expect(filterByRule(lintJson(code, 'some/other/package.json'), RULE_NAME)).toHaveLength(0);
  });
});
