# @salesforce/vscode-i18n

Internationalization (i18n) library for Salesforce VS Code extensions. It provides English and Japanese message bundles, fallback to English, and compile-time checking of message keys and printf-style arguments.

## Installation

```bash
npm install @salesforce/vscode-i18n
```

## Usage

Keep English messages, Japanese translations, and localization setup in separate files, as the extensions in this repository do:

```text
src/
  messages/
    i18n.ts
    i18n.ja.ts
    index.ts
```

### Define English messages

In `src/messages/i18n.ts`, use `as const` to preserve message literals so TypeScript can infer argument types:

```typescript
export const messages = {
  greeting: 'Hello %s',
  userStats: 'User %s has %d points'
} as const;

export type MessageKey = keyof typeof messages;
```

### Add Japanese translations

In `src/messages/i18n.ja.ts`, derive keys from the English messages. Translations can be partial; missing translations fall back to English.

```typescript
import { type MessageKey } from './i18n';

export const messages: Partial<Record<MessageKey, string>> = {
  greeting: 'こんにちは %s',
  userStats: 'ユーザー %s は %d ポイントを持っています'
};
```

Keep placeholder types and order consistent with the English message. Translation placeholders are not checked against the English placeholders by TypeScript.

### Create the localization object

In `src/messages/index.ts`, call `createNls` once with a unique name for the extension:

```typescript
import { createNls } from '@salesforce/vscode-i18n';
import * as vscode from 'vscode';
import { messages as enMessages } from './i18n';
import { messages as jaMessages } from './i18n.ja';

export const nls = createNls({
  instanceName: 'my-extension',
  messages: enMessages,
  jaMessages,
  locale: vscode.env.language
});
```

Omit `jaMessages` if the extension has no Japanese translations. Language servers and other Node.js consumers without access to `vscode` can omit the `vscode` import and `locale` option to use the environment locale.

### Localize messages

Import the shared `nls` object from other files in `src`:

```typescript
import { nls } from './messages';

nls.localize('greeting', 'World');
nls.localize('userStats', 'John', 150);

// TypeScript rejects these calls:
// nls.localize('unknownKey');
// nls.localize('greeting', 123);
// nls.localize('userStats', 'John');
```

## Locale selection and fallback

`createNls` selects the locale in this order:

1. An explicit `locale` of `en` or `ja`.
2. In Node.js, a supported `locale` from the `VSCODE_NLS_CONFIG` environment variable.
3. English (`en`).

Unsupported explicit locales fall through to the environment locale, then English. Malformed or unsupported environment values are ignored. Web extensions should pass `vscode.env.language`; web builds do not read `VSCODE_NLS_CONFIG`.

Japanese messages fall back to the English bundle for untranslated keys. If a key is missing from both bundles, localization logs a warning and returns a missing-label message containing the key.

Services are cached by `instanceName`. The first call for a name fixes its locale for the session; later calls with the same name do not change it.

## Message argument types

`createNls` infers keys and argument tuples from the English message literals:

| Placeholder | Argument type |
| --- | --- |
| `%s` | `string` |
| `%d`, `%i`, `%f` | `number` |
| `%j` | Any value |
| `%%` | No argument |

Formatting uses Node.js `util.format`, but argument checking supports only the placeholders listed above, not every `util.format` specifier. With no arguments, the message is returned unchanged, including any `%%` sequences. Type checking adds no runtime checks; message lookup and formatting still run at runtime.

For APIs that need the inferred tuple or localization object type, the package exports `MessageArgs` and `Nls`:

```typescript
import { type MessageArgs, type Nls } from '@salesforce/vscode-i18n';
import { messages } from './messages/i18n';

type UserStatsArgs = MessageArgs<'userStats', typeof messages>; // [string, number]
type ExtensionNls = Nls<typeof messages>;
```

## Editor hover and navigation

The TypeScript language service plugin shows English message text when hovering over the key in `nls.localize('key')` or `coerceMessageKey('key')`. Go to Definition navigates to the English message declaration.

1. Add the plugin to your `tsconfig.json`:

   ```json
   {
     "compilerOptions": {
       "plugins": [{ "name": "@salesforce/vscode-i18n/tsPlugin" }]
     }
   }
   ```

2. In VS Code, run **TypeScript: Select TypeScript Version** and choose **Use Workspace Version**.

The plugin reads `export const messages = { ... }` from a `messages/i18n.ts` file within the package. The `src/messages/i18n.ts` layout above works without additional configuration.

## Low-level API

Use `createNls` for the extension setup above. `LocalizationService` and its `messageBundleManager.registerMessageBundle` method are also exported for manual bundle registration, but `LocalizationService.localize` does not enforce message keys or argument types on its own.

The package also exports these constants:

- `DEFAULT_LOCALE`: `en`.
- `LOCALE_JA`: `ja`.
- `MISSING_LABEL_MSG`: The prefix used when a message key cannot be found.

## License

BSD-3-Clause

## Support

For issues or questions, [file an issue](https://github.com/forcedotcom/salesforcedx-vscode/issues).
