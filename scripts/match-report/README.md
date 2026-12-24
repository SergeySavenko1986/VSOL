# VirtualSoccer match report parser

Current implementation: `match-report-parser.js` (prototype 0.1.0).

## Browser usage

1. Open the match report in the browser.
2. Load the parser source in the page context (for example, paste it into DevTools or load it as a local script).
3. Run:

```javascript
const html = document.documentElement.outerHTML;

const result = VSOLMatchReportParser.parseMatchReport(html, {
  matchId: 330259,
  homeTeamId: 15173,
  awayTeamId: 330
});

console.log(result);
copy(JSON.stringify(result, null, 2));
```

For another match, change `matchId`, `homeTeamId`, and `awayTeamId`. If team IDs are not known, leave them out: the parser will preserve unknown team IDs as null rather than guessing.

## Public API

- `parseTimelineGraph(doc, options)` — reads `.qh[title]` markers from the graph.
- `parseEventChronicle(doc, options)` — reads the rows below the «Хроника событий» heading.
- `parseRosterAnnotations(doc, options)` — reads card and injury icons from player rows.
- `reconcileSources(graph, chronicle, roster, options)` — joins source representations conservatively.
- `parseMatchReport(html, options)` — runs all three extractors and reconciliation.

## Important limitations of prototype 0.1.0

- This first pass extracts event data and roster annotations; it does not yet parse the complete `RMp` / `jRMp` player objects or the full match passport/statistics/settings sections.
- Timeline player names are retained, but player IDs may remain null where the graph title does not expose IDs.
- Team assignment on the graph uses the vertical lane and requires `homeTeamId` / `awayTeamId`.
- Chronicle rows with blank minute/team cells keep those values null. No neighboring value is copied.
- Shootout attempts are represented as `penalty_attempt` and their attempt ordinal is stored in `details.attempt_number`; no shootout ordinal is treated as a match minute.
- Unknown rows and markers are returned in `unmatched_source_records` with diagnostics.
- Reconciliation is intentionally conservative, but this prototype has not yet been validated by executing it against all six repository HTML fixtures. Do not use it as a production parser or overwrite the reference match JSON with its output yet.
- The complete HTML document is not copied into the output JSON. Extracted raw titles, text and relevant attributes are embedded in `source_records`.

## Next validation step

Run the parser against the six HTML files in the repository, compare the extracted source records with the known event logs, fix mismatches, and only then promote the output into reference match JSON files.
