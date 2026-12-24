# Match report parser — fixture review 0.1.0

## Scope and method

This review covers the five HTML fixtures currently stored at the repository root:

- `Матч Азукарерос Гранма.txt`
- `Матч Баракоа Гуантанамо.txt`
- `Матч Гальехо Цюрих Травма.txt`
- `Матч Метростарс Вестерн КК.txt`
- `Матч Сьенфуэгос Флорида.txt`

The HTML was inspected for structural consistency and event variants. This is a static fixture/code review, not a completed browser execution of the JavaScript parser. Do not treat this document as a passing automated test report.

## Fixture structure

| Fixture | HTML bytes | Tables | Rows | `jRMp` constructors | `.qh` class occurrences |
|---|---:|---:|---:|---:|---:|
| Азукарерос — Гранма | 234,711 | 27 | 123 | 40 | 73 |
| Баракоа — Гуантанамо | 215,168 | 30 | 125 | 40 | 75 |
| Гальехо — Цюрих (травма) | 230,247 | 26 | 119 | 40 | 88 |
| Метростарс — Вестерн КК (вторая жёлтая) | 230,658 | 27 | 131 | 40 | 101 |
| Сьенфуэгос — Флорида | 297,476 | 30 | 153 | 40 | 115 |

All five inspected files contain both a graph area with `height:150px` and a «Хроника событий» section. Each has 40 `new jRMp(...)` constructor calls. The `.qh` occurrence count is not the graph-marker count: the class is also used by player-row annotations and other UI elements.

## Confirmed event variants

### Injury fixture: Гальехо — Цюрих

The same injury appears in three representations:

1. Player roster annotation: `img.qh[src="pics/inj2.gif"]`; title says the micro-injury lasts one match and the team is left short-handed.
2. Timeline graph marker: `.qh` with title containing the minute, player name, injury and the graph's own note.
3. Chronicle row: icon cell title «Травма»; text says the player received a micro-injury and there are no more substitutions.

The parser now classifies graph injury markers as `injury`, extracts the minute from the graph title, reads the chronicle row, and recognizes the roster icon. Reconciliation still needs runtime verification against this fixture.

### Dismissal fixture: Метростарс — Вестерн КК

The dismissal is a second-yellow dismissal, not a direct red card:

- Timeline title: «вторая желтая карточка».
- Chronicle icon title: «Вторая желтая карточка».
- Chronicle text: the player receives a second yellow and then a red card.
- Player-row annotation: second-yellow icon title says the team was left short-handed.

The normalized type must be `second_yellow`, with `details.dismissal=true`. Do not relabel this as a direct `red_card`. The parser normalizes `ё` to `е` during classification.

### Tactical marker variant

The injury fixture also contains graph titles «Все в атаку» at the end of the match. These are tactical-state markers, not unknown events. The graph classifier was expanded to recognize this wording.

### Shootout and match penalties

The Azucareros–Granma and Cienfuegos–Florida fixtures contain numerous penalty references. The classifier has a separate `penalty_attempt` path for post-match shootout rows; their attempt number belongs in `details.attempt_number`, never in the match-minute fields. The exact shootout row mapping still requires execution-based assertions.

## Code changes prompted by this review

- Added graph recognition for injury, second-yellow, red-card and broader tactical wording.
- Normalized Russian `ё` / `е` before event classification.
- Prevented roster annotation extraction from accepting icons that are not inside a player row with a player link.
- Prevented automatic reconciliation of events with unknown minutes.
- Tightened graph reconciliation so distinct graph markers at the same minute are not merged merely because their event types match.

## Known gaps — do not treat prototype as production-ready

1. The parser has not yet been executed in a real browser or DOM implementation against all five HTML fixtures.
2. Team IDs for chronicle rows with blank team cells need roster-based resolution; callers may supply `playerTeamById`.
3. Timeline player names are not yet resolved to player IDs from the `RMp` data.
4. The full `RMp` / `jRMp` objects, match passport, match settings and team statistics are not parsed yet.
5. Shootout attempts, multiple substitutions inside one graph marker, and source-to-event links need automated expected-result tests.
6. Injury/card roster icons and graph markers may be in different DOM containers; their reconciliation must be verified with player ID and minute, and ambiguous matches must remain separate.
7. A DOM selector such as `tr:has(...)` is retained only as a descriptive source selector in the JSON; implementation uses DOM traversal and does not depend on CSS `:has()` support.

## Acceptance criteria for the next test pass

- Run the parser on every fixture and store outputs outside the reference set until reviewed.
- Assert the injury fixture produces one injury event with all available source records and preserves duration / short-handed state.
- Assert the dismissal fixture produces one `second_yellow` dismissal, not a direct red card, with source records from graph, chronicle and player annotation where matching is unambiguous.
- Assert shootout attempt numbers are sequential per team and match-minute fields remain null.
- Assert every event uses the v2 top-level contract and all source record IDs are unique.
- Compare normalized output with a manually checked expected event list before promoting any result to `reference/matches`.
