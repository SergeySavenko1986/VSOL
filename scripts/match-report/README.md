# VirtualSoccer match report parser

Current implementation: `match-report-parser.js` (prototype 0.3.0; partial extraction output schema 1.0.0; normalized event envelope v2).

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
- `parseTeamStrengthChangeBreakdown(doc, options)` — reads both teams’ numeric strength modifiers from the `#pnts_1` / `#pnts_2` click handlers and actual plus/minus counters from the match header.
- `reconcileSources(graph, chronicle, roster, options)` — joins source representations conservatively.
- `parseMatchReport(html, options)` — runs all three extractors and reconciliation.

## Output contract and important limitations of prototype 0.3.0

- `parseMatchReport()` returns a **partial extraction result**, not a complete `reference/matches/<id>/match.json` object. Its root metadata is `result_type: "partial_extraction"`, `output_schema_version: "1.0.0"`, `event_schema_version: "2.0.0"`, and `parser_version`. The full match JSON uses its own root `schema_version` (currently `2.0.0`); these version fields are not interchangeable.
- The parser extracts the team strength-change breakdown for matches where numeric `#pnts_1` / `#pnts_2` handlers are present. Friendly matches may show only a text notice and no numeric breakdown.
- This version still does not parse the complete `RMp` / `jRMp` player objects or the full match passport/statistics/settings sections, and does not assemble the complete root structure of the reference `match.json`.
- Timeline player names are retained, but player IDs may remain null where the graph title does not expose IDs.
- Team assignment on the graph uses the vertical lane and requires `homeTeamId` / `awayTeamId`.
- Chronicle rows with blank minute/team cells keep those values null. No neighboring value is copied.
- Shootout attempts are represented as `penalty_attempt` and their attempt ordinal is stored in `details.attempt_number`; no shootout ordinal is treated as a match minute.
- Unknown rows and markers are returned in `unmatched_source_records` with diagnostics.
- Prototype 0.3.0 passed the manual browser regression run: **5/5 fixtures**. The run checks the partial-output metadata, event v2 envelope, injury and dismissal cases, shootout attempts, and team strength-change breakdown where applicable. This confirms only the covered regression cases, not universal compatibility with every match report or every HTML variant. Do not use it as a production parser or overwrite reference match JSON with its output without a separate review.
- The complete HTML document is not copied into the output JSON. Extracted raw titles, text and relevant attributes are embedded in `source_records`.

## Next validation steps

Expand the fixture set to cover more match types and HTML variants; compare extracted source records with independently verified match data; then extend parsing to the remaining passport, statistics, settings and player-object sections. Promote parser output into reference match JSON only after the relevant fields have been checked and the partial extraction result has been assembled into the full `match.json` contract.

## Browser fixture regression runner

A browser-only regression runner is available at `test-fixtures.browser.js`.

1. Open any VirtualSoccer page where DevTools is available.
2. Load/paste `match-report-parser.js` into the page context.
3. Load/paste `test-fixtures.browser.js`.
4. The runner fetches the five repository fixtures as text, parses them with the prototype, checks the team breakdown on four competitive-match fixtures, verifies that the friendly fixture has no numeric breakdown, and prints a `console.table` summary.
5. It throws on failed schema, injury, second-yellow-dismissal, or shootout assertions.

The runner is intended for a browser because the parser uses the native `DOMParser`. A Node.js runtime without a DOM implementation cannot execute this parser as-is.

The latest manual browser run passed all five fixtures (5/5). This is a regression check of the assertions implemented in the runner; it is not a substitute for broader validation against additional real match reports.
