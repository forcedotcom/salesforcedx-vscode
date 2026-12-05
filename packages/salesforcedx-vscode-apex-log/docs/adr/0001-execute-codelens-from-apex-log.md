# Execute CodeLens from Apex Log, not Jorje

Jorje emits Execute (`sf.anon.apex.run.delegate`) and Debug on Anonymous Apex. Web lacks Jorje. Apex Log supplies the execution CodeLens on `apex-anon` in both environments. Execution opens the log the same way from the CodeLens, command palette, and editor context. Desktop Apex middleware drops LS Execute lens to prevent duplication. Debug and `debug.delegate` remain LS-owned. Handler for `run.delegate` deleted—leftover lenses become dead clicks (swallow regression vs silent duplicate Execute).

**Considered**: change Jorje (LS+extension release); keep `run.delegate` as backstop (hides duplicate-lens regression); Apex Log lens on `apex` as well (out of scope).
