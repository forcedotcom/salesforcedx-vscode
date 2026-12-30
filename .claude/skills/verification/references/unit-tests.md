---
description: Running unit tests
---

# Unit Tests

Vitest unit tests: typically under `test/unit`.

From the repository root:

- All suites: `pnpm test`
- Single package: `pnpm --filter <package-name> test`
- Single file: `pnpm --filter <package-name> run test -- test/unit/path/to/file.test.ts`

Permission to run unit tests without asking: always.
