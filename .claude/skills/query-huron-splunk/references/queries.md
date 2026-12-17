# Monitoring queries

## Huron

Pass `catalog`, `schema` and Trino SQL in `query` to `execute_query`. Check the time column, types and available filters with `SHOW COLUMNS FROM catalog.schema.table` before adapting examples. Use a time predicate even with a row limit. For a historical interval include the start and exclude the end.

### PFT command events

Use `catalog=huron_iceberg` and `schema=events_data`. This example counts records for the default command event.

```sql
SELECT componentid, count(*) AS records
FROM huron_iceberg.events_data.pdp_productusage_rewritten
WHERE __time >= current_timestamp - INTERVAL '1' HOUR
  AND __time < current_timestamp
  AND eventname = 'vscodeExtension.executed'
GROUP BY componentid
ORDER BY records DESC
LIMIT 20
```

For a specific extension, filter by `productfeatureid` from its manifest. For an individual command, replace the event name predicate with `componentid = '<extension>.<command>'` to include custom event names. Check [PFT emission and local development behavior](../../../../docs/Telemetry.md#pftpdp) before diagnosing missing events. Row counts measure records, which may differ from event volume or unique users.

## Splunk

Use the approved API origin for the target environment from local monitoring configuration. Ask for the origin if unavailable. Do not use a browser search URL or include credentials. This preprod `query_splunk` check returns at most one match as a count.

```json
{
  "name": "query_splunk",
  "arguments": {
    "splunk_api_base_url": "<preprod-api-origin>",
    "query": "search index=coretest earliest=-1m | head 1 | stats count",
    "columns": ["count"]
  }
}
```

For a log search, substitute the authorized index and exact event text. Use this PFT example only if the index receives those events. Verify the index separately from Huron table access.

```spl
search index=<index> earliest=-15m latest=now "vscodeExtension.executed" | stats count
```

Request each output field in `columns` or the tool can return empty objects. Check the inner response for `status=success` and `partial_results=false`. If the MCP account cannot access the index, provide the scoped search for an authorized user to run in Splunk Web.
