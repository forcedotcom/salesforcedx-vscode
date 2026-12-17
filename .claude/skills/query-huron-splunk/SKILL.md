---
name: query-huron-splunk
description: Connect to Huron or Splunk through monitoring MCP, run read-only Trino SQL or SPL searches, and verify results. Use for log searches, PFT or PDP usage counts, extension command telemetry and missing events.
review: never
---

# Query Huron and Splunk

1. Identify the question, environment, time range, timezone and data source. Use Huron for structured aggregates and Splunk for indexed log searches. Confirm the table or index with the requester if the available context is ambiguous.
2. Check for `execute_query` or `query_splunk`. Follow [monitoring setup](../setup-moncloud-mcp/SKILL.md) for missing tools, sign-in errors or a client that cannot reload. Use the developer's authorized access. Keep credentials, raw identifiers and sensitive payloads out of shared output.
3. Use [query examples](references/queries.md) to build a bounded, read-only search. Run one query at a time. Select only the fields needed and prefer counts. Narrow the time range on timeout.
4. Report the source, interval, sanitized query, result and limitations. Check for tool errors, partial results, access restrictions, ingestion delay and incorrect filters before interpreting zero matches. Clearly label searches that still need to run.

Example request: `Count PFT records for the default VS Code command event by component in Huron over the past hour.`
