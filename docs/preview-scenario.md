# Preview a scenario before publication

Run the preview from Core with Node.js 24 and a stable local Library checkout or design copy.

```powershell
node scripts/preview-scenario.cjs ../Library midway-1942 ../midway-designer-preview.html
```

Choose a new .html file in an existing directory outside Library. The command creates that file exclusively. It exits with status 1 for a content or output error and 2 for incorrect arguments. A rejected scenario produces no report. Keep outputs in a private local directory. The report shows the opening composition of both sides, including deployments a player might have no access to. Do not serve or share it with players.

Open the generated file directly in a browser. The report contains the scenario version and Core definition SHA-256, declared objectives and asset references, and the opening rosters for supported modes and host sides. Modes or host sides that share the same composition use the same roster. Each side lists its surface and airfield entries and its aircraft groups by initial base, with quantities and totals. The report describes the opening composition and omits coordinates, opening orders, and later game state.

Search by name, historical designation, affiliation, assignment, or ID. Every term must appear somewhere in a matching entry. Group totals describe the full roster as you filter. Expand **Unit references** to see the scenario ID, catalog type ID, and qualified Core instance key. The entry's local instance ID appears in the disclosure label. Historical formation, when supplied, appears alongside the other historical fields. Aircraft show their initial base separately. Colors come from the resolved visual profile (face, then ink). A unit from a Library revision without a profile uses neutral preview colors.

The command uses the same resolved definition and initial states as the [scenario comparison](compare-scenarios.md), through the production Midway adapter. Current support covers aeronaval.midway rules v1. The HTML embeds escaped text, the resolved path geometry, and the preview's own styles and filter. The browser does not need a server or any network resources. Use the report with [validation](validate-scenario.md) and [comparison](compare-scenarios.md) to review a [local draft](create-scenario-draft.md) before publication.
