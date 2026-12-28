// ============================================================
// ЭКСПОРТ ТРЁХ МАКСИМАЛЬНЫХ СТИЛЕВЫХ ПРИБАВОК СОПЕРНИКОВ
// Проект: Предматчевый анализ соперника
//
// Источник: window.VSOL_BLACK_LEOPARDS_HISTORY
// Обрабатывает все 571 матча Блэк Леопардс.
// Для соперника каждого матча сортирует шесть средневзвешенных
// прибавок по убыванию и экспортирует три максимальные.
//
// Результат: CSV для Excel (UTF-8 BOM, разделитель ;).
// ============================================================

(() => {
    const DATA = window.VSOL_BLACK_LEOPARDS_HISTORY;
    const OWN_TEAM_ID = "3258";
    const EXPECTED_MATCHES = 571;

    if (!DATA?.reports) {
        console.error("Не найдены данные VSOL_BLACK_LEOPARDS_HISTORY.");
        return;
    }

    const reports = Object.values(DATA.reports);

    if (reports.length !== EXPECTED_MATCHES) {
        console.error(
            `Ожидалось ${EXPECTED_MATCHES} матчей, найдено ${reports.length}. Экспорт остановлен.`
        );
        return;
    }

    const rows = [];
    const errors = [];

    for (const report of reports) {
        const ownTeam = (report.teams || []).find(
            team => String(team.id) === OWN_TEAM_ID
        );

        if (!ownTeam) {
            errors.push({
                matchId: report.matchId,
                error: "Не найден Блэк Леопардс"
            });
            continue;
        }

        const opponent = (report.teams || []).find(
            team => String(team.id) !== OWN_TEAM_ID
        );

        if (!opponent) {
            errors.push({
                matchId: report.matchId,
                error: "Не найден соперник"
            });
            continue;
        }

        const bonuses = opponent.bonuses;

        if (!bonuses || Object.keys(bonuses).length !== 6) {
            errors.push({
                matchId: report.matchId,
                error: "Нет полного набора из шести прибавок"
            });
            continue;
        }

        const values = Object.values(bonuses);

        if (!values.every(value => Number.isFinite(Number(value)))) {
            errors.push({
                matchId: report.matchId,
                error: "Некорректные значения прибавок"
            });
            continue;
        }

        const sorted = values
            .map(Number)
            .sort((a, b) => b - a);

        rows.push({
            matchId: report.matchId,
            season: report.season,
            day: report.day,
            date: report.date,
            tournament: report.tournament,
            tour: report.tour,
            opponentId: opponent.id,
            opponentName: opponent.name,
            style1: sorted[0],
            style2: sorted[1],
            style3: sorted[2]
        });
    }

    console.log("=== РЕЗУЛЬТАТ ПОДГОТОВКИ ===");
    console.log({
        найденоОтчётов: reports.length,
        подготовленоСтрок: rows.length,
        ошибок: errors.length
    });

    if (errors.length) {
        console.error("Ошибки обработки:");
        console.table(errors);
        console.error("Экспорт остановлен, чтобы не потерять матчи.");
        return;
    }

    rows.sort((a, b) =>
        Number(a.season) - Number(b.season) ||
        Number(a.day) - Number(b.day) ||
        Number(a.matchId) - Number(b.matchId)
    );

    const headers = [
        "ID матча",
        "Сезон",
        "Игровой день",
        "Дата",
        "Турнир",
        "Тур",
        "ID соперника",
        "Соперник",
        "Стиль 1, %",
        "Стиль 2, %",
        "Стиль 3, %"
    ];

    const formatNumber = value =>
        Number(value).toFixed(4).replace(".", ",");

    const escapeCSV = value => {
        const text = String(value ?? "");
        return `"${text.replace(/"/g, '""')}"`;
    };

    const csvRows = [
        headers.map(escapeCSV).join(";"),
        ...rows.map(row => [
            row.matchId,
            row.season,
            row.day,
            row.date,
            row.tournament,
            row.tour,
            row.opponentId,
            row.opponentName,
            formatNumber(row.style1),
            formatNumber(row.style2),
            formatNumber(row.style3)
        ].map(escapeCSV).join(";"))
    ];

    const csv = "\uFEFF" + csvRows.join("\r\n");
    const blob = new Blob(
        [csv],
        { type: "text/csv;charset=utf-8;" }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "Соперники_Блэк_Леопардс_571_матч.csv";

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 10000);

    console.log("=== ЭКСПОРТ ЗАВЕРШЁН ===");
    console.log({
        строкВФайле: rows.length,
        столбцов: headers.length,
        файл: "Соперники_Блэк_Леопардс_571_матч.csv"
    });

    console.log("Первые пять строк:");
    console.table(rows.slice(0, 5));
})();
