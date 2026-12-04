# Effect 3 services telemetry

Owns the native Effect 3 SDK and its original OpenTelemetry `Resource` identifier.

The services extension supplies plain OpenTelemetry configuration and its existing exporters. Each caller's Effect 3 scope owns SDK acquisition, tracing, flushing, and shutdown. No Effect 4 values cross into that scope.

Keep this dependency boundary separate from `@salesforce/vscode-services/v2`. An OpenTelemetry V3 alias inside the V2 types package would resolve its `effect` peer against Effect 4. Re-exporting an independent copy of `Resource` can also change its unique-symbol identity when npm resolves different peers.
