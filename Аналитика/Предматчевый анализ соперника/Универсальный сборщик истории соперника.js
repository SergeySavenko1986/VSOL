(async () => {
    // ============================================================
    // НАСТРОЙКИ ЗАПУСКА
    // ============================================================

    const MATCH_URL =
        "https://www.virtualsoccer.ru/previewmatch.php?day=26732&match_id=215163";

    const OWN_TEAM_ID = "267";
    const DELAY = 350;
    const STYLE_DELTA_THRESHOLD = 10;

    // ============================================================
    // СЛУЖЕБНЫЕ ФУНКЦИИ И СПРАВОЧНИКИ
    // ============================================================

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

    const fetchDoc = async url => {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error("HTTP " + response.status + ": " + url);
        }
        const html = await response.text();
        return new DOMParser().parseFromString(html, "text/html");
    };

    const getTeamId = link => {
        if (!link) return null;
        const url = new window.URL(link.getAttribute("href"), location.origin);
        return url.searchParams.get("num");
    };

    const getProfileId = link => {
        if (!link) return null;
        const url = new window.URL(link.getAttribute("href"), location.origin);
        return url.searchParams.get("num");
    };

    function classifyMotivation(value) {
        if (value < 80) return "Немотивированная игра";
        if (value < 105) return "Нормальная игра";
        return "Мотивированная игра";
    }

    // ============================================================
    // 0. ПАРАМЕТРЫ ПРЕДСТОЯЩЕГО МАТЧА И ОПРЕДЕЛЕНИЕ СОПЕРНИКА
    // ============================================================

    console.log("=== 0. ПРЕДМАТЧЕВАЯ ИДЕНТИФИКАЦИЯ ===");

    let matchUrl;
    try {
        matchUrl = new window.URL(MATCH_URL);
    } catch (error) {
        throw new Error("Некорректный MATCH_URL: " + error);
    }

    const upcomingMatchId = matchUrl.searchParams.get("match_id");
    const upcomingDay = matchUrl.searchParams.get("day");

    if (!upcomingMatchId || !upcomingDay || !/^\d+$/.test(OWN_TEAM_ID)) {
        throw new Error("Не удалось извлечь match_id/day или некорректен OWN_TEAM_ID");
    }

    const previewDoc = await fetchDoc(
        matchUrl.pathname + matchUrl.search
    );

    const ownLinks = [
        ...previewDoc.querySelectorAll('a[href*="roster.php?num="]')
    ].filter(link => getTeamId(link) === OWN_TEAM_ID);

    const uniqueOwnLinks = [...new Map(
        ownLinks.map(link => [getTeamId(link), link])
    ).values()];

    if (uniqueOwnLinks.length !== 1) {
        throw new Error(
            "На странице предстоящего матча ожидалась одна ссылка на OWN_TEAM_ID=" +
            OWN_TEAM_ID + ", найдено: " + uniqueOwnLinks.length
        );
    }

    const matchRow = uniqueOwnLinks[0].closest("tr");

    if (!matchRow) {
        throw new Error("Не найдена строка матча с собственной командой");
    }

    const teamsInUpcomingMatch = new Map();

    for (const link of matchRow.querySelectorAll(
        'a[href*="roster.php?num="]'
    )) {
        const id = getTeamId(link);
        if (!id) continue;

        if (!teamsInUpcomingMatch.has(id)) {
            teamsInUpcomingMatch.set(id, {
                id,
                name: clean(link),
                href: link.getAttribute("href")
            });
        }
    }

    const upcomingTeams = [...teamsInUpcomingMatch.values()];
    const ownTeam = teamsInUpcomingMatch.get(OWN_TEAM_ID);
    const targetTeams = upcomingTeams.filter(team => team.id !== OWN_TEAM_ID);

    if (!ownTeam || upcomingTeams.length !== 2 || targetTeams.length !== 1) {
        console.error("Строка матча:", matchRow.outerHTML);
        console.table(upcomingTeams);
        throw new Error(
            "Не удалось однозначно определить две команды матча. " +
            "Ожидались OWN_TEAM_ID и ровно один соперник."
        );
    }

    const targetTeam = targetTeams[0];
    const TARGET_TEAM_ID = targetTeam.id;

    console.log("Параметры предстоящего матча:", {
        matchId: upcomingMatchId,
        day: upcomingDay,
        ownTeamId: OWN_TEAM_ID,
        targetTeamId: TARGET_TEAM_ID
    });

    console.table(upcomingTeams);

    // ============================================================
    // 1. ПРОВЕРКА ИСТОРИИ ДЕЙСТВУЮЩЕГО МЕНЕДЖЕРА ЦЕЛЕВОЙ КОМАНДЫ
    // ============================================================

    console.log("=== 1. ПРОВЕРКА ИСТОРИИ МЕНЕДЖЕРОВ ЦЕЛЕВОЙ КОМАНДЫ ===");

    const managerDoc = await fetchDoc(
        "/roster_s.php?num=" + encodeURIComponent(TARGET_TEAM_ID)
    );

    const managerHeading = [...managerDoc.querySelectorAll("b, strong, td, div")]
        .find(el =>
            clean(el) === "История тренеров команды" &&
            !el.querySelector("table")
        );

    let managerTable = managerHeading?.closest("table") || null;

    if (!managerTable && managerHeading) {
        let node = managerHeading;
        for (let i = 0; i < 5 && node && !managerTable; i++) {
            node = node.parentElement;
            if (node?.tagName === "TABLE") managerTable = node;
            else if (node) {
                const nextTable = node.querySelector("table");
                if (nextTable) managerTable = nextTable;
            }
        }
    }

    let managerRows = [];

    if (managerTable) {
        managerRows = [...managerTable.rows].filter(row => {
            const cells = row.cells;
            return (
                cells.length === 8 &&
                cells[1]?.querySelector('a[href*="v3_profile.php?num="]')
            );
        });
    }

    // Резервный поиск: только строки таблиц с профилями менеджеров и 8 ячейками.
    // Если заголовок не привязан к таблице, неоднозначность не скрывается.
    if (!managerRows.length) {
        const allRows = [...managerDoc.querySelectorAll("table tr")].filter(row => {
            const cells = row.cells;
            return (
                cells.length === 8 &&
                cells[1]?.querySelector('a[href*="v3_profile.php?num="]')
            );
        });

        managerRows = allRows;
    }

    if (!managerRows.length) {
        throw new Error(
            "Не найдена таблица/строки истории тренеров на roster_s.php?num=" +
            TARGET_TEAM_ID
        );
    }

    const activeManagerRows = managerRows.filter(row => {
        const cells = row.cells;
        return (
            clean(cells[5]) === "" &&
            clean(cells[6]) === "" &&
            clean(cells[7]) === ""
        );
    });

    if (activeManagerRows.length !== 1) {
        console.error("Строки истории менеджеров:", managerRows.map(row =>
            [...row.cells].map(clean)
        ));
        throw new Error(
            "Ожидалась ровно одна запись действующего менеджера; найдено: " +
            activeManagerRows.length + ". Сбор остановлен."
        );
    }

    const activeManagerRow = activeManagerRows[0];
    const managerCells = activeManagerRow.cells;
    const managerLink = managerCells[1].querySelector(
        'a[href*="v3_profile.php?num="]'
    );

    const currentManager = {
        id: getProfileId(managerLink),
        name: clean(managerLink),
        hiredSeason: Number(clean(managerCells[2])),
        hiredDay: Number(clean(managerCells[3])),
        hiredDate: clean(managerCells[4])
    };

    if (
        !currentManager.id ||
        !Number.isInteger(currentManager.hiredSeason) ||
        currentManager.hiredSeason <= 0 ||
        !Number.isInteger(currentManager.hiredDay) ||
        currentManager.hiredDay <= 0 ||
        !currentManager.hiredDate
    ) {
        console.error("Извлечённая запись менеджера:", currentManager);
        throw new Error(
            "Некорректная дата/идентификатор назначения действующего менеджера. " +
            "Сбор остановлен."
        );
    }

    console.log("Действующий менеджер целевой команды:", currentManager);

    // ============================================================
    // 2. ПОДГОТОВКА ИЗОЛИРОВАННОГО ХРАНИЛИЩА
    // ============================================================

    const CONFIG = {
        matchUrl: matchUrl.pathname + matchUrl.search,
        upcomingMatchId,
        upcomingDay,
        ownTeamId: OWN_TEAM_ID,
        ownTeamName: ownTeam.name,
        targetTeamId: TARGET_TEAM_ID,
        targetTeamName: targetTeam.name,
        managerId: currentManager.id,
        hiredSeason: currentManager.hiredSeason,
        hiredDay: currentManager.hiredDay,
        hiredDate: currentManager.hiredDate
    };

    const CONFIG_KEY = [
        CONFIG.upcomingMatchId,
        CONFIG.ownTeamId,
        CONFIG.targetTeamId,
        CONFIG.managerId,
        CONFIG.hiredSeason,
        CONFIG.hiredDay
    ].join("_");

    const ROOT = window.VSOL_OPPONENT_HISTORY ||= {
        schemaVersion: 1,
        runs: {}
    };

    ROOT.runs ||= {};

    let DATA = ROOT.runs[CONFIG_KEY];

    if (!DATA) {
        DATA = {
            config: CONFIG,
            seasons: [],
            matches: [],
            reports: {},
            errors: [],
            startedAt: new Date().toISOString(),
            completed: false
        };
        ROOT.runs[CONFIG_KEY] = DATA;
    } else {
        // Проверка конфигурации защищает от смешивания данных разных запусков.
        if (
            DATA.config?.ownTeamId !== OWN_TEAM_ID ||
            DATA.config?.targetTeamId !== TARGET_TEAM_ID ||
            DATA.config?.upcomingMatchId !== upcomingMatchId ||
            DATA.config?.managerId !== currentManager.id ||
            DATA.config?.hiredSeason !== currentManager.hiredSeason ||
            DATA.config?.hiredDay !== currentManager.hiredDay
        ) {
            throw new Error("Конфигурация сохранённого кэша не совпадает. Сбор остановлен.");
        }
        DATA.config = CONFIG;
        DATA.errors ||= [];
        DATA.reports ||= {};
    }

    // ============================================================
    // 3. ОПРЕДЕЛЕНИЕ ПОСЛЕДНИХ 10 ДОСТУПНЫХ СЕЗОНОВ
    // ============================================================

    console.log("=== 2. ПОЛУЧЕНИЕ СПИСКА СЕЗОНОВ ===");

    const baseDoc = await fetchDoc(
        "/roster_m.php?num=" + encodeURIComponent(TARGET_TEAM_ID)
    );

    const seasonValues = [
        ...baseDoc.querySelectorAll('select[name="season"] option')
    ]
        .map(option => Number(option.value))
        .filter(value => Number.isInteger(value) && value > 0);

    if (!seasonValues.length) {
        throw new Error(
            "Не удалось получить список сезонов целевой команды. Сбор остановлен."
        );
    }

    const currentSeason = Math.max(...seasonValues);
    const seasons = Array.from(
        { length: 10 },
        (_, index) => currentSeason - index
    ).filter(season => season >= Math.min(...seasonValues));

    if (!seasons.length) {
        throw new Error("Список доступных сезонов пуст");
    }

    DATA.seasons = seasons;
    DATA.completed = false;

    console.log({
        currentSeason,
        seasons,
        managerFilter: {
            hiredSeason: currentManager.hiredSeason,
            hiredDay: currentManager.hiredDay,
            rule: "Матчи в день назначения и ранее исключаются"
        }
    });

    // ============================================================
    // 4. СБОР ИСТОРИИ МАТЧЕЙ ЦЕЛЕВОЙ КОМАНДЫ
    // ============================================================

    console.log("=== 3. СБОР ИСТОРИИ МАТЧЕЙ ЦЕЛЕВОЙ КОМАНДЫ ===");

    const matchMap = new Map();

    for (const season of seasons) {
        console.log("Загружаем сезон " + season + "...");

        const doc = await fetchDoc(
            "/roster_m.php?num=" + encodeURIComponent(TARGET_TEAM_ID) +
            "&season=" + encodeURIComponent(season)
        );

        const table = [...doc.querySelectorAll("table.tbl")]
            .find(candidate =>
                candidate.querySelectorAll('a[href*="viewmatch.php"]').length > 5
            );

        if (!table) {
            DATA.errors = DATA.errors.filter(error =>
                !(error.stage === "history" && error.season === season)
            );
            DATA.errors.push({
                stage: "history",
                season,
                error: "Не найдена таблица истории матчей"
            });
            continue;
        }

        let newMatches = 0;

        for (const row of [...table.rows].slice(1)) {
            const cells = row.cells;
            if (!cells || cells.length < 11) continue;

            const matchLink = cells[10]?.querySelector(
                'a[href*="viewmatch.php"]'
            );
            if (!matchLink) continue;

            const score = clean(cells[10]);
            if (score === "?:?") continue;

            const url = new window.URL(
                matchLink.getAttribute("href"),
                location.origin
            );

            const matchId = url.searchParams.get("match_id");
            const day = url.searchParams.get("day");

            if (!matchId || !day || !/^\d+$/.test(day)) continue;

            const matchSeason = season;
            const matchDay = Number(day);

            // Исключаем матчи до назначения текущего менеджера включительно.
            if (
                matchSeason < currentManager.hiredSeason ||
                (
                    matchSeason === currentManager.hiredSeason &&
                    matchDay <= currentManager.hiredDay
                )
            ) {
                continue;
            }

            const opponentLink = cells[7]?.querySelector(
                'a[href*="roster.php?num="]'
            );

            const opponentUrl = opponentLink
                ? new window.URL(
                    opponentLink.getAttribute("href"),
                    location.origin
                )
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
                url: "/viewmatch.php?day=" + encodeURIComponent(day) +
                    "&match_id=" + encodeURIComponent(matchId)
            };

            if (!matchMap.has(matchId)) {
                matchMap.set(matchId, match);
                newMatches++;
            }
        }

        console.log(
            "Сезон " + season + ": новых завершённых матчей после фильтра менеджера " +
            newMatches
        );

        await sleep(200);
    }

    DATA.matches = [...matchMap.values()].sort((a, b) =>
        a.season - b.season || Number(a.day) - Number(b.day)
    );

    console.log("История матчей собрана:", {
        targetTeam: targetTeam.name,
        seasons: seasons.length,
        matches: DATA.matches.length,
        uniqueMatches: matchMap.size,
        firstMatch: DATA.matches[0] || null,
        lastMatch: DATA.matches[DATA.matches.length - 1] || null
    });

    // ============================================================
    // 5. ПАРСИНГ ИСТОРИЧЕСКОГО ОТЧЁТА
    // ============================================================

    function parseMatch(doc, match) {
        const headerTable = [...doc.querySelectorAll("table.nol")]
            .find(table => {
                const ids = [
                    ...table.querySelectorAll('a[href*="roster.php?num="]')
                ].map(getTeamId);

                return new Set(ids.filter(Boolean)).size === 2;
            });

        if (!headerTable) {
            throw new Error("Не найдена таблица команд матча");
        }

        const teamMap = new Map();

        for (const link of headerTable.querySelectorAll(
            'a[href*="roster.php?num="]'
        )) {
            const id = getTeamId(link);
            if (id && !teamMap.has(id)) {
                teamMap.set(id, { id, name: clean(link) });
            }
        }

        const teams = [...teamMap.values()];

        if (teams.length !== 2) {
            throw new Error("В отчёте определено команд: " + teams.length);
        }

        const targetIndex = teams.findIndex(
            team => team.id === TARGET_TEAM_ID
        );

        if (targetIndex === -1) {
            throw new Error(
                "Целевая команда " + TARGET_TEAM_ID +
                " отсутствует в историческом отчёте"
            );
        }

        // Опт2 относится к целевой команде, а не к собственной команде
        // из предстоящего матча.
        const optimizationRows = [
            ...doc.querySelectorAll("table.tobl.wst tr")
        ].filter(row => {
            const cells = [
                ...row.querySelectorAll(":scope > td, :scope > th")
            ];

            return (
                (cells.length === 5 || cells.length === 3) &&
                clean(cells[cells.length === 5 ? 2 : 1]) === "Оптимальность"
            );
        });

        if (optimizationRows.length !== 1) {
            throw new Error(
                "Ожидалась одна строка «Оптимальность», найдено: " +
                optimizationRows.length
            );
        }

        const optimizationCells = [
            ...optimizationRows[0].querySelectorAll(
                ":scope > td, :scope > th"
            )
        ];

        let targetOptimization2 = null;
        let targetMotivation = "Нет данных";
        let targetOptimization2Status = "unavailable";
        let targetOptimization2Reason =
            "В отчёте отсутствует показатель Оптимальность 2";

        if (optimizationCells.length === 5) {
            const cell = optimizationCells[targetIndex === 0 ? 1 : 4];

            if (cell?.getAttribute("title") !== OPTIMIZATION2_TITLE) {
                throw new Error(
                    "Не удалось подтвердить ячейку Опт2 целевой команды"
                );
            }

            const text = cell.querySelector("i")?.innerText || clean(cell);
            const matchValue = text.match(/(\d+(?:[.,]\d+)?)\s*%/);

            if (!matchValue) {
                throw new Error("Не удалось извлечь процент Опт2: " + text);
            }

            targetOptimization2 = Number(
                matchValue[1].replace(",", ".")
            );

            if (!Number.isFinite(targetOptimization2)) {
                throw new Error("Получено некорректное значение Опт2");
            }

            targetMotivation = classifyMotivation(targetOptimization2);
            targetOptimization2Status = "available";
            targetOptimization2Reason = null;
        } else {
            const leftOpt1 = optimizationCells[0];
            const rightOpt1 = optimizationCells[2];

            if (
                leftOpt1?.getAttribute("colspan") !== "2" ||
                rightOpt1?.getAttribute("colspan") !== "2" ||
                leftOpt1?.getAttribute("title") !== "Расстановка игроков по позициям" ||
                rightOpt1?.getAttribute("title") !== "Расстановка игроков по позициям"
            ) {
                throw new Error(
                    "Неизвестная трёхъячеечная структура строки «Оптимальность»"
                );
            }
        }

        // Фактические стили двух сторон отчёта.
        const styleTable = [...doc.querySelectorAll("table.nol")]
            .find(table =>
                [...table.rows].some(row =>
                    [...row.cells].some(cell => clean(cell) === "Стиль")
                )
            );

        const styleRow = [...(styleTable?.rows || [])].find(row =>
            [...row.cells].some(cell => clean(cell) === "Стиль")
        );

        if (!styleRow) {
            throw new Error("Не найдена строка фактических стилей");
        }

        const actualStyles = [
            styleRow.cells[0]?.querySelector("img")?.title || null,
            styleRow.cells[2]?.querySelector("img")?.title || null
        ];

        // Исторические составы обеих команд.
        const rosterTables = [...doc.querySelectorAll("table.tbl")]
            .filter(table => {
                const header = [...(table.rows[0]?.cells || [])].map(clean);
                header[3] = (header[3] || "").replace(/C/g, "С");

                return (
                    header.length === 12 &&
                    header[0] === "Поз" &&
                    header[2] === "В" &&
                    header[3] === "НС" &&
                    header[4] === "Спец" &&
                    table.querySelectorAll('a[href*="player.php?num="]').length >= 15
                );
            });

        if (rosterTables.length !== 2) {
            throw new Error(
                "Ожидалось 2 таблицы составов, найдено: " + rosterTables.length
            );
        }

        function parseRoster(table) {
            const players = new Map();

            for (const row of [...table.rows].slice(1)) {
                const link = row.querySelector('a[href*="player.php?num="]');
                if (!link) continue;

                const url = new window.URL(
                    link.getAttribute("href"),
                    location.origin
                );

                const id = url.searchParams.get("num");
                if (!id) continue;

                const strength = Number(
                    clean(row.cells[3]).replace(/[^\d]/g, "")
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

        function calculateBonuses(players) {
            const totalStrength = players.reduce(
                (sum, player) => sum + (Number(player.strength) || 0),
                0
            );

            const bonuses = {};

            for (const [style, skillMap] of Object.entries(STYLE_MAP)) {
                let weightedBonus = 0;

                for (const player of players) {
                    for (const item of (player.skills || "").matchAll(
                        /([А-ЯЁ][а-яё]?)(\d*)/g
                    )) {
                        const skill = item[1];
                        const level = Number(item[2] || 1);
                        const percent = skillMap[skill] || 0;

                        weightedBonus +=
                            (Number(player.strength) || 0) * level * percent;
                    }
                }

                bonuses[style] = totalStrength
                    ? weightedBonus / totalStrength
                    : 0;
            }

            return {
                totalPlayers: players.length,
                goalkeepers: players.filter(player =>
                    player.position === "GK"
                ).length,
                playersIncludedInBonus: players.length,
                totalStrength,
                bonuses
            };
        }

        const teamResults = teams.map((team, index) => {
            const players = rosters[index];

            return {
                ...team,
                actualStyle: actualStyles[index],
                ...calculateBonuses(players),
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
            targetOptimization2,
            targetMotivation,
            targetOptimization2Status,
            targetOptimization2Reason,
            teams: teamResults
        };
    }

    // ============================================================
    // 6. МАССОВАЯ ЗАГРУЗКА ОТЧЁТОВ
    // ============================================================

    console.log("=== 4. ЗАГРУЗКА ОТЧЁТОВ МАТЧЕЙ ===");

    let processedNow = 0;
    let failedNow = 0;

    for (let index = 0; index < DATA.matches.length; index++) {
        const match = DATA.matches[index];
        const existing = DATA.reports[match.matchId];

        const existingTarget = existing?.teams?.find(
            team => team.id === TARGET_TEAM_ID
        );

        const existingIsValid =
            Boolean(existingTarget) &&
            Array.isArray(existing?.teams) &&
            existing.teams.length === 2 &&
            (
                (
                    Number.isFinite(existing.targetOptimization2) &&
                    Boolean(existing.targetMotivation) &&
                    existing.targetOptimization2Status === "available"
                ) ||
                existing.targetOptimization2Status === "unavailable"
            );

        if (existingIsValid) continue;

        DATA.errors = DATA.errors.filter(error =>
            !(
                error.stage === "report" &&
                String(error.matchId) === String(match.matchId)
            )
        );

        try {
            const doc = await fetchDoc(match.url);
            const report = parseMatch(doc, match);

            if (!report.teams.some(team => team.id === TARGET_TEAM_ID)) {
                throw new Error("В отчёте отсутствует целевая команда");
            }

            DATA.reports[match.matchId] = report;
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

        if (processedNow % 10 === 0 || index === DATA.matches.length - 1) {
            console.log(
                "Обработано " + Object.keys(DATA.reports).length + "/" +
                DATA.matches.length +
                "; новых за запуск: " + processedNow +
                "; ошибок за запуск: " + failedNow
            );
        }

        await sleep(DELAY);
    }

    // ============================================================
    // 7. ПЕРЕСЧЁТ ПРИБАВОК В СОХРАНЁННЫХ ОТЧЁТАХ
    // ============================================================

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
                for (const item of (player.skills || "").matchAll(
                    /([А-ЯЁ][а-яё]?)(\d*)/g
                )) {
                    const skill = item[1];
                    const level = Number(item[2] || 1);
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
        delete team.fieldPlayers;
    }

    for (const report of Object.values(DATA.reports)) {
        for (const team of (report.teams || [])) {
            recalculateTeamBonuses(team);
        }
    }

    // ============================================================
    // 8. ИТОГОВАЯ СТАТИСТИКА И ЭКСПОРТ
    // ============================================================

    const reports = Object.values(DATA.reports);
    const targetReports = reports.filter(report =>
        report.teams?.some(team => team.id === TARGET_TEAM_ID)
    );

    const optimization2Parsed = targetReports.filter(report =>
        Number.isFinite(report.targetOptimization2) &&
        report.targetOptimization2Status === "available"
    ).length;

    const optimization2Unavailable = targetReports.filter(report =>
        report.targetOptimization2Status === "unavailable"
    ).length;

    const optimization2Unclassified =
        targetReports.length - optimization2Parsed - optimization2Unavailable;

    const reportsMissing = DATA.matches.length - targetReports.length;

    DATA.completed =
        reportsMissing === 0 &&
        optimization2Unclassified === 0 &&
        DATA.errors.filter(error => error.stage === "history").length === 0;

    DATA.finishedAt = new Date().toISOString();

    const targetTeamReports = targetReports
        .map(report => ({
            report,
            team: report.teams.find(team => team.id === TARGET_TEAM_ID)
        }))
        .filter(item => item.team);

    console.log("======================================");
    console.log("СБОР ИСТОРИИ ЦЕЛЕВОЙ КОМАНДЫ ЗАВЕРШЁН");
    console.log("======================================");

    console.table([{
        upcomingMatchId,
        ownTeam: ownTeam.name,
        targetTeam: targetTeam.name,
        targetTeamId: TARGET_TEAM_ID,
        currentManager: currentManager.name,
        hiredSeason: currentManager.hiredSeason,
        hiredDay: currentManager.hiredDay,
        seasons: DATA.seasons.length,
        matchesFound: DATA.matches.length,
        reportsParsed: targetReports.length,
        optimization2Parsed,
        optimization2Unavailable,
        optimization2Unclassified,
        reportsMissing,
        errors: DATA.errors.length,
        completed: DATA.completed
    }]);

    console.log("=== РАСПРЕДЕЛЕНИЕ ПО СЕЗОНАМ ===");
    console.table(DATA.seasons.map(season => ({
        season,
        matches: DATA.matches.filter(match => match.season === season).length,
        parsed: targetReports.filter(report => report.season === season).length
    })));

    console.log("=== ФАКТИЧЕСКИЕ СТИЛИ ЦЕЛЕВОЙ КОМАНДЫ ===");
    console.table(
        Object.entries(
            targetTeamReports.reduce((result, item) => {
                const style = item.team.actualStyle || "Не определён";
                result[style] = (result[style] || 0) + 1;
                return result;
            }, {})
        ).map(([style, count]) => ({ style, count }))
    );

    console.log("=== ОШИБКИ ===");
    console.table(DATA.errors);

    console.log("Полные данные доступны в window.VSOL_OPPONENT_HISTORY.runs[" + JSON.stringify(CONFIG_KEY) + "].");

    // Направление прокачки определяется по суммарным уровням спецвозможностей.
    function classifyDevelopment(players) {
        const totals = {
            rain: 0,
            sun: 0,
            neutral: 0,
            all: 0
        };

        for (const player of (players || [])) {
            for (const item of String(player.skills || "").matchAll(
                /([А-ЯЁ][а-яё]?)(\d*)/g
            )) {
                const skill = item[1];
                const level = Number(item[2] || 1);

                totals.all += level;

                if (["Ск", "Г", "Пд"].includes(skill)) {
                    totals.rain += level;
                } else if (["Км", "Д", "Пк"].includes(skill)) {
                    totals.sun += level;
                } else {
                    totals.neutral += level;
                }
            }
        }

        let direction;

        if (totals.all <= 20) {
            direction = "Перерег";
        } else if ((totals.rain + totals.sun) / totals.all < 0.10) {
            direction = "Нейтральная";
        } else if (
            totals.rain + totals.sun > 0 &&
            Math.abs(totals.rain - totals.sun) /
                (totals.rain + totals.sun) < 0.20
        ) {
            direction = "Разностиль";
        } else if (totals.rain > totals.sun) {
            direction = "Дождевая";
        } else if (totals.sun > totals.rain) {
            direction = "Солнечная";
        } else {
            direction = "Разностиль";
        }

        return { direction, totals };
    }

    function getTopStyles(bonuses) {
        return Object.entries(bonuses || {})
            .filter(([style, value]) =>
                Object.prototype.hasOwnProperty.call(STYLE_MAP, style) &&
                Number.isFinite(Number(value))
            )
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .slice(0, 3)
            .map(([style, value]) => ({
                style,
                value: Number(value)
            }));
    }

    function classifyStyleType(topStyles, direction) {
        if (!["Солнечная", "Дождевая"].includes(direction)) {
            return null;
        }

        if (topStyles.length < 3) return "Недостаточно данных";

        const c1 = topStyles[0].value;
        const c2 = topStyles[1].value;
        const c3 = topStyles[2].value;
        const delta = c1 - c3;

        if (delta < STYLE_DELTA_THRESHOLD) {
            return "Трёхстилевая";
        }

        if (c2 > c1 - delta / 2) {
            return "Двухстилевая";
        }

        return "Одностилевая";
    }

    function parseMatchDate(value) {
        const text = String(value || "").trim();

        // Основной формат даты ВСОЛ: ДД.ММ.ГГГГ.
        let match = text.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})$/);
        if (match) {
            const [, day, month, year] = match;
            return new Date(Number(year), Number(month) - 1, Number(day)).getTime();
        }

        // Резервный ISO-формат: ГГГГ-ММ-ДД.
        match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (match) {
            const [, year, month, day] = match;
            return new Date(Number(year), Number(month) - 1, Number(day)).getTime();
        }

        const timestamp = Date.parse(text);
        return Number.isFinite(timestamp) ? timestamp : null;
    }

    // Сортируем хронологически: от самых ранних матчей к самым поздним.
    // Если дата не распознана, используем сезон и игровой день как резерв.
    const sortedTargetReports = [...targetReports].sort((a, b) => {
        const dateA = parseMatchDate(a.date);
        const dateB = parseMatchDate(b.date);

        if (dateA !== null && dateB !== null && dateA !== dateB) {
            return dateA - dateB;
        }
        if (dateA !== null && dateB === null) return -1;
        if (dateA === null && dateB !== null) return 1;

        return (
            Number(a.season || 0) - Number(b.season || 0) ||
            Number(a.day || 0) - Number(b.day || 0) ||
            Number(a.matchId || 0) - Number(b.matchId || 0)
        );
    });

    const exportRows = sortedTargetReports.map(report => {
        const target = report.teams.find(
            team => team.id === TARGET_TEAM_ID
        );
        const opponent = report.teams.find(
            team => team.id !== TARGET_TEAM_ID
        );

        if (!target || !opponent) {
            throw new Error(
                "Нельзя сформировать строку CSV: не определены обе команды в матче " +
                report.matchId
            );
        }

        const development = classifyDevelopment(opponent.players);
        const topStyles = getTopStyles(opponent.bonuses);
        const styleType = classifyStyleType(
            topStyles,
            development.direction
        );

        return {
            matchId: report.matchId,
            season: report.season,
            day: report.day,
            date: report.date,
            tournament: report.tournament,
            targetOptimization2: report.targetOptimization2 ?? "",
            targetMotivation: report.targetMotivation || "Нет данных",
            targetActualStyle: target.actualStyle || "",
            opponentName: report.opponentName || opponent.name || "",
            opponentActualStyle: opponent.actualStyle || "",
            opponentDevelopment: development.direction,
            opponentStyleType: styleType || "",
            style1: topStyles[0]?.style || "",
            style2: topStyles[1]?.style || "",
            style3: topStyles[2]?.style || ""
        };
    });

    const csvColumns = [
        ["ID матча", "matchId"],
        ["Сезон", "season"],
        ["День", "day"],
        ["Дата", "date"],
        ["Турнир", "tournament"],
        ["Опт2 таргетной команды, %", "targetOptimization2"],
        ["Показатель мотивации", "targetMotivation"],
        ["Фактический стиль таргетной команды", "targetActualStyle"],
        ["Команда соперника", "opponentName"],
        ["Фактический стиль соперника", "opponentActualStyle"],
        ["Направление прокачки соперника", "opponentDevelopment"],
        ["Тип стилевой прокачки соперника", "opponentStyleType"],
        ["Стиль 1 соперника", "style1"],
        ["Стиль 2 соперника", "style2"],
        ["Стиль 3 соперника", "style3"]
    ];

    const csvEscape = value => {
        const text = value === null || value === undefined
            ? ""
            : String(value);
        return '"' + text.replace(/"/g, '""') + '"';
    };

    // Разделитель «;» корректно открывается в Excel с региональными настройками
    // русской/европейской локали. BOM обеспечивает распознавание UTF-8.
    const csvText = "\uFEFF" + [
        csvColumns.map(([title]) => csvEscape(title)).join(";"),
        ...exportRows.map(row =>
            csvColumns.map(([, key]) => {
                const value = row[key];
                return csvEscape(
                    typeof value === "number"
                        ? String(value).replace(".", ",")
                        : value
                );
            }).join(";")
        )
    ].join("\r\n");

    const safeName = value => String(value || "team")
        .replace(/[\\/:*?"<>|]+/g, "_")
        .replace(/\s+/g, "_")
        .replace(/_+/g, "_")
        .replace(/^_+|_+$/g, "");

    const fileName = [
        "VSOL_opponent_history",
        safeName(targetTeam.name),
        "vs",
        safeName(ownTeam.name),
        upcomingMatchId
    ].join("_") + ".csv";

    console.log("=== ПРЕДПРОСМОТР CSV ===");
    console.table(exportRows.slice(0, 10));
    console.log({
        rows: exportRows.length,
        columns: csvColumns.length,
        styleDeltaThreshold: STYLE_DELTA_THRESHOLD,
        fileName
    });

    if (window.confirm(
        "Сбор завершён. Экспортировать " + exportRows.length +
        " матчей в CSV-файл?"
    )) {
        const blob = new Blob([csvText], {
            type: "text/csv;charset=utf-8;"
        });
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

        console.log("CSV-файл подготовлен к скачиванию:", fileName);
    } else {
        console.log(
            "Экспорт CSV пропущен. Для повторного экспорта используйте сохранённые " +
            "данные window.VSOL_OPPONENT_HISTORY."
        );
    }

})();