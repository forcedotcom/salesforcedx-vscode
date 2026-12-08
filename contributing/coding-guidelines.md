# Coding Guidelines

When possible, the following are enforced through the code formatter
(Prettier.js) and eslint rules.

---

## Indentation

We use spaces, not tabs. [automatic]

## Names

- Use PascalCase for `type` names [automatic]
- Use UPPERCASE_WITH_SPACES for `enum` values and non-local constants
- Use camelCase for `function` names [automatic]
- Use camelCase for `method` names
- Use camelCase for `property` names and `local variables`
- Use whole words in names when possible
- Use camelCase for file names [automatic]

## Conventions

- Create a folder for each major subarea

## Comments

- Use sparingly since comments always become outdated quickly.
- If you must, use JSDoc style comments.

## Strings

- Use 'single quotes' [automatic]
- All strings visible to the user need to be externalized in a `messages.ts` file.

## null and undefined

Use `undefined`, do not use `null`.

## URI paths in extension source

Keep URIs intact so operations work with virtual filesystems and across platforms. `local/no-uri-fs-path` recommends URI-safe alternatives.

At a native filesystem or process boundary that requires an OS path, suppress only the conversion line and explain the requirement:

```ts
// eslint-disable-next-line local/no-uri-fs-path -- Native process requires an OS path.
const executablePath = executableUri.fsPath;
```
