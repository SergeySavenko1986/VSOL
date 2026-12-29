(async () => {
    const TEAM_ID = "3258";
    const DELAY = 350;

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const clean = el => (el?.innerText || "").replace(/\s+/g, " ").trim();

    const STYLE_MAP = {
        "Бей-беги": { Ск: 10, Г: 4, Пд: 6 },
        "Британский": { Ск: 6, Г: 10, Пд: 4 },
        "Катеначчо": { Ск: 4, Г: 6, Пд: 10 },
        "Спартаковский": { Пк: 10, Д: 6, Км: 4 },
        "Тики-така": { Пк: 6, Д: 4, Км: 10 },
        "Бразильский": { Пк: 4, Д: 10, Км: 6 }
    };

    const OPTIMIZATION2_TITLE =
        "Соотношение силы игравшего состава к рейтингу команды";

    function classifyMotivation(optimization2) {
        if (optimization2 < 80) return "Немотивированная игра";
        if (optimization2 < 105) return "Нормальная игра";
        return "Мотивированная игра";
    }

    // Сохраняем прогресс между запусками
    const DATA = window.VSOL_BLACK_LEOPARDS_HISTORY ||= {
        teamId: TEAM_ID,
        seasons: [],
        matches: [],
        reports: {},
        errors: [],
        startedAt: new Date().toISOString(),
        completed: false
    };

    const fetchDoc = async url => {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${url}`);
        }
        const html = await response.text();
        return new DOMParser().parseFromString(html, "text/html");
    };

    // ==================================================
    // 1. ОПРЕДЕЛЕНИЕ ДОСТУПНЫХ СЕЗОНОВ
    // ==================================================

    console.log("=== 1. ПОЛУЧЕНИЕ СПИСКА СЕЗОНОВ ===");

    const baseDoc = await fetchDoc(`/roster_m.php?num=${TEAM_ID}`);

    const seasonValues = [
        ...baseDoc.querySelectorAll('select[name="season"] option')
    ]
        .map(o => Number(o.value))
        .filter(Number.isFinite);

    const currentSeason = seasonValues.length
        ? Math.max(...seasonValues)
        : 80;

    const firstSeason = currentSeason - 9;

    const seasons = Array.from(
        { length: 10 },
        (_, i) => currentSeason - i
    );

    DATA.seasons = seasons;

    console.log({
        currentSeason,
        firstSeason,
        seasons
    });

    // ==================================================
    // 2. СБОР ИСТОРИИ МАТЧЕЙ
    // ==================================================

    console.log("=== 2. СБОР ИСТОРИИ МАТЧЕЙ ===");

    const matchMap = new Map();

    for (const season of seasons) {
        console.log(`Загружаем сезон ${season}...`);

        const doc = await fetchDoc(
            `/roster_m.php?num=${TEAM_ID}&season=${season}`
        );

        const table = [...doc.querySelectorAll("table.tbl")]
            .find(t =>
                t.querySelectorAll('a[href*="viewmatch.php"]').length > 5
            );

        if (!table) {
            DATA.errors.push({
                stage: "history",
                season,
                error: "Не найдена таблица истории матчей"
            });
            continue;
        }

        let completed = 0;

        for (const row of [...table.rows].slice(1)) {
            const cells = row.cells;
            if (!cells || cells.length < 11) continue;

            const matchLink = cells[10]?.querySelector(
                'a[href*="viewmatch.php"]'
            );

            if (!matchLink) continue;

            const score = clean(cells[10]);

            // Исключаем будущие матчи
            if (score === "?:?") continue;

            const url = new URL(
                matchLink.getAttribute("href"),
                location.origin
            );

            const matchId = url.searchParams.get("match_id");
            const day = url.searchParams.get("day");

            if (!matchId || !day) continue;

            // Ограничение по дате назначения менеджера
            const matchSeason = season;
            const matchDay = Number(day);

            if (
                matchSeason < 11 ||
                (matchSeason === 11 && matchDay <= 218)
            ) continue;

            const opponentLink = cells[7]?.querySelector(
                'a[href*="roster.php?num="]'
            );

            const opponentUrl = opponentLink
                ? new URL(opponentLink.getAttribute("href"), location.origin)
                : null;

            const match = {
                matchId,
                day,
                season,
                date: clean(cells[0]),
                tournament: clean(cells[2]),
                tour: clean(cells[3]),
                result: clean(cells[4]),
                homeAway: clean(cells[5]),
                opponentName: clean(opponentLink),
                opponentId: opponentUrl?.searchParams.get("num") || null,
                historicalStyle: cells[9]?.querySelector("img")?.title || null,
                score,
                plus: clean(cells[11]),
                minus: clean(cells[12]),
                url: `/viewmatch.php?day=${day}&match_id=${matchId}`
            };

            if (!matchMap.has(matchId)) {
                matchMap.set(matchId, match);
                completed++;
            }
        }

        console.log(`Сезон ${season}: новых завершённых матчей ${completed}`);
        await sleep(200);
    }

    DATA.matches = [...matchMap.values()].sort((a, b) =>
        a.season - b.season || Number(a.day) - Number(b.day)
    );

    console.log("История собрана:", {
        seasons: seasons.length,
        matches: DATA.matches.length,
        uniqueMatches: matchMap.size
    });

    // ==================================================
    // 3. ПАРСИНГ ОТЧЁТА МАТЧА
    // ==================================================

    function parseMatch(doc, match) {
        // Команды из заголовочной таблицы
        const headerTable = [...doc.querySelectorAll("table.nol")]
            .find(table => {
                const links = [
                    ...table.querySelectorAll('a[href*="roster.php?num="]')
                ];

                const ids = links.map(a =>
                    new URL(a.getAttribute("href"), location.origin)
                        .searchParams.get("num")
                );

                return new Set(ids.filter(Boolean)).size === 2;
            });

        if (!headerTable) {
            throw new Error("Не найдена таблица команд матча");
        }

        const teamMap = new Map();

        for (const a of headerTable.querySelectorAll(
            'a[href*="roster.php?num="]'
        )) {
            const url = new URL(a.getAttribute("href"), location.origin);
            const id = url.searchParams.get("num");

            if (id && !teamMap.has(id)) {
                teamMap.set(id, {
                    id,
                    name: clean(a)
                });
            }
        }

        const teams = [...teamMap.values()];

        if (teams.length !== 2) {
            throw new Error(`Определено команд: ${teams.length}`);
        }

        // Определяем положение Блэк Леопардс в заголовке:
        // первая команда соответствует левой стороне отчёта,
        // вторая — правой.
        const blackLeopardsIndex = teams.findIndex(
            team => team.id === TEAM_ID
        );

        if (blackLeopardsIndex === -1) {
            throw new Error("Блэк Леопардс отсутствует в заголовке матча");
        }

        // Опт2: поддерживаем две подтверждённые структуры строки.
        // Обычная: 5 ячеек, где 2-я и 5-я содержат Опт2.
        // Сокращённая: 3 ячейки с colspan=2 — в ней присутствует
        // только Опт1, поэтому Опт2 корректно фиксируется как отсутствующий.
        const optimizationRows = [
            ...doc.querySelectorAll("table.tobl.wst tr")
        ].filter(row => {
            const cells = [...row.querySelectorAll(
                ":scope > td, :scope > th"
            )];

            return (
                (cells.length === 5 || cells.length === 3) &&
                clean(cells[cells.length === 5 ? 2 : 1]) === "Оптимальность"
            );
        });

        if (optimizationRows.length !== 1) {
            throw new Error(
                `Ожидалась одна строка «Оптимальность» (3 или 5 ячеек), найдено: ${optimizationRows.length}`
            );
        }

        const optimizationCells = [
            ...optimizationRows[0].querySelectorAll(
                ":scope > td, :scope > th"
            )
        ];

        let blackLeopardsOptimization2 = null;
        let blackLeopardsMotivation = "Нет данных";
        let blackLeopardsOptimization2Status = "unavailable";
        let blackLeopardsOptimization2Reason =
            "В отчёте отсутствует показатель Оптимальность 2";

        if (optimizationCells.length === 5) {
            const optimization2Cell =
                optimizationCells[blackLeopardsIndex === 0 ? 1 : 4];

            if (
                optimization2Cell?.getAttribute("title") !==
                OPTIMIZATION2_TITLE
            ) {
                throw new Error(
                    "Не удалось подтвердить ячейку Оптимальности 2 Блэк Леопардс"
                );
            }

            const optimization2Text =
                optimization2Cell.querySelector("i")?.innerText ||
                clean(optimization2Cell);

            const optimization2Match = optimization2Text.match(
                /(\d+(?:[.,]\d+)?)\s*%/
            );

            if (!optimization2Match) {
                throw new Error(
                    `Не удалось извлечь процент Опт2: ${optimization2Text}`
                );
            }

            blackLeopardsOptimization2 = Number(
                optimization2Match[1].replace(",", ".")
            );

            if (!Number.isFinite(blackLeopardsOptimization2)) {
                throw new Error("Получено некорректное значение Опт2");
            }

            blackLeopardsMotivation = classifyMotivation(
                blackLeopardsOptimization2
            );
            blackLeopardsOptimization2Status = "available";
            blackLeopardsOptimization2Reason = null;
        } else {
            const leftOpt1 = optimizationCells[0];
            const rightOpt1 = optimizationCells[2];

            if (
                !leftOpt1.hasAttribute("colspan") ||
                leftOpt1.getAttribute("colspan") !== "2" ||
                !rightOpt1.hasAttribute("colspan") ||
                rightOpt1.getAttribute("colspan") !== "2" ||
                leftOpt1.getAttribute("title") !== "Расстановка игроков по позициям" ||
                rightOpt1.getAttribute("title") !== "Расстановка игроков по позициям"
            ) {
                throw new Error(
                    "Обнаружена неизвестная трёхъячеечная структура строки «Оптимальность»"
                );
            }
        }

        // Фактические стили
        const styleTable = [...doc.querySelectorAll("table.nol")]
            .find(table =>
                [...table.rows].some(row =>
                    [...row.cells].some(cell => clean(cell) === "Стиль")
                )
            );

        const styleRow = [...(styleTable?.rows || [])]
            .find(row =>
                [...row.cells].some(cell => clean(cell) === "Стиль")
            );

        if (!styleRow) {
            throw new Error("Не найдена строка фактических стилей");
        }

        const actualStyles = [
            styleRow.cells[0]?.querySelector("img")?.title || null,
            styleRow.cells[2]?.querySelector("img")?.title || null
        ];

        // Исторические составы
        const rosterTables = [...doc.querySelectorAll("table.tbl")]
            .filter(table => {
                const header = [...(table.rows[0]?.cells || [])]
                    .map(clean);

                header[3] = (header[3] || "").replace(/C/g, "С");

                return (
                    header.length === 12 &&
                    header[0] === "Поз" &&
                    header[2] === "В" &&
                    header[3] === "НС" &&
                    header[4] === "Спец" &&
                    table.querySelectorAll(
                        'a[href*="player.php?num="]'
                    ).length >= 15
                );
            });

        if (rosterTables.length !== 2) {
            throw new Error(
                `Ожидалось 2 таблицы составов, найдено ${rosterTables.length}`
            );
        }

        function parseRoster(table) {
            const players = new Map();

            for (const row of [...table.rows].slice(1)) {
                const link = row.querySelector(
                    'a[href*="player.php?num="]'
                );

                if (!link) continue;

                const url = new URL(
                    link.getAttribute("href"),
                    location.origin
                );

                const id = url.searchParams.get("num");
                if (!id) continue;

                const strengthText = clean(row.cells[3]);
                const strength = Number(
                    strengthText.replace(/[^\d]/g, "")
                );

                const player = {
                    id,
                    name: clean(link),
                    position: clean(row.cells[0]),
                    age: Number(clean(row.cells[2])),
                    strength,
                    skills: clean(row.cells[4])
                };

                if (
                    !players.has(id) ||
                    (!players.get(id).position && player.position)
                ) {
                    players.set(id, player);
                }
            }

            return [...players.values()];
        }

        const rosters = rosterTables.map(parseRoster);

        // Расчёт стилевых прибавок
        const teamResults = teams.map((team, index) => {
            const players = rosters[index];
            const totalStrength = players.reduce(
                (sum, p) => sum + p.strength,
                0
            );

            const bonuses = {};

            for (const [style, skillMap] of Object.entries(STYLE_MAP)) {
                let weightedBonus = 0;

                // В расчёте участвуют все заявленные игроки, включая вратарей.
                for (const player of players) {
                    for (const m of (player.skills || "").matchAll(
                        /([А-ЯЁ][а-яё]?)(\d*)/g
                    )) {
                        const skill = m[1];
                        const level = Number(m[2] || 1);
                        const percent = skillMap[skill] || 0;

                        weightedBonus +=
                            player.strength * level * percent;
                    }
                }

                bonuses[style] = totalStrength
                    ? weightedBonus / totalStrength
                    : 0;
            }

            return {
                ...team,
                actualStyle: actualStyles[index],
                totalPlayers: players.length,
                goalkeepers: players.filter(p => p.position === "GK").length,
                playersIncludedInBonus: players.length,
                totalStrength,
                bonuses,
                players
            };
        });

        return {
            matchId: match.matchId,
            day: match.day,
            season: match.season,
            date: match.date,
            tournament: match.tournament,
            tour: match.tour,
            result: match.result,
            homeAway: match.homeAway,
            opponentName: match.opponentName,
            opponentId: match.opponentId,
            score: match.score,
            blackLeopardsOptimization2,
            blackLeopardsMotivation,
            blackLeopardsOptimization2Status,
            blackLeopardsOptimization2Reason,
            teams: teamResults
        };
    }

    // ==================================================
    // 4. МАССОВАЯ ЗАГРУЗКА ОТЧЁТОВ
    // ==================================================

    console.log("=== 3. ЗАГРУЗКА ОТЧЁТОВ МАТЧЕЙ ===");

    let processedNow = 0;
    let failedNow = 0;

    for (let i = 0; i < DATA.matches.length; i++) {
        const match = DATA.matches[i];

        // Пропускаем отчёты, где Опт2 либо успешно извлечён,
        // либо подтверждённо отсутствует в сокращённой разметке.
        // Старые отчёты с числовым Опт2 также остаются валидными.
        const existingReport = DATA.reports[match.matchId];

        if (
            existingReport &&
            (
                (
                    Number.isFinite(existingReport.blackLeopardsOptimization2) &&
                    existingReport.blackLeopardsMotivation
                ) ||
                existingReport.blackLeopardsOptimization2Status === "unavailable"
            )
        ) {
            continue;
        }

        // Удаляем прежнюю ошибку этого матча перед повторной попыткой.
        DATA.errors = DATA.errors.filter(error =>
            !(
                error.stage === "report" &&
                String(error.matchId) === String(match.matchId)
            )
        );

        try {
            const doc = await fetchDoc(match.url);
            const result = parseMatch(doc, match);

            // Проверяем наличие исследуемой команды
            if (!result.teams.some(t => t.id === TEAM_ID)) {
                throw new Error("В отчёте отсутствует исследуемая команда");
            }

            DATA.reports[match.matchId] = result;
            processedNow++;

        } catch (error) {
            failedNow++;

            DATA.errors.push({
                stage: "report",
                matchId: match.matchId,
                season: match.season,
                day: match.day,
                error: String(error)
            });
        }

        const completed = Object.keys(DATA.reports).length;

        if (
            processedNow % 10 === 0 ||
            i === DATA.matches.length - 1
        ) {
            console.log(
                `Обработано ${completed}/${DATA.matches.length}; ` +
                `новых за запуск: ${processedNow}; ошибок: ${failedNow}`
            );
        }

        await sleep(DELAY);
    }

    // ==================================================
    // 5. ПЕРЕСЧЁТ СОХРАНЁННЫХ ОТЧЁТОВ ПО ТЕКУЩЕЙ ФОРМУЛЕ
    // ==================================================

    // При повторном запуске ранее собранные отчёты не загружаются заново.
    // Поэтому обновляем их стилевые прибавки непосредственно из сохранённых
    // исторических игроков, включая вратарей.
    function recalculateTeamBonuses(team) {
        const players = team.players || [];
        const totalStrength = players.reduce(
            (sum, player) => sum + (Number(player.strength) || 0),
            0
        );

        const bonuses = {};

        for (const [style, skillMap] of Object.entries(STYLE_MAP)) {
            let weightedBonus = 0;

            for (const player of players) {
                for (const m of (player.skills || "").matchAll(
                    /([А-ЯЁ][а-яё]?)(\d*)/g
                )) {
                    const skill = m[1];
                    const level = Number(m[2] || 1);
                    const percent = skillMap[skill] || 0;

                    weightedBonus +=
                        (Number(player.strength) || 0) * level * percent;
                }
            }

            bonuses[style] = totalStrength
                ? weightedBonus / totalStrength
                : 0;
        }

        team.totalPlayers = players.length;
        team.goalkeepers = players.filter(
            player => player.position === "GK"
        ).length;
        team.playersIncludedInBonus = players.length;
        team.totalStrength = totalStrength;
        team.bonuses = bonuses;

        // Удаляем устаревшее поле, которое отражало число игроков
        // после исключения GK из расчёта.
        delete team.fieldPlayers;
    }

    for (const report of Object.values(DATA.reports)) {
        for (const team of (report.teams || [])) {
            recalculateTeamBonuses(team);
        }
    }

    console.log(
        "Пересчитаны стилевые прибавки во всех сохранённых отчётах:",
        Object.keys(DATA.reports).length
    );

    // ==================================================
    // 6. ИТОГОВАЯ СТАТИСТИКА
    // ==================================================

    const reports = Object.values(DATA.reports);

    const optimization2Parsed = reports.filter(report =>
        Number.isFinite(report.blackLeopardsOptimization2) &&
        Boolean(report.blackLeopardsMotivation)
    ).length;

    const optimization2Unavailable = reports.filter(report =>
        report.blackLeopardsOptimization2Status === "unavailable"
    ).length;

    const optimization2Unclassified =
        reports.length - optimization2Parsed - optimization2Unavailable;

    DATA.completed =
        reports.length === DATA.matches.length &&
        optimization2Unclassified === 0;

    DATA.finishedAt = new Date().toISOString();

    const teamReports = reports
        .map(report => ({
            report,
            team: report.teams.find(t => t.id === TEAM_ID)
        }))
        .filter(x => x.team);

    console.log("======================================");
    console.log("МАССОВЫЙ СБОР ЗАВЕРШЁН");
    console.log("======================================");

    console.table([{
        teamId: TEAM_ID,
        seasons: DATA.seasons.length,
        matchesFound: DATA.matches.length,
        reportsParsed: reports.length,
        optimization2Parsed,
        optimization2Unavailable,
        optimization2Unclassified,
        optimization2Missing: DATA.matches.length - optimization2Parsed,
        reportsMissing: DATA.matches.length - reports.length,
        errors: DATA.errors.length,
        completed: DATA.completed
    }]);

    console.log("=== РАСПРЕДЕЛЕНИЕ ПО СЕЗОНАМ ===");

    console.table(DATA.seasons.map(season => ({
        season,
        matches: DATA.matches.filter(m => m.season === season).length,
        parsed: reports.filter(r => r.season === season).length
    })));

    console.log("=== ФАКТИЧЕСКИЕ СТИЛИ БЛЭК ЛЕОПАРДС ===");

    console.table(
        Object.entries(
            teamReports.reduce((acc, x) => {
                const style = x.team.actualStyle || "Не определён";
                acc[style] = (acc[style] || 0) + 1;
                return acc;
            }, {})
        ).map(([style, count]) => ({ style, count }))
    );

    console.log("=== ОШИБКИ ===");
    console.table(DATA.errors);

    console.log("Полные данные доступны в:");
    console.log("window.VSOL_BLACK_LEOPARDS_HISTORY");

    // ==================================================
    // 7. ЭКСПОРТ КРАТКОГО РЕЗУЛЬТАТА В БУФЕР ОБМЕНА
    // ==================================================

    const exportPayload = {
        teamId: TEAM_ID,
        seasons: DATA.seasons,
        matchesFound: DATA.matches.length,
        reportsParsed: reports.length,
        optimization2Parsed,
        optimization2Unavailable,
        optimization2Unclassified,
        optimization2Missing: DATA.matches.length - optimization2Parsed,
        reportsMissing: DATA.matches.length - reports.length,
        completed: DATA.completed,
        matches: reports.map(report => {
            const blackLeopards = report.teams.find(
                team => team.id === TEAM_ID
            );

            const opponent = report.teams.find(
                team => team.id !== TEAM_ID
            );

            return {
                matchId: report.matchId,
                season: report.season,
                day: report.day,
                date: report.date,
                tournament: report.tournament,
                tour: report.tour,
                opponentName: opponent?.name || report.opponentName,
                opponentId: opponent?.id || report.opponentId,
                blackLeopardsActualStyle: blackLeopards?.actualStyle || null,
                opponentActualStyle: opponent?.actualStyle || null,
                blackLeopardsOptimization2:
                    report.blackLeopardsOptimization2 ?? null,
                blackLeopardsMotivation:
                    report.blackLeopardsMotivation || null,
                blackLeopardsOptimization2Status:
                    report.blackLeopardsOptimization2Status || (
                        Number.isFinite(report.blackLeopardsOptimization2)
                            ? "available"
                            : "unknown"
                    ),
                blackLeopardsOptimization2Reason:
                    report.blackLeopardsOptimization2Reason || null
            };
        }),
        errors: DATA.errors
    };

    const clipboardText = JSON.stringify(exportPayload, null, 2);

    async function copyToClipboard(text) {
        try {
            await navigator.clipboard.writeText(text);
            return "copied";
        } catch (error) {
            const textarea = document.createElement("textarea");
            textarea.value = text;
            textarea.style.position = "fixed";
            textarea.style.opacity = "0";
            document.body.appendChild(textarea);
            textarea.select();

            const copied = document.execCommand("copy");
            textarea.remove();

            if (!copied) {
                throw new Error("Не удалось скопировать в буфер обмена");
            }

            return "copied_fallback";
        }
    }

    try {
        const copyStatus = await copyToClipboard(clipboardText);
        console.log(
            copyStatus === "copied"
                ? "ИТОГОВЫЙ JSON СКОПИРОВАН В БУФЕР ОБМЕНА."
                : "ИТОГОВЫЙ JSON СКОПИРОВАН РЕЗЕРВНЫМ СПОСОБОМ."
        );
        console.log(
            `В буфер передано матчей: ${exportPayload.matches.length}; ` +
            `Опт2 найдено: ${optimization2Parsed}; ` +
            `ошибок: ${DATA.errors.length}`
        );
    } catch (error) {
        console.error("Не удалось скопировать итоговый JSON:", error);
        console.log("Итоговый JSON доступен в переменной exportPayload.");
    }

})();
