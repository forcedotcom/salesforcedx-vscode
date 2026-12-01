# salesforcedx-vscode-apex-log Context

Execute anonymous, retrieve logs, manage trace flags.

## Language

**Anonymous Apex**:
Script in language `apex-anon` (`.apex`). Not an Apex class.
_Avoid_: Apex file, anonymous class, `.cls` used as a script

**Execute and Open Log**:
The CodeLens, command palette, and editor context use `sf.anon.apex.execute.document` to run the whole script.
`sf.anon.apex.execute.selection` runs the highlighted text with the same log behavior.
