/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { parseStringPromise } from 'xml2js';
import { encodeBody } from '../../src/execute/utils';

describe('encodeBody for execute request', () => {
  const accessToken = '0000000000x189';

  it('should correctly return encoded body given the parameters', () => {
    const actionBody = 'System.assert(true);';
    const encodedBody = encodeBody(accessToken, actionBody);
    expect(encodedBody).toMatchSnapshot();
  });

  it.each([false, true])(
    'preserves SOAP namespaces when the proxy replaces SessionHeader (explicit namespace: %s)',
    async explicitNamespace => {
      const apexNamespace = 'http://soap.sforce.com/2006/08/apex';
      const soapNamespace = 'http://schemas.xmlsoap.org/soap/envelope/';
      const sessionHeader = `<SessionHeader${explicitNamespace ? ` xmlns="${apexNamespace}"` : ''}><sessionId>server-session</sessionId></SessionHeader>`;
      const forwardedBody = encodeBody('web-console-managed', "System.debug('hello, world');")
        .replaceAll(/<(?:\w+:)?SessionHeader\b[^>]*>[\s\S]*?<\/(?:\w+:)?SessionHeader>/g, '')
        .replace(/<env:Header\b[^>]*>/, `$&${sessionHeader}`);

      expect(forwardedBody).not.toContain('web-console-managed');
      expect(await parseStringPromise(forwardedBody, { xmlns: true, explicitArray: false })).toMatchObject({
        'env:Envelope': {
          $ns: { uri: soapNamespace, local: 'Envelope' },
          'env:Header': {
            $ns: { uri: soapNamespace, local: 'Header' },
            SessionHeader: {
              $ns: { uri: apexNamespace, local: 'SessionHeader' },
              sessionId: { $ns: { uri: apexNamespace, local: 'sessionId' }, _: 'server-session' }
            },
            'apex:DebuggingHeader': {
              $ns: { uri: apexNamespace, local: 'DebuggingHeader' },
              'apex:debugLevel': { $ns: { uri: apexNamespace, local: 'debugLevel' }, _: 'DEBUGONLY' }
            }
          },
          'env:Body': {
            $ns: { uri: soapNamespace, local: 'Body' },
            executeAnonymous: {
              $ns: { uri: apexNamespace, local: 'executeAnonymous' },
              apexcode: { $ns: { uri: apexNamespace, local: 'apexcode' }, _: "System.debug('hello, world');" }
            }
          }
        }
      });
    }
  );

  it('should correctly return encoded body given parameters with characters that must be escaped', () => {
    const actionBody = 'System.assert(true);\n// > & < & \'"\' "\'"';
    const encodedBody = encodeBody(accessToken, actionBody);
    expect(encodedBody).toMatchSnapshot();
  });

  it('should use a custom debugLevel when provided', () => {
    const encodedBody = encodeBody(accessToken, 'System.assert(true);', 'DETAIL');
    expect(encodedBody).toContain(
      '<apex:DebuggingHeader><apex:debugLevel>DETAIL</apex:debugLevel></apex:DebuggingHeader>'
    );
  });

  it('should use categories when debugCategories are provided', () => {
    const encodedBody = encodeBody(accessToken, 'System.assert(true);', undefined, [
      { category: 'Apex_code', level: 'FINEST' },
      { category: 'Db', level: 'FINE' }
    ]);
    expect(encodedBody).toContain(
      '<apex:DebuggingHeader>' +
        '<apex:categories><apex:category>Apex_code</apex:category><apex:level>FINEST</apex:level></apex:categories>' +
        '<apex:categories><apex:category>Db</apex:category><apex:level>FINE</apex:level></apex:categories>' +
        '</apex:DebuggingHeader>'
    );
    expect(encodedBody).not.toContain('<apex:debugLevel>');
  });

  it('should prefer categories over debugLevel when both are provided', () => {
    const encodedBody = encodeBody(accessToken, 'System.assert(true);', 'DETAIL', [
      { category: 'Apex_code', level: 'FINEST' }
    ]);
    expect(encodedBody).toContain('<apex:category>Apex_code</apex:category>');
    expect(encodedBody).not.toContain('<apex:debugLevel>');
  });
});
