/*
 * Browser-only fixture test runner for VSOLMatchReportParser 0.1.0.
 * Load match-report-parser.js first, then paste/run this file in DevTools.
 * The fixtures are fetched as data; no fixture scripts are executed.
 */
(async function runVSOLMatchReportFixtureTests() {
  "use strict";
  const base = "https://raw.githubusercontent.com/SergeySavenko1986/VSOL/main/";
  const fixtures = [
    { file: "Матч Азукарерос Гранма.txt", matchId: "302931", expectShootout: true },
    { file: "Матч Баракоа Гуантанамо.txt", matchId: "302927" },
    { file: "Матч Гальехо Цюрих Травма.txt", matchId: "injury-fixture", expectInjury: true },
    { file: "Матч Метростарс Вестерн КК.txt", matchId: "dismissal-fixture", expectSecondYellow: true },
    { file: "Матч Сьенфуэгос Флорида.txt", matchId: "302929", expectShootout: true }
  ];

  if (!window.VSOLMatchReportParser) {
    throw new Error("Сначала загрузите match-report-parser.js: VSOLMatchReportParser не найден.");
  }

  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const results = [];

  for (const fixture of fixtures) {
    const url = base + encodeURIComponent(fixture.file).replace(/%2F/g, "/");
    const response = await fetch(url, { cache: "no-store" });
    assert(response.ok, "Не удалось загрузить fixture: " + fixture.file + " (" + response.status + ")");
    const html = await response.text();
    const result = window.VSOLMatchReportParser.parseMatchReport(html, { matchId: fixture.matchId });

    assert(Array.isArray(result.events), fixture.file + ": events не является массивом");
    assert(Array.isArray(result.unmatched_source_records), fixture.file + ": нет unmatched_source_records");

    const requiredKeys = [
      "event_id", "sequence", "event_type", "minute", "added_time", "display_minute",
      "team_id", "player_id", "related_player_id", "related_event_ids", "details", "source_records"
    ];
    const badContract = result.events.filter(event =>
      requiredKeys.some(key => !Object.prototype.hasOwnProperty.call(event, key)) ||
      !Array.isArray(event.related_event_ids) ||
      !Array.isArray(event.source_records) ||
      !event.details || typeof event.details !== "object" || Array.isArray(event.details)
    );
    assert(badContract.length === 0, fixture.file + ": нарушен контракт события v2");

    const eventIds = result.events.map(event => event.event_id);
    assert(new Set(eventIds).size === eventIds.length, fixture.file + ": повторяются event_id");

    const allSourceIds = result.events.flatMap(event => event.source_records.map(source => source.source_record_id));
    assert(allSourceIds.every(Boolean), fixture.file + ": у source record отсутствует ID");

    const injuries = result.events.filter(event => event.event_type === "injury");
    const secondYellows = result.events.filter(event => event.event_type === "second_yellow");
    const reds = result.events.filter(event => event.event_type === "red_card");
    const shootout = result.events.filter(event => event.event_type === "penalty_attempt");

    if (fixture.expectInjury) {
      assert(injuries.length === 1, "Травма: ожидалось одно объединённое событие, получено " + injuries.length);
      const types = new Set(injuries[0].source_records.map(source => source.source_type));
      for (const sourceType of ["timeline_graph", "event_chronicle", "roster_annotation"]) {
        assert(types.has(sourceType), "Травма: отсутствует источник " + sourceType);
      }
      assert(injuries[0].minute === 89, "Травма: ожидалась 89-я минута");
      assert(injuries[0].details.duration_matches === 1, "Травма: не извлечена длительность в один матч");
      assert(injuries[0].details.left_team_short === true, "Травма: не сохранён признак игры в меньшинстве");
    }

    if (fixture.expectSecondYellow) {
      assert(secondYellows.length === 1, "Удаление: ожидалось одно событие second_yellow, получено " + secondYellows.length);
      assert(secondYellows[0].minute === 82, "Удаление: ожидалась 82-я минута");
      assert(secondYellows[0].details.dismissal === true, "Удаление: dismissal не равен true");
      assert(reds.length === 0, "Удаление второй жёлтой ошибочно классифицировано как прямая красная");
      const types = new Set(secondYellows[0].source_records.map(source => source.source_type));
      for (const sourceType of ["timeline_graph", "event_chronicle", "roster_annotation"]) {
        assert(types.has(sourceType), "Удаление: отсутствует источник " + sourceType);
      }
    }

    if (fixture.expectShootout) {
      assert(shootout.length > 0, fixture.file + ": не найдены попытки послематчевой серии пенальти");
      assert(shootout.every(event => event.minute === null && event.added_time === null && event.display_minute === null),
        fixture.file + ": попытка серии пенальти ошибочно получила игровую минуту");
      assert(shootout.every(event => Number.isInteger(event.details.attempt_number)),
        fixture.file + ": у попытки серии пенальти нет порядкового номера");
    }

    results.push({
      fixture: fixture.file,
      events: result.events.length,
      graphMarkers: result.diagnostics.counts.timeline_markers,
      chronicleRows: result.diagnostics.counts.chronicle_rows,
      rosterAnnotations: result.diagnostics.counts.roster_annotations,
      unmatched: result.unmatched_source_records.length,
      injuries: injuries.length,
      secondYellows: secondYellows.length,
      directReds: reds.length,
      shootoutAttempts: shootout.length,
      status: "PASS"
    });
  }

  console.table(results);
  window.VSOL_MATCH_REPORT_TEST_RESULTS = results;
  return results;
})().catch(error => {
  console.error("VSOL MATCH REPORT TESTS FAILED:", error);
  throw error;
});
