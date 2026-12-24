/*
 * Browser-only fixture test runner for VSOLMatchReportParser 0.3.0.
 * Load match-report-parser.js first, then paste/run this file in DevTools.
 * The fixtures are fetched as data; no fixture scripts are executed.
 */
(async function runVSOLMatchReportFixtureTests() {
  "use strict";
  const base = "https://raw.githubusercontent.com/SergeySavenko1986/VSOL/main/";
  const fixtures = [
    { file: "Матч Азукарерос Гранма.txt", matchId: "302931", expectShootout: true, expectTeamBreakdown: true },
    { file: "Матч Баракоа Гуантанамо.txt", matchId: "302927", expectTeamBreakdown: true },
    { file: "Матч Гальехо Цюрих Травма.txt", matchId: "injury-fixture", expectInjury: true, expectNoTeamBreakdown: true },
    { file: "Матч Метростарс Вестерн КК.txt", matchId: "dismissal-fixture", expectSecondYellow: true, expectTeamBreakdown: true },
    { file: "Матч Сьенфуэгос Флорида.txt", matchId: "302929", expectShootout: true, expectTeamBreakdown: true }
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

    assert(result.result_type === "partial_extraction", fixture.file + ": неверно обозначен тип результата");
    assert(result.output_schema_version === "1.0.0", fixture.file + ": неверная версия схемы результата извлечения");
    assert(result.event_schema_version === "2.0.0", fixture.file + ": неверная версия конверта событий");
    assert(!Object.prototype.hasOwnProperty.call(result, "schema_version"), fixture.file + ": частичный результат ошибочно помечен версией полной match.json");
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

    const breakdown = result.match_evaluation && result.match_evaluation.team_strength_change_breakdown;
    if (fixture.expectTeamBreakdown) {
      assert(breakdown && breakdown.status === "parsed", fixture.file + ": не разобрана командная расшифровка");
      for (const side of ["home", "away"]) {
        const team = breakdown[side];
        assert(team && Number.isInteger(team.team_id), fixture.file + ": не определён team_id для " + side);
        for (const key of ["power_rating", "team_value", "competition", "game_morale", "score_margin",
          "formation_optimality", "squad_optimality", "calculated_total"]) {
          assert(typeof team[key] === "number", fixture.file + ": не извлечено " + key + " для " + side);
        }
        assert(Number.isInteger(team.actual_gained), fixture.file + ": не извлечён actual_gained для " + side);
        assert(Number.isInteger(team.actual_lost), fixture.file + ": не извлечён actual_lost для " + side);
        const sum = ["power_rating", "team_value", "competition", "game_morale", "score_margin",
          "formation_optimality", "squad_optimality", "growth_prospect", "decline_prospect"]
          .map(key => team[key]).filter(value => value != null).reduce((a, b) => a + b, 0);
        assert(Math.abs(sum - team.calculated_total) < 0.001,
          fixture.file + ": сумма компонентов не совпадает с calculated_total для " + side);
      }
      assert(result.match_evaluation.strength_points &&
        result.match_evaluation.strength_points.home === breakdown.home.actual_gained - breakdown.home.actual_lost &&
        result.match_evaluation.strength_points.away === breakdown.away.actual_gained - breakdown.away.actual_lost,
        fixture.file + ": strength_points не согласованы с фактическими счётчиками");
    }
    if (fixture.expectNoTeamBreakdown) {
      assert(breakdown && breakdown.status === "not_applicable_or_unavailable",
        fixture.file + ": ожидалось отсутствие числовой разбивки (товарищеский матч)");
      assert(result.match_evaluation.strength_points === null,
        fixture.file + ": нельзя вычислять командные баллы при отсутствии числовых счётчиков");
    }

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
      teamBreakdown: breakdown ? breakdown.status : "missing",
      status: "PASS"
    });
  }

  // Полная контрольная выгрузка чисел командной расшифровки для ручной сверки с отчётами.
  const breakdownRows = [];
  const breakdownDiagnostics = [];
  for (const fixture of fixtures) {
    if (!fixture.expectTeamBreakdown) continue;
    const url = base + encodeURIComponent(fixture.file).replace(/%2F/g, "/");
    const response = await fetch(url, { cache: "no-store" });
    assert(response.ok, "Не удалось повторно загрузить fixture для числовой выгрузки: " + fixture.file);
    const html = await response.text();
    const parsed = window.VSOLMatchReportParser.parseMatchReport(html, { matchId: fixture.matchId });
    const breakdown = parsed.match_evaluation.team_strength_change_breakdown;
    for (const side of ["home", "away"]) {
      const team = breakdown && breakdown[side];
      if (!team) continue;
      breakdownRows.push({
        fixture: fixture.file,
        side,
        team_id: team.team_id,
        power_rating: team.power_rating,
        team_value: team.team_value,
        competition: team.competition,
        game_morale: team.game_morale,
        score_margin: team.score_margin,
        formation_optimality: team.formation_optimality,
        squad_optimality: team.squad_optimality,
        growth_prospect: team.growth_prospect,
        decline_prospect: team.decline_prospect,
        calculated_total: team.calculated_total,
        best_player_bonus: team.best_player_bonus,
        actual_gained: team.actual_gained,
        actual_lost: team.actual_lost,
        unavailable_fields: (team.unavailable_fields || []).join(", ")
      });
    }
    for (const diagnostic of (breakdown && breakdown.diagnostics) || []) {
      breakdownDiagnostics.push({ fixture: fixture.file, ...diagnostic });
    }
  }

  console.log("ПОЛНАЯ ЧИСЛОВАЯ ВЫГРУЗКА TEAM STRENGTH BREAKDOWN:");
  console.table(breakdownRows);
  console.log("ДИАГНОСТИКИ TEAM STRENGTH BREAKDOWN:");
  console.table(breakdownDiagnostics);
  window.VSOL_TEAM_STRENGTH_BREAKDOWN_DATA = breakdownRows;
  window.VSOL_TEAM_STRENGTH_BREAKDOWN_DIAGNOSTICS = breakdownDiagnostics;
  console.log("Для копирования: copy(window.VSOL_TEAM_STRENGTH_BREAKDOWN_DATA)");
  console.log("Для копирования диагностик: copy(window.VSOL_TEAM_STRENGTH_BREAKDOWN_DIAGNOSTICS)");

  console.table(results);
  window.VSOL_MATCH_REPORT_TEST_RESULTS = results;
  return results;
})().catch(error => {
  console.error("VSOL MATCH REPORT TESTS FAILED:", error);
  throw error;
});
