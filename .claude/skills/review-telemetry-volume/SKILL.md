---
name: review-telemetry-volume
description: Review production telemetry volume from Effect spans, runtime boundaries, and exporter filters.
review: always
review-complexity: medium
---

1. Scan the diff for changed spans, Effect runtime calls (`runFork`, `runPromise`, wrappers), repeatable callers, and exporter filters. Stop if none apply.
2. Trace each affected path from trigger to exporter. Check execution frequency (per command, message, request, file, poll, or retry), span parentage across runtime boundaries, and export eligibility under the current filter. Follow unchanged callers or helpers as needed.
3. Report new or amplified production exports that scale with routine activity or retries. Cite the changed file:line, trigger, span, and export condition. A runtime call or root span alone is not a finding. If parentage or eligibility is uncertain, identify what to verify.

Preserve local tracing by default. Recommend `telemetryIgnore: true` when a span is useful locally but should stay out of production. Recommend `Effect.fnUntraced` only with a concrete reason to remove local tracing too (e.g. an output-channel append whose timing adds no diagnostic value). For useful production signals, prefer one outcome per operation over one span per callback.
