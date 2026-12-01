`src/attributeValueSchemas.ts` owns closed string values and their description/default annotations; completion, hover and literal diagnostics consume that same schema.
Bundled catalog JSON remains upstream provenance, not executable English: schema documentation supersedes catalog prose only for modeled attributes.
`test/attributeValueSchemas.test.ts` audits catalog candidates and records why open, composite, collection, boolean, read-only or ambiguous properties are not strict enums.
