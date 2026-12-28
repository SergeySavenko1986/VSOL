(async () => {
    // =========================================================
    // ЕДИНЫЙ ПАРСЕР АНАЛИТИКИ ВСОЛ — MULTI-SEASON + LOCAL PLAYERS
    // Федерация определяется автоматически из URL открытой страницы.
    // Результат: общая статистика + отдельные листы сезонов в XLSX.
    // =========================================================

    // ==================== КОНФИГУРАТОР ====================

    const SEASONS = [78, 79];

    const REQUEST_DELAY = 180;
    const LOG_EVERY = 25;

    const BASE_URL = "https://www.virtualsoccer.ru/";
    const XLSX_CDN =
        "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";

    // =========================================================
    // СПРАВОЧНИКИ
    // =========================================================

    const CATEGORIES = [
        "Кубок межсезонья",
        "Конференция",
        "Чемпионат",
        "Кубок страны",
        "Кубок вызова",
        "Переходные матчи",
        "Мирокубки",
        "Национальный суперкубок",
        "Коммерческие турниры",
        "Товарищеские матчи",
        "Прочее"
    ];

    // ГЛОБАЛЬНЫЙ ФИЛЬТР КАТЕГОРИЙ.
    // true — категория участвует во всей аналитике и экспорте.
    // false — матчи категории полностью исключаются из расчётов и Excel.
    // По умолчанию включены все категории.
    const CATEGORY_ENABLED = {
        "Кубок межсезонья": true,
        "Конференция": true,
        "Чемпионат": true,
        "Кубок страны": true,
        "Кубок вызова": true,
        "Переходные матчи": true,
        "Мирокубки": true,
        "Национальный суперкубок": true,
        "Коммерческие турниры": true,
        "Товарищеские матчи": true,
        "Прочее": true
    };

    const ACTIVE_CATEGORIES = CATEGORIES.filter(
        category => CATEGORY_ENABLED[category] === true
    );

    const FACTORS = {
        ps1: "Соотношение рейтингов сил команд",
        ps2: "Соотношение стоимостей команд",
        ps3: "За уровень соревнования",
        ps4: "За настрой на игру",
        ps5: "За оптимальность позиций",
        ps6: "За оптимальность состава",
        ps7: "За счёт матча"
    };

    const EXTRA_FACTORS = {
        "За перспективность роста силы:": "prs",
        "За перспективность падения силы:": "pps"
    };

    const FACTOR_HEADERS = {
        ps1: "Соотношение рейтингов сил команд",
        ps2: "Соотношение стоимостей команд",
        ps3: "За уровень соревнования",
        ps4: "За настрой на игру",
        ps5: "За оптимальность позиций",
        ps6: "За оптимальность состава",
        ps7: "За счёт матча",
        prs: "ПРС",
        pps: "ППС"
    };

    // =========================================================
    // ПРОВЕРКА КОНФИГУРАЦИИ И URL
    // =========================================================

    if (window.VSOL_UNIFIED_MULTI_RUNNING) {
        console.error("Много-сезонный парсер уже запущен.");
        return;
    }

    if (
        !Array.isArray(SEASONS) ||
        !SEASONS.length ||
        SEASONS.some(s => !Number.isInteger(s) || s <= 0) ||
        new Set(SEASONS).size !== SEASONS.length
    ) {
        console.error(
            "Некорректный список сезонов. Используй, например: [78, 79]."
        );
        return;
    }

    const invalidCategorySettings = CATEGORIES.filter(
        category => typeof CATEGORY_ENABLED[category] !== "boolean"
    );

    if (
        invalidCategorySettings.length ||
        !ACTIVE_CATEGORIES.length
    ) {
        console.error(
            "Некорректный фильтр категорий. Для каждой категории " +
            "укажи true или false; должна остаться хотя бы одна включённая."
        );
        console.table(invalidCategorySettings.map(category => ({ category })));
        return;
    }

    const currentUrl = new URL(location.href);

    if (!currentUrl.pathname.endsWith("/teams_cntr.php")) {
        console.error(
            "Открой страницу федерации teams_cntr.php?num=... и запусти скрипт там."
        );
        return;
    }

    const federationId = currentUrl.searchParams.get("num");

    if (!federationId || !/^\d+$/.test(federationId)) {
        console.error(
            "Не удалось определить ID федерации из параметра num в URL."
        );
        return;
    }

    const FEDERATION_ID = Number(federationId);

    window.VSOL_UNIFIED_MULTI_RUNNING = true;

    const multiResult = {
        federationId: FEDERATION_ID,
        seasons: [...SEASONS],
        startedAt: new Date().toISOString(),

        federationTeams: [],
        seasonResults: [],
        teamProfiles: [],

        totals: null,

        errors: [],
        warnings: [],

        completed: false
    };

    window.VSOL_UNIFIED_MULTI_SEASON_DATA = multiResult;

    // =========================================================
    // ОБЩИЕ ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
    // =========================================================

    const sleep = ms =>
        new Promise(resolve => setTimeout(resolve, ms));

    const normalizeText = value =>
        String(value ?? "").replace(/\s+/g, " ").trim();

    const toNumber = value => {
        if (
            value === null ||
            value === undefined ||
            value === ""
        ) {
            return null;
        }

        const match = String(value)
            .replace(",", ".")
            .match(/[-+]?\d+(?:\.\d+)?/);

        return match ? Number(match[0]) : null;
    };

    const unique = values =>
        [...new Set(
            values.filter(
                value =>
                    value !== null &&
                    value !== undefined &&
                    value !== ""
            )
        )];

    const getIdFromUrl = (url, possibleParams) => {
        if (!url) return null;

        try {
            const parsed = new URL(url, BASE_URL);

            for (const param of possibleParams) {
                const value = parsed.searchParams.get(param);

                if (value) return String(value);
            }
        } catch (error) {
            // Используем резервное извлечение ниже.
        }

        for (const param of possibleParams) {
            const match = String(url).match(
                new RegExp("[?&]" + param + "=([^&]+)")
            );

            if (match) {
                return decodeURIComponent(match[1]);
            }
        }

        return null;
    };

    const makeEmptyCategory = () => ({
        matches: 0,
        plus: 0,
        minus: 0,
        balance: 0
    });

    const makeEmptyFactors = () => ({
        ps1: 0,
        ps2: 0,
        ps3: 0,
        ps4: 0,
        ps5: 0,
        ps6: 0,
        ps7: 0,
        prs: 0,
        pps: 0
    });

    // =========================================================
    // КЛАССИФИКАЦИЯ ТУРНИРОВ
    // =========================================================

    const classifyTournament = (name, url) => {
        const tournamentName =
            normalizeText(name).toLowerCase();

        let pathname = "";

        if (url && url !== "Без ссылки") {
            try {
                pathname = new URL(url, BASE_URL)
                    .pathname.toLowerCase();
            } catch (error) {
                pathname = String(url).toLowerCase();
            }
        }

        if (pathname.includes("cupm_table.php")) {
            return "Кубок межсезонья";
        }

        if (pathname.includes("cupnew_table.php")) {
            return "Конференция";
        }

        if (pathname.includes("v2champ.php")) {
            return "Чемпионат";
        }

        if (pathname.includes("v2ks.php")) {
            return "Кубок страны";
        }

        if (pathname.includes("v2challenge.php")) {
            return "Кубок вызова";
        }

        if (pathname.includes("v2perexod.php")) {
            return "Переходные матчи";
        }

        if (
            pathname.includes("confederation_cup.php") ||
            pathname.includes("v2continent_supercup.php") ||
            tournamentName.includes("межконтинентальный кубок")
        ) {
            return "Мирокубки";
        }

        if (pathname.includes("v2nation_supercup.php")) {
            return "Национальный суперкубок";
        }

        if (
            pathname.includes("commercial") ||
            pathname.includes("commerc") ||
            tournamentName.includes("комм. турнир") ||
            tournamentName.includes("коммерческий турнир")
        ) {
            return "Коммерческие турниры";
        }

        if (tournamentName.includes("товарищеский матч")) {
            return "Товарищеские матчи";
        }

        return "Прочее";
    };

    // =========================================================
    // ПАРСИНГ ОБРАБОТЧИКОВ ФАКТОРОВ НА СТРАНИЦЕ МАТЧА
    // =========================================================

    const parseHandler = (html, side) => {
        const token = `$("#pnts_${side}").click(function()`;

        const start = html.indexOf(token);

        const end = start >= 0
            ? html.indexOf("\n})", start)
            : -1;

        const handler = start >= 0 && end >= 0
            ? html.slice(start, end)
            : "";

        const values = {};

        for (let i = 1; i <= 8; i++) {
            const regex = new RegExp(
                '\\$\\("#ps' + i + '"\\)\\.html\\("<b>(.*?)</b>"\\)'
            );

            values[`ps${i}`] =
                toNumber(handler.match(regex)?.[1] ?? null);
        }

        const extraLabel =
            handler.match(
                /\$\("#psC1"\)\.show\(\)\.html\("([^"]*)"\)/
            )?.[1] ?? null;

        const extraValue = toNumber(
            handler.match(
                /\$\("#psC2"\)\.show\(\)\.html\("<b>(.*?)<\/b>"\)/
            )?.[1] ?? null
        );

        const mvp = handler.includes('$("#trb").show()')
            ? true
            : handler.includes('$("#trb").hide()')
                ? false
                : null;

        const extraRow = handler.includes('$("#tra").show()')
            ? true
            : handler.includes('$("#tra").hide()')
                ? false
                : null;

        return {
            handlerFound: Boolean(handler),
            ...values,
            extraLabel,
            extraValue,
            extraRow,
            mvp
        };
    };

    const readPointValue = (cell, title) => {
        const img = cell.querySelector(
            `img[title="${title}"]`
        );

        if (!img) return null;

        return toNumber(
            img.nextElementSibling?.textContent.trim() ?? "0"
        );
    };

    // Извлекает JSON-массив plrdat из архивного ростера.
    // Конец массива ищется сканированием скобок с учётом строк и escape-последовательностей.
    const parseArchiveNationalityMap = html => {
        const assignment = /\\bplrdat\\s*=\\s*/.exec(html);

        if (!assignment) {
            throw new Error("В архивном ростере не найден массив plrdat.");
        }

        const arrayStart = html.indexOf("[", assignment.index + assignment[0].length);

        if (arrayStart < 0) {
            throw new Error("Не найдена открывающая скобка массива plrdat.");
        }

        let depth = 0;
        let inString = false;
        let escaped = false;
        let arrayEnd = -1;

        for (let i = arrayStart; i < html.length; i++) {
            const char = html[i];

            if (inString) {
                if (escaped) {
                    escaped = false;
                } else if (char === "\\\\") {
                    escaped = true;
                } else if (char === '"') {
                    inString = false;
                }
                continue;
            }

            if (char === '"') {
                inString = true;
            } else if (char === "[") {
                depth++;
            } else if (char === "]") {
                depth--;

                if (depth === 0) {
                    arrayEnd = i;
                    break;
                }
            }
        }

        if (arrayEnd < 0) {
            throw new Error("Не удалось определить конец массива plrdat.");
        }

        const players = JSON.parse(html.slice(arrayStart, arrayEnd + 1));

        if (!Array.isArray(players)) {
            throw new Error("Массив plrdat имеет неожиданный формат.");
        }

        const result = new Map();

        for (const player of players) {
            if (player?.plr_id == null || player?.nat_id == null) continue;
            result.set(String(player.plr_id), String(player.nat_id));
        }

        return result;
    };

    // Резервный источник национальности для игроков, отсутствующих в архивном ростере.
    const parsePlayerNationality = (html, playerId) => {
        const doc = new DOMParser().parseFromString(html, "text/html");

        const playerLink = [...doc.querySelectorAll('a[href*="player.php?num="]')]
            .find(link =>
                getIdFromUrl(link.href, ["num"]) === String(playerId)
            );

        const row = playerLink?.closest("tr");

        if (!row) return null;

        const flag = [...row.querySelectorAll('img[src*="cntr/"]')]
            .find(img => /cntr\\/\\d+\\.gif/i.test(img.getAttribute("src") || ""));

        const match = flag?.getAttribute("src")?.match(/cntr\\/(\\d+)\\.gif/i);

        return match?.[1] ?? null;
    };

    // Читает строки состава конкретной команды на странице матча.
    // Пустая позиция + числовой рейтинг означает выход на замену.
    // Неиспользованный запасной имеет "-" в позиции и рейтинге.
    const parseMatchLineup = (doc, expectedTeamName) => {
        const rosterTables = [...doc.querySelectorAll("table")].filter(table => {
            const firstRow = table.querySelector("tr");
            if (!firstRow) return false;

            const cells = [...firstRow.querySelectorAll("th, td")];

            return (
                cells.length === 12 &&
                normalizeText(cells[0].innerText) === "Поз"
            );
        });

        const table = rosterTables.find(candidate => {
            const cells = [...candidate.querySelector("tr")
                .querySelectorAll("th, td")];

            return normalizeText(cells[1]?.innerText) ===
                normalizeText(expectedTeamName);
        });

        if (!table) {
            return {
                found: false,
                availableTables: rosterTables.map(candidate => {
                    const cells = [...candidate.querySelector("tr")
                        .querySelectorAll("th, td")];
                    return normalizeText(cells[1]?.innerText);
                }),
                players: []
            };
        }

        const players = [];

        for (const row of table.querySelectorAll("tr")) {
            const cells = [...row.querySelectorAll(":scope > th, :scope > td")];

            if (cells.length !== 12) continue;

            const playerLink = cells[1].querySelector('a[href*="player.php?num="]');
            if (!playerLink) continue;

            const playerId = getIdFromUrl(playerLink.href, ["num"]);
            if (!playerId) continue;

            const position = normalizeText(cells[0].innerText);
            const age = toNumber(cells[2].innerText);
            const rating = toNumber(cells[9].innerText);

            const played = position
                ? position !== "-"
                : rating !== null;

            const marks = [...cells[1].querySelectorAll("img")];

            const plus = marks.filter(img =>
                img.title === "Плюс балл силы" ||
                /(?:^|\\/)up\\.svg(?:$|\\?)/i.test(img.getAttribute("src") || "")
            ).length;

            const minus = marks.filter(img =>
                img.title === "Минус балл силы" ||
                /(?:^|\\/)dn\\.svg(?:$|\\?)/i.test(img.getAttribute("src") || "")
            ).length;

            if (!plus && !minus) continue;

            players.push({
                id: String(playerId),
                name: normalizeText(playerLink.textContent),
                age,
                position,
                rating,
                played,
                plus,
                minus
            });
        }

        return {
            found: true,
            teamName: normalizeText(expectedTeamName),
            players
        };
    };

    // =========================================================
    // ЭТАП 1. СБОР СПИСКА КОМАНД ФЕДЕРАЦИИ
    // =========================================================

    const collectFederationTeams = () => {
        console.log("ЭТАП 1. Читаем список команд федерации...");

        const tables = [
            ...document.querySelectorAll("table.tbl")
        ];

        const teamTable = tables.find(table => {
            const headers = [
                ...table.querySelectorAll(
                    "tr:first-child th, tr:first-child td"
                )
            ].map(cell =>
                normalizeText(cell.innerText).toLowerCase()
            );

            return (
                headers.some(
                    text => text.includes("название команды")
                ) &&
                headers.some(
                    text => text === "див" || text.includes("див")
                )
            );
        });

        if (!teamTable) {
            throw new Error(
                "Не найдена таблица команд федерации на открытой странице."
            );
        }

        const teamMap = new Map();

        for (const row of teamTable.querySelectorAll("tr")) {
            const link = row.querySelector(
                'a[href*="roster.php"]'
            );

            if (!link) continue;

            const teamId = getIdFromUrl(
                link.href,
                ["num"]
            );

            if (!teamId) continue;

            teamMap.set(String(teamId), {
                id: String(teamId),
                name: normalizeText(link.textContent),
                url: link.href
            });
        }

        const teams = [...teamMap.values()];

        if (!teams.length) {
            throw new Error(
                "Список команд федерации оказался пустым."
            );
        }

        console.log(`Найдено команд: ${teams.length}`);
        console.table(teams);

        return teams;
    };

    // =========================================================
    // ЭТАП 2. СБОР МАТЧЕЙ ОДНОГО СЕЗОНА
    // =========================================================

    const collectSeasonMatches = async (
        season,
        federationTeams
    ) => {
        console.log("");
        console.log(
            `СЕЗОН ${season}. ЭТАП 1. Собираем матчи команд...`
        );

        const seasonResult = {
            season,

            startedAt: new Date().toISOString(),

            federationTeams: federationTeams.map(team => ({
                ...team
            })),

            matches: [],
            teamProfiles: [],

            totals: null,
            categorySummary: null,
            factorSummary: null,

            errors: [],
            warnings: [],

            diagnostics: {
                sourceTeamPages: federationTeams.length,
                sourceMatchEntries: 0,
                uniqueMatches: 0,
                parsedMatches: 0,
                teamMatchEntries: 0,
                factorEntries: 0,
                categoryConflicts: 0,
                unknownTournaments: 0,
                missingFactorValues: {}
            },

            completed: false
        };

        const federationIds = new Set(
            federationTeams.map(team => String(team.id))
        );

        const archiveNationalityCache = new Map();
        const playerNationalityCache = new Map();

        const getArchiveNationalityMap = async teamId => {
            const key = String(teamId);

            if (!archiveNationalityCache.has(key)) {
                const promise = (async () => {
                    const url =
                        `${BASE_URL}roster.php?num=${key}&sort=2&archive=${season}`;

                    const response = await fetch(url);

                    if (!response.ok) {
                        throw new Error(
                            `Архивный ростер команды ${key}: HTTP ${response.status}`
                        );
                    }

                    return parseArchiveNationalityMap(await response.text());
                })();

                archiveNationalityCache.set(key, promise);
            }

            return archiveNationalityCache.get(key);
        };

        const getPlayerNationality = async playerId => {
            const key = String(playerId);

            if (!playerNationalityCache.has(key)) {
                const promise = (async () => {
                    const response = await fetch(
                        `${BASE_URL}player.php?num=${key}`
                    );

                    if (!response.ok) {
                        throw new Error(
                            `Профиль игрока ${key}: HTTP ${response.status}`
                        );
                    }

                    return parsePlayerNationality(
                        await response.text(),
                        key
                    );
                })();

                playerNationalityCache.set(key, promise);
            }

            return playerNationalityCache.get(key);
        };

        const matchMap = new Map();

        for (
            let teamIndex = 0;
            teamIndex < federationTeams.length;
            teamIndex++
        ) {
            const team = federationTeams[teamIndex];

            try {
                const url =
                    `${BASE_URL}roster_m.php?num=${team.id}&season=${season}`;

                const response = await fetch(url);

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                const html = await response.text();

                const doc = new DOMParser().parseFromString(
                    html,
                    "text/html"
                );

                const table = [
                    ...doc.querySelectorAll("table.tbl")
                ].find(table =>
                    table.querySelector('a[href*="viewmatch.php"]')
                );

                if (!table) {
                    seasonResult.warnings.push({
                        stage: "match_collection",
                        teamId: team.id,
                        teamName: team.name,
                        type: "match_table_not_found"
                    });

                    continue;
                }

                const rows = [...table.querySelectorAll("tr")];

                for (const row of rows) {
                    const matchLink = row.querySelector(
                        'a[href*="viewmatch.php"]'
                    );

                    if (!matchLink) continue;

                    const matchId = getIdFromUrl(
                        matchLink.href,
                        ["match_id", "id"]
                    );

                    if (!matchId) {
                        seasonResult.warnings.push({
                            stage: "match_collection",
                            teamId: team.id,
                            type: "match_id_not_found",
                            url: matchLink.href
                        });

                        continue;
                    }

                    const cells = [
                        ...row.querySelectorAll(":scope > td")
                    ];

                    const tournamentCell = cells[2] ?? null;
                    const stageCell = cells[3] ?? null;

                    const tournamentLink =
                        tournamentCell?.querySelector("a[href]") ?? null;

                    const tournamentName =
                        normalizeText(
                            tournamentCell?.innerText ?? ""
                        ) || "Без названия";

                    const tournamentUrl = tournamentLink
                        ? tournamentLink.href
                        : null;

                    const category = classifyTournament(
                        tournamentName,
                        tournamentUrl
                    );

                    seasonResult.diagnostics.sourceMatchEntries++;

                    if (!matchMap.has(String(matchId))) {
                        matchMap.set(String(matchId), {
                            matchId: String(matchId),
                            url: matchLink.href,

                            sourceTeamIds: [],
                            tournamentNames: [],
                            tournamentUrls: [],
                            categories: [],
                            stages: []
                        });
                    }

                    const match = matchMap.get(String(matchId));

                    match.sourceTeamIds.push(String(team.id));
                    match.tournamentNames.push(tournamentName);

                    if (tournamentUrl) {
                        match.tournamentUrls.push(tournamentUrl);
                    }

                    match.categories.push(category);

                    const stage = normalizeText(
                        stageCell?.innerText ?? ""
                    );

                    if (stage) {
                        match.stages.push(stage);
                    }
                }

            } catch (error) {
                seasonResult.errors.push({
                    stage: "match_collection",
                    teamId: team.id,
                    teamName: team.name,
                    error: String(error)
                });
            }

            if (
                (teamIndex + 1) % 5 === 0 ||
                teamIndex + 1 === federationTeams.length
            ) {
                console.log(
                    `Сезон ${season}: страницы команд ` +
                    `${teamIndex + 1}/${federationTeams.length}; ` +
                    `уникальных матчей: ${matchMap.size}`
                );
            }

            if (teamIndex + 1 < federationTeams.length) {
                await sleep(REQUEST_DELAY);
            }
        }

        let sourceMatches = [...matchMap.values()];

        seasonResult.diagnostics.discoveredMatches = sourceMatches.length;

        for (const match of sourceMatches) {
            match.sourceTeamIds = unique(match.sourceTeamIds);
            match.tournamentNames = unique(match.tournamentNames);
            match.tournamentUrls = unique(match.tournamentUrls);
            match.categories = unique(match.categories);
            match.stages = unique(match.stages);

            if (match.categories.length > 1) {
                seasonResult.diagnostics.categoryConflicts++;

                seasonResult.errors.push({
                    stage: "tournament_classification",
                    matchId: match.matchId,
                    type: "category_conflict",
                    categories: match.categories,
                    tournamentNames: match.tournamentNames,
                    tournamentUrls: match.tournamentUrls
                });
            }

            if (match.categories.includes("Прочее")) {
                seasonResult.diagnostics.unknownTournaments++;
            }

            match.tournament = {
                name: match.tournamentNames[0] ?? "Без названия",
                url: match.tournamentUrls[0] ?? null,
                category: match.categories[0] ?? "Прочее",
                stage: match.stages[0] ?? null,

                originalNames: match.tournamentNames,
                originalUrls: match.tournamentUrls
            };
        }

        // Глобальный фильтр применяется до разбора матчей и до любых агрегатов.
        // Матчи выключенных категорий не попадут ни в одну метрику или лист Excel.
        sourceMatches = sourceMatches.filter(match =>
            match.categories.length === 1 &&
            CATEGORY_ENABLED[match.tournament.category] === true
        );

        seasonResult.diagnostics.uniqueMatches = sourceMatches.length;

        console.log(
            `Сезон ${season}: сбор матчей завершён.`
        );

        console.table({
            season,
            federationTeams: federationTeams.length,
            sourceMatchEntries:
                seasonResult.diagnostics.sourceMatchEntries,
            uniqueMatches:
                seasonResult.diagnostics.uniqueMatches,
            categoryConflicts:
                seasonResult.diagnostics.categoryConflicts,
            unknownTournaments:
                seasonResult.diagnostics.unknownTournaments
        });

        // =====================================================
        // ЭТАП 3. МАССОВЫЙ РАЗБОР МАТЧЕЙ
        // =====================================================

        console.log(
            `СЕЗОН ${season}. ЭТАП 2. Разбираем ` +
            `${sourceMatches.length} уникальных матчей...`
        );

        const started = Date.now();

        for (
            let index = 0;
            index < sourceMatches.length;
            index++
        ) {
            const match = sourceMatches[index];

            // Конфликтующие классификации не агрегируем.
            if (match.categories.length > 1) {
                continue;
            }

            try {
                const response = await fetch(match.url);

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                const html = await response.text();

                const doc = new DOMParser().parseFromString(
                    html,
                    "text/html"
                );

                const row = doc.querySelector("#pnts_1")
                    ?.closest("tr");

                if (!row) {
                    throw new Error(
                        "Не найдена строка #pnts_1"
                    );
                }

                const cells = [
                    ...row.querySelectorAll(":scope > td")
                ];

                if (cells.length < 3) {
                    throw new Error(
                        `Недостаточно ячеек в строке: ${cells.length}`
                    );
                }

                const links = [
                    ...cells[1].querySelectorAll(
                        'a[href*="roster.php"]'
                    )
                ];

                if (links.length < 2) {
                    throw new Error(
                        `Найдено ссылок на команды: ${links.length}`
                    );
                }

                const teams = [];

                for (const side of [1, 2]) {
                    const link = links[side - 1];

                    const cell = cells[
                        side === 1 ? 0 : 2
                    ];

                    const teamId = getIdFromUrl(
                        link.href,
                        ["num"]
                    );

                    if (!teamId) {
                        throw new Error(
                            `Не удалось определить ID команды на стороне ${side}`
                        );
                    }

                    const team = {
                        matchId: String(match.matchId),
                        category: match.tournament.category,

                        side,
                        id: String(teamId),
                        name: normalizeText(link.textContent),

                        plus: readPointValue(
                            cell,
                            "Плюс балл силы"
                        ),

                        minus: readPointValue(
                            cell,
                            "Минус балл силы"
                        ),

                        localPlusU19: 0,
                        localPlusU23: 0,
                        localPlusOther: 0,
                        localPlayers: [],

                        ...parseHandler(html, side)
                    };

                    if (federationIds.has(String(team.id))) {
                        const lineup = parseMatchLineup(doc, team.name);

                        if (!lineup.found) {
                            seasonResult.warnings.push({
                                stage: "local_players",
                                matchId: match.matchId,
                                teamId: team.id,
                                type: "lineup_table_not_found",
                                teamName: team.name,
                                availableTables: lineup.availableTables
                            });
                        } else {
                            const plusRecipients = lineup.players.filter(
                                player => player.plus > 0
                            );

                            if (plusRecipients.length) {
                                let archiveMap = null;

                                try {
                                    archiveMap = await getArchiveNationalityMap(team.id);
                                } catch (error) {
                                    seasonResult.warnings.push({
                                        stage: "local_players",
                                        matchId: match.matchId,
                                        teamId: team.id,
                                        type: "archive_nationality_failed",
                                        error: String(error)
                                    });
                                }

                                for (const player of plusRecipients) {
                                    if (!player.played) {
                                        seasonResult.warnings.push({
                                            stage: "local_players",
                                            matchId: match.matchId,
                                            teamId: team.id,
                                            playerId: player.id,
                                            playerName: player.name,
                                            type: "point_awarded_to_nonparticipant"
                                        });
                                        continue;
                                    }

                                    if (player.age === null) {
                                        seasonResult.warnings.push({
                                            stage: "local_players",
                                            matchId: match.matchId,
                                            teamId: team.id,
                                            playerId: player.id,
                                            playerName: player.name,
                                            type: "player_age_missing"
                                        });
                                        continue;
                                    }

                                    let natId =
                                        archiveMap?.get(String(player.id)) ?? null;

                                    if (!natId) {
                                        try {
                                            natId = await getPlayerNationality(player.id);
                                        } catch (error) {
                                            seasonResult.warnings.push({
                                                stage: "local_players",
                                                matchId: match.matchId,
                                                teamId: team.id,
                                                playerId: player.id,
                                                playerName: player.name,
                                                type: "profile_nationality_failed",
                                                error: String(error)
                                            });
                                        }
                                    }

                                    if (!natId) {
                                        seasonResult.warnings.push({
                                            stage: "local_players",
                                            matchId: match.matchId,
                                            teamId: team.id,
                                            playerId: player.id,
                                            playerName: player.name,
                                            type: "nationality_not_found"
                                        });
                                        continue;
                                    }

                                    if (String(natId) !== String(FEDERATION_ID)) {
                                        continue;
                                    }

                                    const group = player.age <= 19
                                        ? "U19"
                                        : player.age <= 23
                                            ? "U23"
                                            : "OTHER";

                                    if (group === "U19") {
                                        team.localPlusU19 += player.plus;
                                    } else if (group === "U23") {
                                        team.localPlusU23 += player.plus;
                                    } else {
                                        team.localPlusOther += player.plus;
                                    }

                                    team.localPlayers.push({
                                        id: player.id,
                                        name: player.name,
                                        age: player.age,
                                        natId: String(natId),
                                        plus: player.plus,
                                        group
                                    });
                                }
                            }
                        }
                    }

                    if (
                        team.plus === null ||
                        team.minus === null
                    ) {
                        seasonResult.warnings.push({
                            matchId: match.matchId,
                            teamId: team.id,
                            type: "missing_point_values",
                            plus: team.plus,
                            minus: team.minus
                        });
                    }

                    if (!team.handlerFound) {
                        seasonResult.warnings.push({
                            matchId: match.matchId,
                            teamId: team.id,
                            type: "missing_handler"
                        });
                    }

                    teams.push(team);
                }

                const score =
                    cells[1].innerText.match(
                        /\b(\d+:\d+)\b/
                    )?.[1] ?? null;

                if (!score) {
                    seasonResult.warnings.push({
                        matchId: match.matchId,
                        type: "missing_score"
                    });
                }

                const parsedIds = teams.map(
                    team => String(team.id)
                );

                const missingSourceIds =
                    match.sourceTeamIds.filter(
                        id => !parsedIds.includes(String(id))
                    );

                if (missingSourceIds.length) {
                    seasonResult.warnings.push({
                        matchId: match.matchId,
                        type: "source_team_mismatch",
                        sourceTeamIds: match.sourceTeamIds,
                        parsedTeamIds: parsedIds,
                        missingSourceIds
                    });
                }

                seasonResult.matches.push({
                    matchId: match.matchId,
                    url: match.url,

                    sourceTeamIds: match.sourceTeamIds,

                    score,

                    tournament: match.tournament,

                    tournamentNames: match.tournamentNames,
                    tournamentUrls: match.tournamentUrls,

                    teams
                });

            } catch (error) {
                seasonResult.errors.push({
                    stage: "match_parsing",
                    matchId: match.matchId,
                    url: match.url,
                    error: String(error)
                });
            }

            if (
                (index + 1) % LOG_EVERY === 0 ||
                index + 1 === sourceMatches.length
            ) {
                const elapsed = Math.round(
                    (Date.now() - started) / 1000
                );

                const parsingErrors =
                    seasonResult.errors.filter(
                        item => item.stage === "match_parsing"
                    );

                console.log(
                    `Сезон ${season}: разобрано ` +
                    `${index + 1}/${sourceMatches.length}; ` +
                    `успешно ${seasonResult.matches.length}; ` +
                    `ошибок ${parsingErrors.length}; ` +
                    `${elapsed} сек.`
                );
            }

            if (index + 1 < sourceMatches.length) {
                await sleep(REQUEST_DELAY);
            }
        }

        seasonResult.diagnostics.parsedMatches =
            seasonResult.matches.length;

        // =====================================================
        // ЭТАП 4. ПРОФИЛИ КОМАНД
        // =====================================================

        console.log(
            `СЕЗОН ${season}. ЭТАП 3. Формируем профили команд...`
        );

        const profiles = new Map();

        for (const team of federationTeams) {
            const categories = {};

            for (const category of ACTIVE_CATEGORIES) {
                categories[category] = makeEmptyCategory();
            }

            profiles.set(String(team.id), {
                id: String(team.id),
                name: team.name,

                matches: 0,
                plus: 0,
                minus: 0,
                balance: 0,

                categories,

                factors: makeEmptyFactors(),

                mvp: 0,

                localPlusU19: 0,
                localPlusU23: 0,
                localPlusOther: 0,

                friendly: makeEmptyCategory(),
                worldcups: makeEmptyCategory(),

                diagnostics: {
                    factorEntries: 0,
                    missingFactorValues: 0,
                    missingPointValues: 0
                }
            });
        }

        const missingFactorCounts = {};

        for (const key of Object.keys(FACTORS)) {
            missingFactorCounts[key] = 0;
        }

        let totalFactorEntries = 0;

        for (const match of seasonResult.matches) {
            const category = CATEGORIES.includes(
                match.tournament.category
            )
                ? match.tournament.category
                : "Прочее";

            for (const team of match.teams) {
                const id = String(team.id);

                if (!federationIds.has(id)) continue;

                const profile = profiles.get(id);

                if (!profile) continue;

                const plus = team.plus ?? 0;
                const minus = team.minus ?? 0;

                // Общие фактические показатели.
                profile.matches++;
                profile.plus += plus;
                profile.minus += minus;

                // Показатели по категориям турниров.
                const categoryStats =
                    profile.categories[category];

                categoryStats.matches++;
                categoryStats.plus += plus;
                categoryStats.minus += minus;

                // Отдельные блоки для удобства анализа.
                if (category === "Товарищеские матчи") {
                    profile.friendly.matches++;
                    profile.friendly.plus += plus;
                    profile.friendly.minus += minus;
                }

                if (category === "Мирокубки") {
                    profile.worldcups.matches++;
                    profile.worldcups.plus += plus;
                    profile.worldcups.minus += minus;
                }

                // MVP учитываем по всем турнирам.
                if (team.mvp === true) {
                    profile.mvp++;
                }

                profile.localPlusU19 += team.localPlusU19 ?? 0;
                profile.localPlusU23 += team.localPlusU23 ?? 0;
                profile.localPlusOther += team.localPlusOther ?? 0;

                if (
                    team.plus === null ||
                    team.minus === null
                ) {
                    profile.diagnostics.missingPointValues++;
                }

                // Факторы не учитываются в товарищеских матчах.
                if (category !== "Товарищеские матчи") {
                    totalFactorEntries++;
                    profile.diagnostics.factorEntries++;

                    for (const key of Object.keys(FACTORS)) {
                        const value = team[key];

                        if (
                            value === null ||
                            value === undefined
                        ) {
                            missingFactorCounts[key]++;

                            profile.diagnostics
                                .missingFactorValues++;

                            continue;
                        }

                        profile.factors[key] += value;
                    }

                    if (
                        team.extraLabel &&
                        Object.prototype.hasOwnProperty.call(
                            EXTRA_FACTORS,
                            team.extraLabel
                        ) &&
                        team.extraValue !== null
                    ) {
                        const extraKey =
                            EXTRA_FACTORS[team.extraLabel];

                        profile.factors[extraKey] +=
                            team.extraValue;
                    }
                }
            }
        }

        seasonResult.teamProfiles = [
            ...profiles.values()
        ].map(profile => {
            for (const category of ACTIVE_CATEGORIES) {
                const stats = profile.categories[category];

                stats.balance = stats.plus - stats.minus;
            }

            profile.friendly.balance =
                profile.friendly.plus -
                profile.friendly.minus;

            profile.worldcups.balance =
                profile.worldcups.plus -
                profile.worldcups.minus;

            profile.balance =
                profile.plus - profile.minus;

            return profile;
        });

        seasonResult.diagnostics.teamMatchEntries =
            seasonResult.teamProfiles.reduce(
                (sum, team) => sum + team.matches,
                0
            );

        seasonResult.diagnostics.factorEntries =
            totalFactorEntries;

        seasonResult.diagnostics.missingFactorValues =
            missingFactorCounts;

        // =====================================================
        // ЭТАП 5. СВОДКИ СЕЗОНА
        // =====================================================

        const totals = {
            teams: seasonResult.teamProfiles.length,

            uniqueMatches:
                seasonResult.diagnostics.uniqueMatches,

            parsedMatches:
                seasonResult.matches.length,

            teamMatchEntries: 0,

            plus: 0,
            minus: 0,
            balance: 0,

            mvp: 0,

            factorEntries: totalFactorEntries,

            prs: 0,
            pps: 0
        };

        const categorySummary = {};

        for (const category of ACTIVE_CATEGORIES) {
            categorySummary[category] =
                makeEmptyCategory();
        }

        const factorSummary = makeEmptyFactors();

        for (const team of seasonResult.teamProfiles) {
            totals.teamMatchEntries += team.matches;

            totals.plus += team.plus;
            totals.minus += team.minus;
            totals.mvp += team.mvp;

            totals.prs += team.factors.prs;
            totals.pps += team.factors.pps;

            for (const category of ACTIVE_CATEGORIES) {
                const source = team.categories[category];
                const target = categorySummary[category];

                target.matches += source.matches;
                target.plus += source.plus;
                target.minus += source.minus;
            }

            for (const key of Object.keys(factorSummary)) {
                factorSummary[key] += team.factors[key];
            }
        }

        totals.balance = totals.plus - totals.minus;

        for (const category of ACTIVE_CATEGORIES) {
            categorySummary[category].balance =
                categorySummary[category].plus -
                categorySummary[category].minus;
        }

        seasonResult.totals = totals;
        seasonResult.categorySummary = categorySummary;
        seasonResult.factorSummary = factorSummary;

        seasonResult.completed = true;
        seasonResult.finishedAt = new Date().toISOString();

        seasonResult.elapsedSeconds = Math.round(
            (Date.now() - started) / 1000
        );

        console.log("");
        console.log(
            `СЕЗОН ${season}. ОБРАБОТКА ЗАВЕРШЕНА`
        );

        console.table({
            season,
            federationTeams: federationTeams.length,

            sourceMatchEntries:
                seasonResult.diagnostics.sourceMatchEntries,

            uniqueMatches:
                seasonResult.diagnostics.uniqueMatches,

            parsedMatches:
                seasonResult.matches.length,

            teamMatchEntries:
                totals.teamMatchEntries,

            plus: totals.plus,
            minus: totals.minus,
            balance: totals.balance,

            mvp: totals.mvp,

            factorEntries: totals.factorEntries,

            prs: totals.prs,
            pps: totals.pps,

            parsingErrors:
                seasonResult.errors.filter(
                    x => x.stage === "match_parsing"
                ).length,

            classificationErrors:
                seasonResult.errors.filter(
                    x => x.type === "category_conflict"
                ).length,

            allErrors: seasonResult.errors.length,
            warnings: seasonResult.warnings.length,

            elapsedSeconds: seasonResult.elapsedSeconds
        });

        console.log(`Сезон ${season}: распределение по турнирам`);
        console.table(categorySummary);

        console.log(`Сезон ${season}: суммы факторов`);

        console.table(
            Object.entries(factorSummary).map(
                ([key, value]) => ({
                    factor: FACTOR_HEADERS[key],
                    key,
                    sum: value
                })
            )
        );

        console.log(`Сезон ${season}: профили команд`);

        console.table(
            seasonResult.teamProfiles.map(team => ({
                id: team.id,
                name: team.name,

                matches: team.matches,
                plus: team.plus,
                minus: team.minus,
                balance: team.balance,

                mvp: team.mvp,

                localPlusU19: team.localPlusU19,
                localPlusU23: team.localPlusU23,
                localPlusOther: team.localPlusOther,

                prs: team.factors.prs,
                pps: team.factors.pps
            }))
        );

        return seasonResult;
    };

    // =========================================================
    // ЭТАП 3. ОБЪЕДИНЕНИЕ ПРОФИЛЕЙ ВСЕХ СЕЗОНОВ
    // =========================================================

    const buildGeneralProfiles = seasonResults => {
        const profiles = new Map();

        const addTeamIfMissing = (team, season) => {
            const id = String(team.id);

            if (!profiles.has(id)) {
                const categories = {};

                for (const category of ACTIVE_CATEGORIES) {
                    categories[category] =
                        makeEmptyCategory();
                }

                profiles.set(id, {
                    id,
                    name: team.name,

                    seasons: {},

                    matches: 0,
                    plus: 0,
                    minus: 0,
                    balance: 0,

                    categories,

                    factors: makeEmptyFactors(),

                    mvp: 0,

                    localPlusU19: 0,
                    localPlusU23: 0,
                    localPlusOther: 0
                });
            }

            const profile = profiles.get(id);

            if (!profile.name && team.name) {
                profile.name = team.name;
            }

            return profile;
        };

        // Сначала создаём общий список всех команд.
        for (const seasonResult of seasonResults) {
            for (const team of seasonResult.teamProfiles) {
                addTeamIfMissing(team, seasonResult.season);
            }
        }

        // Для каждой команды создаём нулевые значения сезонов.
        for (const profile of profiles.values()) {
            for (const season of SEASONS) {
                profile.seasons[season] = {
                    matches: 0,
                    plus: 0,
                    minus: 0,
                    balance: 0,
                    mvp: 0,

                    localPlusU19: 0,
                    localPlusU23: 0,
                    localPlusOther: 0,

                    categories: Object.fromEntries(
                        ACTIVE_CATEGORIES.map(category => [
                            category,
                            makeEmptyCategory()
                        ])
                    ),

                    factors: makeEmptyFactors()
                };
            }
        }

        // Заполняем сезонные значения и суммируем общий профиль.
        for (const seasonResult of seasonResults) {
            const season = seasonResult.season;

            for (const team of seasonResult.teamProfiles) {
                const profile = profiles.get(String(team.id));
                const seasonProfile = profile.seasons[season];

                seasonProfile.matches = team.matches;
                seasonProfile.plus = team.plus;
                seasonProfile.minus = team.minus;
                seasonProfile.balance = team.balance;
                seasonProfile.mvp = team.mvp;

                seasonProfile.localPlusU19 = team.localPlusU19;
                seasonProfile.localPlusU23 = team.localPlusU23;
                seasonProfile.localPlusOther = team.localPlusOther;

                for (const category of ACTIVE_CATEGORIES) {
                    seasonProfile.categories[category] = {
                        ...team.categories[category]
                    };
                }

                seasonProfile.factors = {
                    ...team.factors
                };

                profile.matches += team.matches;
                profile.plus += team.plus;
                profile.minus += team.minus;
                profile.mvp += team.mvp;

                profile.localPlusU19 += team.localPlusU19;
                profile.localPlusU23 += team.localPlusU23;
                profile.localPlusOther += team.localPlusOther;

                for (const category of ACTIVE_CATEGORIES) {
                    const source = team.categories[category];
                    const target = profile.categories[category];

                    target.matches += source.matches;
                    target.plus += source.plus;
                    target.minus += source.minus;
                }

                for (const key of Object.keys(profile.factors)) {
                    profile.factors[key] += team.factors[key];
                }
            }
        }

        for (const profile of profiles.values()) {
            profile.balance =
                profile.plus - profile.minus;

            for (const category of ACTIVE_CATEGORIES) {
                const stats = profile.categories[category];

                stats.balance =
                    stats.plus - stats.minus;
            }
        }

        return [...profiles.values()].sort(
            (a, b) =>
                a.name.localeCompare(b.name, "ru") ||
                a.id.localeCompare(b.id)
        );
    };

    // =========================================================
    // ЭТАП 4. ПОДГОТОВКА EXCEL
    // =========================================================

    const buildExcelHeaders = () => {
        const headers = [
            "ID команды",
            "Команда",
            "Всего матчей"
        ];

        // Число матчей по категориям.
        for (const category of ACTIVE_CATEGORIES) {
            headers.push(`Матчи — ${category}`);
        }

        // Фактические результаты.
        headers.push(
            "Плюсовые баллы",
            "Минусовые баллы",
            "Баланс",
            "Набор баллов местных U19",
            "Набор баллов местных U23",
            "Набор баллов местных остальных"
        );

        // Результаты по турнирам.
        for (const category of ACTIVE_CATEGORIES) {
            headers.push(
                `Плюсы — ${category}`,
                `Минусы — ${category}`,
                `Баланс — ${category}`
            );
        }

        // Факторные суммы.
        for (const key of Object.keys(FACTOR_HEADERS)) {
            headers.push(FACTOR_HEADERS[key]);
        }

        headers.push("MVP");

        return headers;
    };

    const buildExcelRow = profile => {
        const row = [
            Number(profile.id),
            profile.name,
            profile.matches
        ];

        for (const category of ACTIVE_CATEGORIES) {
            row.push(
                profile.categories[category].matches
            );
        }

        row.push(
            profile.plus,
            profile.minus,
            profile.balance,
            profile.localPlusU19,
            profile.localPlusU23,
            profile.localPlusOther
        );

        for (const category of ACTIVE_CATEGORIES) {
            const stats = profile.categories[category];

            row.push(
                stats.plus,
                stats.minus,
                stats.balance
            );
        }

        for (const key of Object.keys(FACTOR_HEADERS)) {
            row.push(profile.factors[key]);
        }

        row.push(profile.mvp);

        return row;
    };

    const loadSheetJS = async () => {
        if (window.XLSX) {
            return window.XLSX;
        }

        console.log("Загружаем библиотеку Excel...");

        await new Promise((resolve, reject) => {
            const script = document.createElement("script");

            script.src = XLSX_CDN;
            script.onload = resolve;

            script.onerror = () => reject(
                new Error(
                    "Не удалось загрузить SheetJS с CDN."
                )
            );

            document.head.appendChild(script);
        });

        if (!window.XLSX) {
            throw new Error(
                "Библиотека SheetJS загрузилась некорректно."
            );
        }

        return window.XLSX;
    };

    const exportToExcel = async (
        seasonResults,
        generalProfiles
    ) => {
        console.log("ЭТАП 5. Формируем Excel...");

        const XLSX = await loadSheetJS();

        const workbook = XLSX.utils.book_new();

        const headers = buildExcelHeaders();

        const addProfileSheet = (sheetName, profiles) => {
            const rows = [
                headers,
                ...profiles.map(buildExcelRow)
            ];

            const worksheet =
                XLSX.utils.aoa_to_sheet(rows);

            worksheet["!cols"] = headers.map(header => ({
                wch: Math.min(
                    Math.max(String(header).length + 2, 14),
                    42
                )
            }));

            worksheet["!freeze"] = {
                xSplit: 2,
                ySplit: 1
            };

            worksheet["!autofilter"] = {
                ref: XLSX.utils.encode_range({
                    s: { r: 0, c: 0 },
                    e: {
                        r: rows.length - 1,
                        c: headers.length - 1
                    }
                })
            };

            XLSX.utils.book_append_sheet(
                workbook,
                worksheet,
                sheetName
            );
        };

        // Первый лист — общая статистика.
        addProfileSheet(
            "Общая статистика",
            generalProfiles
        );

        // Далее — отдельный лист каждого сезона.
        for (const seasonResult of seasonResults) {
            addProfileSheet(
                `Сезон ${seasonResult.season}`,
                seasonResult.teamProfiles
            );
        }

        const date = new Date()
            .toISOString()
            .slice(0, 10);

        const filename =
            `ВСОЛ_Аналитика_федерация_${FEDERATION_ID}_` +
            `${SEASONS.join("_")}_${date}.xlsx`;

        XLSX.writeFile(workbook, filename);

        console.log(
            `Excel сформирован: ${filename}`
        );

        return filename;
    };

    // =========================================================
    // ОСНОВНОЙ ЗАПУСК
    // =========================================================

    try {
        console.log("==================================================");
        console.log("ЕДИНЫЙ ПАРСЕР АНАЛИТИКИ ВСОЛ");
        console.log("==================================================");

        console.log("Федерация:", FEDERATION_ID);
        console.log("Сезоны:", SEASONS.join(", "));
        console.log("Задержка между запросами:", REQUEST_DELAY, "мс");
        console.log("Включённые категории:", ACTIVE_CATEGORIES.join(", "));
        console.log("Выключенные категории:", CATEGORIES.filter(
            category => !CATEGORY_ENABLED[category]
        ).join(", ") || "нет");

        // Список команд берём с открытой страницы федерации.
        const federationTeams = collectFederationTeams();

        multiResult.federationTeams = federationTeams;

        // Обрабатываем сезоны строго последовательно.
        for (let i = 0; i < SEASONS.length; i++) {
            const season = SEASONS[i];

            console.log("");
            console.log("##################################################");
            console.log(`НАЧИНАЕМ СЕЗОН ${season}`);
            console.log("##################################################");

            const seasonResult = await collectSeasonMatches(
                season,
                federationTeams
            );

            multiResult.seasonResults.push(seasonResult);

            if (!seasonResult.completed) {
                throw new Error(
                    `Сезон ${season} не завершил обработку.`
                );
            }
        }

        // Объединяем профили по ID команды.
        console.log("");
        console.log("ЭТАП 4. Объединяем данные сезонов...");

        multiResult.teamProfiles =
            buildGeneralProfiles(multiResult.seasonResults);

        // Общие контрольные показатели.
        const generalTotals = {
            teams: multiResult.teamProfiles.length,

            seasons: SEASONS.length,

            discoveredMatches: 0,
            uniqueMatches: 0,
            parsedMatches: 0,
            teamMatchEntries: 0,

            plus: 0,
            minus: 0,
            balance: 0,

            mvp: 0,

            localPlusU19: 0,
            localPlusU23: 0,
            localPlusOther: 0,

            prs: 0,
            pps: 0,

            factorEntries: 0,

            errors: 0,
            warnings: 0
        };

        for (const seasonResult of multiResult.seasonResults) {
            generalTotals.uniqueMatches +=
                seasonResult.diagnostics.uniqueMatches;

            generalTotals.parsedMatches +=
                seasonResult.diagnostics.parsedMatches;

            generalTotals.teamMatchEntries +=
                seasonResult.diagnostics.teamMatchEntries;

            generalTotals.factorEntries +=
                seasonResult.diagnostics.factorEntries;

            generalTotals.errors +=
                seasonResult.errors.length;

            generalTotals.warnings +=
                seasonResult.warnings.length;
        }

        for (const team of multiResult.teamProfiles) {
            generalTotals.plus += team.plus;
            generalTotals.minus += team.minus;
            generalTotals.mvp += team.mvp;

            generalTotals.localPlusU19 += team.localPlusU19;
            generalTotals.localPlusU23 += team.localPlusU23;
            generalTotals.localPlusOther += team.localPlusOther;

            generalTotals.prs += team.factors.prs;
            generalTotals.pps += team.factors.pps;
        }

        generalTotals.balance =
            generalTotals.plus - generalTotals.minus;

        multiResult.totals = generalTotals;

        // =====================================================
        // ЭКСПОРТ EXCEL
        // =====================================================

        const filename = await exportToExcel(
            multiResult.seasonResults,
            multiResult.teamProfiles
        );

        multiResult.export = {
            filename,
            completed: true
        };

        multiResult.completed = true;
        multiResult.finishedAt = new Date().toISOString();

        console.log("");
        console.log("==================================================");
        console.log("МНОГО-СЕЗОННЫЙ ПАРСЕР. ЗАГРУЗКА ЗАВЕРШЕНА");
        console.log("==================================================");

        console.log("ОБЩИЙ КОНТРОЛЬ:");

        console.table(generalTotals);

        console.log("КОНТРОЛЬ ПО СЕЗОНАМ:");

        console.table(
            multiResult.seasonResults.map(season => ({
                season: season.season,
                teams: season.teamProfiles.length,
                uniqueMatches:
                    season.diagnostics.uniqueMatches,
                parsedMatches:
                    season.diagnostics.parsedMatches,
                teamMatchEntries:
                    season.diagnostics.teamMatchEntries,
                plus: season.totals.plus,
                minus: season.totals.minus,
                balance: season.totals.balance,
                mvp: season.totals.mvp,
                prs: season.totals.prs,
                pps: season.totals.pps,
                errors: season.errors.length,
                warnings: season.warnings.length,
                seconds: season.elapsedSeconds
            }))
        );

        console.log("ОБЩИЕ ПРОФИЛИ КОМАНД:");

        console.table(
            multiResult.teamProfiles.map(team => ({
                id: team.id,
                name: team.name,
                matches: team.matches,
                plus: team.plus,
                minus: team.minus,
                balance: team.balance,
                mvp: team.mvp,
                localPlusU19: team.localPlusU19,
                localPlusU23: team.localPlusU23,
                localPlusOther: team.localPlusOther,
                prs: team.factors.prs,
                pps: team.factors.pps
            }))
        );

        console.log("");
        console.log("Файл Excel:", filename);

        console.log(
            "Полный результат: window.VSOL_UNIFIED_MULTI_SEASON_DATA"
        );

        console.log(
            "Результаты сезонов: " +
            "window.VSOL_UNIFIED_MULTI_SEASON_DATA.seasonResults"
        );

        console.log(
            "Общие профили: " +
            "window.VSOL_UNIFIED_MULTI_SEASON_DATA.teamProfiles"
        );

    } catch (error) {
        multiResult.errors.push({
            stage: "main",
            error: String(error)
        });

        multiResult.failed = true;

        console.error(
            "ОШИБКА МНОГО-СЕЗОННОГО ПАРСЕРА:",
            error
        );

        console.log(
            "Частично собранные данные доступны в " +
            "window.VSOL_UNIFIED_MULTI_SEASON_DATA"
        );

    } finally {
        window.VSOL_UNIFIED_MULTI_RUNNING = false;
    }

})();