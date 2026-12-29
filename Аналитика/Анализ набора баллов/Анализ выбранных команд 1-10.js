(async () => {
    // =========================================================
    // АНАЛИЗ ВЫБРАННЫХ КОМАНД ВСОЛ + МЕСТНЫЕ ИГРОКИ — MULTI-SEASON
    // Команды задаются в конфигураторе; страна каждой определяется по странице клуба.
    // Результат: общая статистика + отдельные листы сезонов в XLSX.
    // =========================================================

    // ==================== КОНФИГУРАТОР ====================

    // Укажи ID одной или нескольких команд. Например: [267, 3258]
    const TEAM_IDS = [267];

    // true — только проверить команды и их страны, не собирать матчи.
    // После проверки переключи на false для полного анализа.
    const COUNTRY_CHECK_ONLY = true;

    const SEASONS = [79];

    // Глобальный фильтр категорий: false полностью исключает матчи категории.
    const CATEGORY_FILTER = {
        "Кубок межсезонья": true, "Конференция": true, "Чемпионат": true,
        "Кубок страны": true, "Кубок вызова": true, "Переходные матчи": true,
        "Мирокубки": true, "Национальный суперкубок": true,
        "Коммерческие турниры": true, "Товарищеские матчи": true, "Прочее": true
    };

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

    const LOCAL_POINT_HEADERS = {
        localPlusU19: "Плюсы местных U19",
        localMinusU19: "Минусы местных U19",
        localBalanceU19: "Баланс местных U19",
        localPlusU23: "Плюсы местных U23",
        localMinusU23: "Минусы местных U23",
        localBalanceU23: "Баланс местных U23",
        localPlusOthers: "Плюсы местных остальных",
        localMinusOthers: "Минусы местных остальных",
        localBalanceOthers: "Баланс местных остальных"
    };

    // =========================================================
    // ПРОВЕРКА КОНФИГУРАЦИИ И URL
    // =========================================================

    if (window.VSOL_LOCAL_PLUS_TARGET_RUNNING) {
        console.error("Новая версия парсера уже запущена.");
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

    if (
        !Array.isArray(TEAM_IDS) ||
        !TEAM_IDS.length ||
        TEAM_IDS.some(id => !/^\d+$/.test(String(id)))
    ) {
        console.error(
            "Некорректный список TEAM_IDS. Укажи числовые ID команд, например [267, 3258]."
        );
        return;
    }

    const normalizedTeamIds = TEAM_IDS.map(id => String(id));

    if (new Set(normalizedTeamIds).size !== normalizedTeamIds.length) {
        console.error(
            "Некорректный список TEAM_IDS. Укажи уникальные числовые ID команд, например [267, 3258]."
        );
        return;
    }

    window.VSOL_LOCAL_PLUS_TARGET_RUNNING = true;

    const multiResult = {
        teamIds: [...normalizedTeamIds],
        seasons: [...SEASONS],
        startedAt: new Date().toISOString(),

        targetTeams: [],
        seasonResults: [],
        teamProfiles: [],

        totals: null,

        errors: [],
        warnings: [],

        completed: false
    };

    window.VSOL_LOCAL_PLUS_TARGET_SEASON_DATA = multiResult;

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
        ps1: 0, ps2: 0, ps3: 0, ps4: 0, ps5: 0,
        ps6: 0, ps7: 0, prs: 0, pps: 0
    });

    const makeEmptyLocalPoints = () => ({
        localPlusU19: 0, localMinusU19: 0, localBalanceU19: 0,
        localPlusU23: 0, localMinusU23: 0, localBalanceU23: 0,
        localPlusOthers: 0, localMinusOthers: 0, localBalanceOthers: 0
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


    // ===== Национальность игроков и конкурсные плюсы =====
    const archiveCache = new Map();
    const nationalityCache = new Map();

    const readBalancedArray = (src, start) => {
        let depth=0, quote=null, escaped=false;
        for(let i=start;i<src.length;i++){
            const ch=src[i];
            if(quote){if(escaped)escaped=false;else if(ch==="\\")escaped=true;else if(ch===quote)quote=null;continue;}
            if(ch==='"'||ch==="'")quote=ch;
            else if(ch==="[")depth++;
            else if(ch==="]" && --depth===0)return src.slice(start,i+1);
        }
        return null;
    };

    const splitCallArguments = src => {
        const out=[];let start=0,quote=null,escaped=false,round=0,square=0,curly=0;
        for(let i=0;i<src.length;i++){
            const ch=src[i];
            if(quote){if(escaped)escaped=false;else if(ch==="\\")escaped=true;else if(ch===quote)quote=null;continue;}
            if(ch==='"'||ch==="'"||ch==="`"){quote=ch;continue;}
            if(ch==="(")round++;else if(ch===")")round--;
            else if(ch==="[")square++;else if(ch==="]")square--;
            else if(ch==="{")curly++;else if(ch==="}")curly--;
            else if(ch===","&&round===0&&square===0&&curly===0){out.push(src.slice(start,i).trim());start=i+1;}
        }
        if(src.slice(start).trim())out.push(src.slice(start).trim());
        return out;
    };

    const literalArg = raw => {
        const v=String(raw??"").trim();
        if(!v||v==="undefined")return null;
        if(v==="null")return null;
        if(/^-?\d+(?:\.\d+)?$/.test(v))return Number(v);
        if(v.startsWith('"')){try{return JSON.parse(v)}catch(e){}}
        if(v.startsWith("'"))return v.slice(1,-1).replace(/\\'/g,"'").replace(/\\\\/g,"\\");
        return v;
    };

    const parseArchivePlayers = html => {
        const marker=html.indexOf("var plrdat");
        if(marker<0)return new Map();
        const eq=html.indexOf("=",marker);if(eq<0)return new Map();
        let p=eq+1;while(/\s/.test(html[p]||""))p++;
        const map=new Map();
        if(html[p]==="["){
            const block=readBalancedArray(html,p);
            if(block){try{
                const arr=JSON.parse(block);
                for(const x of arr)if(x?.plr_id!=null)map.set(String(x.plr_id),{
                    playerId:String(x.plr_id),ownerTeam:String(x.owner_team??""),
                    natId:Number(x.nat_id)||null,nationality:x.nat??null
                });
                return map;
            }catch(e){}}
        }
        const tail=html.slice(eq+1), re=/new\s+jPlayer\s*\(/g;let m;
        while((m=re.exec(tail))){
            const open=tail.indexOf("(",m.index);let d=0,q=null,esc=false,close=-1;
            for(let i=open;i<tail.length;i++){
                const ch=tail[i];
                if(q){if(esc)esc=false;else if(ch==="\\")esc=true;else if(ch===q)q=null;continue;}
                if(ch==='"'||ch==="'"||ch==="`")q=ch;
                else if(ch==="(")d++;else if(ch===")"&&--d===0){close=i;break;}
            }
            if(close<0)continue;
            const a=splitCallArguments(tail.slice(open+1,close));
            if(a.length>=6){
                const id=String(literalArg(a[0])??""), owner=String(literalArg(a[1])??"");
                const nat=Number(literalArg(a[4]))||null, name=literalArg(a[5]);
                if(id&&id!=="null")map.set(id,{playerId:id,ownerTeam:owner,natId:nat,nationality:typeof name==="string"?name:null});
            }
            re.lastIndex=close+1;
        }
        return map;
    };

    const fetchArchiveIndex = async (teamId,season) => {
        const key=season+":"+teamId;
        if(archiveCache.has(key))return archiveCache.get(key);
        const promise=(async()=>{
            const r=await fetch(`${BASE_URL}roster.php?num=${teamId}&sort=2&archive=${season}`);
            if(!r.ok)throw Error(`Архив ${teamId}, сезон ${season}: HTTP ${r.status}`);
            return parseArchivePlayers(await r.text());
        })();
        archiveCache.set(key,promise);
        try{return await promise}catch(e){archiveCache.delete(key);throw e}
    };

    const fetchProfileNationality = async playerId => {
        const key=String(playerId);
        if(nationalityCache.has(key))return nationalityCache.get(key);
        const promise=(async()=>{
            const r=await fetch(`${BASE_URL}player.php?num=${key}`);
            if(!r.ok)throw Error(`Профиль игрока ${key}: HTTP ${r.status}`);
            const doc=new DOMParser().parseFromString(await r.text(),"text/html");
            const tr=[...doc.querySelectorAll("tr")].find(row=>
                [...row.querySelectorAll('a[href*="player.php?num="]')]
                    .some(a=>getIdFromUrl(a.href,["num"])===key));
            const img=tr?.querySelector('img[src*="cntr/"]');
            const id=img?.getAttribute("src")?.match(/cntr\/(\d+)\.gif/i)?.[1];
            if(!id)throw Error(`Национальность игрока ${key} не найдена в его строке профиля`);
            return {playerId:key,natId:Number(id),nationality:img.title||null,source:"profile"};
        })();
        nationalityCache.set(key,promise);
        try{return await promise}catch(e){nationalityCache.delete(key);throw e}
    };

    const resolvePlayerNationality = async (playerId,teamId,season) => {
        try{
            let record=(await fetchArchiveIndex(teamId,season)).get(String(playerId))||null;
            let source="team_archive";
            if(record?.ownerTeam&&record.ownerTeam!==String(teamId)){
                source="owner_archive";
                try{
                    const ownerRecord=(await fetchArchiveIndex(record.ownerTeam,season)).get(String(playerId));
                    if(ownerRecord)record=ownerRecord;
                }catch(e){}
            }
            if(record?.natId)return {playerId:String(playerId),natId:record.natId,nationality:record.nationality,source};
        }catch(e){}
        return fetchProfileNationality(playerId);
    };

    const parseMatchLocalPointPlayers = (doc,teamByName) => {
        const map=new Map();
        for(const table of doc.querySelectorAll("table")){
            const rows=[...table.rows];
            if(rows.length<2)continue;
            const h=[...rows[0].cells];
            if(h.length!==12||normalizeText(h[0]?.innerText)!=="Поз")continue;
            const teamName=normalizeText(h[1]?.innerText);
            const teamId=teamByName.get(teamName);
            if(!teamId)continue;
            if(!map.has(String(teamId)))map.set(String(teamId),[]);
            for(const row of rows.slice(1)){
                const c=[...row.cells];
                if(c.length<12)continue;
                const pointCell=c[1];
                const hasPlus=Boolean(pointCell?.querySelector('img[src*="svg/up.svg"],img[title="Плюс балл силы"]'));
                const hasMinus=Boolean(pointCell?.querySelector('img[src*="svg/dn.svg"],img[title="Минус балл силы"]'));
                if(!hasPlus&&!hasMinus)continue;
                const a=pointCell?.querySelector('a[href*="player.php?num="]');
                const id=a?getIdFromUrl(a.href,["num"]):null;
                const age=toNumber(c[2]?.innerText);
                if(id&&age!==null)map.get(String(teamId)).push({
                    playerId:String(id),name:normalizeText(a.textContent),age,
                    change:hasPlus?1:-1
                });
            }
        }
        return map;
    };

    const enrichMatchLocalPoints = async (result,teamNatIdMap,season) => {
        const unique=new Map();
        for(const match of result.matches)for(const team of match.teams){
            if(!result.targetTeamIds.has(String(team.id)))continue;
            for(const player of team.playerChanges||[]){
                const k=team.id+":"+player.playerId;
                if(!unique.has(k))unique.set(k,{teamId:String(team.id),player});
            }
        }
        console.log(`Сезон ${season}: национальность игроков с изменением баллов — ${unique.size}`);
        let i=0;
        for(const item of unique.values()){
            try{
                const n=await resolvePlayerNationality(item.player.playerId,item.teamId,season);
                const expectedNatId=teamNatIdMap.get(String(item.teamId));
                Object.assign(item.player,n,{
                    expectedNatId,
                    isLocal:Number(n.natId)===Number(expectedNatId)
                });
            }catch(e){
                item.player.nationalityError=String(e);
                result.warnings.push({stage:"local_player_nationality",playerId:item.player.playerId,playerName:item.player.name,teamId:item.teamId,error:String(e)});
            }
            i++;
            if(i%20===0||i===unique.size)console.log(`Национальности: ${i}/${unique.size}`);
            if(i<unique.size)await sleep(REQUEST_DELAY);
        }
        for(const match of result.matches)for(const team of match.teams){
            if(!result.targetTeamIds.has(String(team.id)))continue;
            team.localPoints=makeEmptyLocalPoints();
            const expectedNatId=teamNatIdMap.get(String(team.id));
            for(const p of team.playerChanges||[]){
                const data=unique.get(String(team.id)+":"+p.playerId)?.player||p;
                if(Number(data.natId)!==Number(expectedNatId))continue;
                const suffix=p.age<=19?"U19":p.age<=23?"U23":"Others";
                if(p.change>0)team.localPoints[`localPlus${suffix}`]++;
                else team.localPoints[`localMinus${suffix}`]++;
            }
            for(const suffix of ["U19","U23","Others"]){
                team.localPoints[`localBalance${suffix}`]=team.localPoints[`localPlus${suffix}`]-team.localPoints[`localMinus${suffix}`];
            }
        }
        result.diagnostics.localChangePlayers=unique.size;
        result.diagnostics.localNationalityErrors=[...unique.values()].filter(x=>x.player.nationalityError).length;
    };

    // =========================================================
    // ЭТАП 1. ЗАГРУЗКА ВЫБРАННЫХ КОМАНД И ОПРЕДЕЛЕНИЕ СТРАН
    // =========================================================

    const collectTargetTeams = async () => {
        console.log("ЭТАП 1. Загружаем выбранные команды и определяем их страны...");

        const teams = [];

        for (let index = 0; index < TEAM_IDS.length; index++) {
            const id = String(TEAM_IDS[index]);

            try {
                const response = await fetch(`${BASE_URL}roster.php?num=${id}`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);

                const html = await response.text();
                const doc = new DOMParser().parseFromString(html, "text/html");

                const bodyText = normalizeText(doc.body?.innerText || "");
                const titleText = normalizeText(doc.title || "");

                // Основной источник ID страны — параметр country в ссылках
                // статистики именно выбранной команды.
                const statisticsLinks = [...doc.querySelectorAll('a[href*="statistics.php"]')];
                const linkedIds = unique(statisticsLinks.map(a => {
                    const href = a.getAttribute("href") || "";
                    const teamId = getIdFromUrl(href, ["find_team"]);
                    if (teamId !== id) return null;

                    try {
                        const parsed = new URL(href, BASE_URL);
                        const countryId = parsed.searchParams.get("country");
                        const continentId = parsed.searchParams.get("continent");

                        if (!countryId || countryId === "0") return null;
                        if (!continentId || continentId === "0") return null;

                        return String(countryId);
                    } catch (error) {
                        return null;
                    }
                }).filter(Boolean));

                // Резервный источник — ID в имени файла флага страны.
                // Ищем флаг по всей странице: национальности игроков
                // могут находиться ниже, но ID страны сверяется с ссылками клуба.
                const flagIds = unique(
                    [...doc.querySelectorAll('img[src*="cntr/"]')]
                        .map(img => {
                            const match = (img.getAttribute("src") || "")
                                .match(/cntr\/(\d+)\.(?:gif|png|jpg|webp)/i);
                            return match ? match[1] : null;
                        })
                        .filter(Boolean)
                );

                if (
                    linkedIds.length === 1 &&
                    flagIds.length === 1 &&
                    Number(linkedIds[0]) !== Number(flagIds[0])
                ) {
                    throw new Error(
                        `ID страны в ссылках статистики и флаге не совпадают: ${linkedIds[0]} / ${flagIds[0]}`
                    );
                }

                let natId = linkedIds.length === 1 ? Number(linkedIds[0]) : null;
                if (!natId && flagIds.length === 1) natId = Number(flagIds[0]);

                if (!natId || !Number.isFinite(natId)) {
                    throw new Error(
                        `Не удалось однозначно определить ID страны клуба. statistics.country=${linkedIds.join(",") || "нет"}, flags=${flagIds.join(",") || "нет"}`
                    );
                }

                const countryFlag = [...doc.querySelectorAll('img[src*="cntr/"]')]
                    .find(img => {
                        const match = img.getAttribute("src")?.match(/cntr\/(\d+)\./i);
                        return match && Number(match[1]) === natId;
                    });

                const countryName = countryFlag?.getAttribute("title") || null;

                // Основной источник — DIV с подписью «Название (Город, Страна)».
                // Важно: в RegExp используются обычные \\s, а не экранированные \\\\s.
                const teamNameCandidates = [...doc.querySelectorAll("div")]
                    .filter(el => el.children.length === 0)
                    .map(el => normalizeText(el.textContent))
                    .map(text => {
                        const match = text.match(/^(.{2,70}?)\s*\(([^(),]+),\s*([^()]+)\)$/);
                        if (!match) return null;

                        const name = normalizeText(match[1]);
                        const city = normalizeText(match[2]);
                        const country = normalizeText(match[3]);

                        // Отсекаем служебные фрагменты и мусор из скриптов/заметок.
                        if (
                            !/^[\\p{L}\\p{N}][\\p{L}\\p{N} .’'\\-]{1,69}$/u.test(name) ||
                            /\\b(?:var|function|my_notes|javascript)\\b/i.test(name) ||
                            name.includes("??")
                        ) return null;

                        return { name, city, country };
                    })
                    .filter(Boolean);

                const matchingNameCandidates = countryName
                    ? teamNameCandidates.filter(candidate =>
                        candidate.country.toLowerCase() === countryName.toLowerCase()
                    )
                    : teamNameCandidates;

                let uniqueTeamNames = unique(
                    matchingNameCandidates.map(candidate => candidate.name)
                );

                // Резервный источник — короткий текст в жирном теге <b>.
                // На диагностике страницы клуба именно там было чистое название.
                if (uniqueTeamNames.length === 0) {
                    const boldNames = unique(
                        [...doc.querySelectorAll("b")]
                            .filter(el => el.children.length === 0)
                            .map(el => normalizeText(el.textContent))
                            .filter(name =>
                                /^[\\p{L}\\p{N}][\\p{L}\\p{N} .’'\\-]{1,69}$/u.test(name) &&
                                !/\\b(?:var|function|my_notes|javascript)\\b/i.test(name) &&
                                !name.includes("??")
                            )
                    );

                    if (boldNames.length === 1) uniqueTeamNames = boldNames;
                }

                if (uniqueTeamNames.length !== 1) {
                    throw new Error(
                        `Не удалось однозначно определить название клуба. Кандидаты DIV: ${uniqueTeamNames.join(" / ") || "нет"}`
                    );
                }

                const teamName = uniqueTeamNames[0];

                teams.push({
                    id,
                    name: teamName,
                    url: `${BASE_URL}roster.php?num=${id}`,
                    natId,
                    country: countryName
                });

                console.log(
                    `Команда ${id}: ${teamName}; страна nat_id=${natId}` +
                    (countryName ? ` (${countryName})` : "")
                );
            } catch (error) {
                throw new Error(`Команда ${id}: ${String(error)}`);
            }

            if (index + 1 < TEAM_IDS.length) await sleep(REQUEST_DELAY);
        }

        if (teams.length !== TEAM_IDS.length) {
            throw new Error("Не все выбранные команды удалось загрузить.");
        }

        console.log(`Успешно определены страны для ${teams.length} команд:`);
        console.table(teams);
        return teams;
    };

    // =========================================================
    // ЭТАП 2. СБОР МАТЧЕЙ ОДНОГО СЕЗОНА
    // =========================================================

    const collectSeasonMatches = async (
        season,
        targetTeams
    ) => {
        console.log("");
        console.log(
            `СЕЗОН ${season}. ЭТАП 1. Собираем матчи команд...`
        );

        const seasonResult = {
            season,

            startedAt: new Date().toISOString(),

            targetTeams: targetTeams.map(team => ({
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
                sourceTeamPages: targetTeams.length,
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

        const matchMap = new Map();

        for (
            let teamIndex = 0;
            teamIndex < targetTeams.length;
            teamIndex++
        ) {
            const team = targetTeams[teamIndex];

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
                teamIndex + 1 === targetTeams.length
            ) {
                console.log(
                    `Сезон ${season}: страницы команд ` +
                    `${teamIndex + 1}/${targetTeams.length}; ` +
                    `уникальных матчей: ${matchMap.size}`
                );
            }

            if (teamIndex + 1 < targetTeams.length) {
                await sleep(REQUEST_DELAY);
            }
        }

        seasonResult.diagnostics.uniqueMatches = matchMap.size;

        const allSourceMatches = [...matchMap.values()];
        const sourceMatches = allSourceMatches.filter(match =>
            CATEGORY_FILTER[match.categories[0] ?? "Прочее"] !== false
        );
        seasonResult.diagnostics.collectedUniqueMatches = allSourceMatches.length;
        seasonResult.diagnostics.uniqueMatches = sourceMatches.length;
        console.log(`Сезон ${season}: фильтр оставил ${sourceMatches.length} из ${allSourceMatches.length} матчей.`);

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

        console.log(
            `Сезон ${season}: сбор матчей завершён.`
        );

        console.table({
            season,
            targetTeams: targetTeams.length,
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
                const teamByName = new Map(links.map(link => [
                    normalizeText(link.querySelector("b")?.textContent || link.textContent),
                    String(getIdFromUrl(link.href, ["num"]) || "")
                ]).filter(([name,id]) => name && id));
                const playerChangesByTeam = parseMatchLocalPointPlayers(doc, teamByName);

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

                        ...parseHandler(html, side),
                        playerChanges: playerChangesByTeam.get(String(teamId)) || [],
                        localPoints: makeEmptyLocalPoints()
                    };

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

        seasonResult.targetTeamIds = new Set(targetTeams.map(t => String(t.id)));
        const teamNatIdMap = new Map(targetTeams.map(team => [String(team.id), Number(team.natId)]));
        await enrichMatchLocalPoints(seasonResult, teamNatIdMap, season);

        // =====================================================
        // ЭТАП 4. ПРОФИЛИ КОМАНД
        // =====================================================

        console.log(
            `СЕЗОН ${season}. ЭТАП 3. Формируем профили команд...`
        );

        const targetIds = new Set(
            targetTeams.map(team => String(team.id))
        );

        const profiles = new Map();

        for (const team of targetTeams) {
            const categories = {};

            for (const category of CATEGORIES) {
                categories[category] = makeEmptyCategory();
            }

            profiles.set(String(team.id), {
                id: String(team.id),
                name: team.name,
                natId: team.natId,
                country: team.country,

                matches: 0,
                plus: 0,
                minus: 0,
                balance: 0,

                categories,

                factors: makeEmptyFactors(),

                ...makeEmptyLocalPoints(),

                mvp: 0,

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

                if (!targetIds.has(id)) continue;

                const profile = profiles.get(id);

                if (!profile) continue;

                const plus = team.plus ?? 0;
                const minus = team.minus ?? 0;

                // Общие фактические показатели.
                profile.matches++;
                profile.plus += plus;
                profile.minus += minus;

                for (const key of Object.keys(LOCAL_POINT_HEADERS)) {
                    profile[key] += team.localPoints?.[key] || 0;
                }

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
            for (const category of CATEGORIES) {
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
            pps: 0,
            ...Object.fromEntries(
                Object.keys(LOCAL_POINT_HEADERS).map(key => [
                    key,
                    seasonResult.teamProfiles.reduce((sum, team) => sum + (team[key] || 0), 0)
                ])
            )
        };

        const categorySummary = {};

        for (const category of CATEGORIES) {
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

            for (const category of CATEGORIES) {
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

        for (const category of CATEGORIES) {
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
            targetTeams: targetTeams.length,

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

                ...Object.fromEntries(
                    Object.keys(LOCAL_POINT_HEADERS).map(key => [key, team[key] || 0])
                ),

                mvp: team.mvp,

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

                for (const category of CATEGORIES) {
                    categories[category] =
                        makeEmptyCategory();
                }

                profiles.set(id, {
                    id,
                    name: team.name,
                    natId: team.natId,
                    country: team.country,

                    seasons: {},

                    matches: 0,
                    plus: 0,
                    minus: 0,
                    balance: 0,

                    categories,

                    factors: makeEmptyFactors(),

                    ...makeEmptyLocalPoints(),

                    mvp: 0
                });
            }

            const profile = profiles.get(id);

            if (!profile.name && team.name) profile.name = team.name;
            if (!profile.natId && team.natId) profile.natId = team.natId;
            if (!profile.country && team.country) profile.country = team.country;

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

                    ...makeEmptyLocalPoints(),

                    categories: Object.fromEntries(
                        CATEGORIES.map(category => [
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

                for (const key of Object.keys(LOCAL_POINT_HEADERS)) {
                    seasonProfile[key] = team[key] || 0;
                    profile[key] += team[key] || 0;
                }

                for (const category of CATEGORIES) {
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

                for (const category of CATEGORIES) {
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

            for (const category of CATEGORIES) {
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
            "Страна",
            "ID страны",
            "Всего матчей"
        ];

        // Число матчей по категориям.
        for (const category of CATEGORIES) {
            headers.push(`Матчи — ${category}`);
        }

        // Фактические результаты.
        headers.push(
            "Плюсовые баллы",
            "Минусовые баллы",
            "Баланс"
        );

        for (const key of Object.keys(LOCAL_POINT_HEADERS)) headers.push(LOCAL_POINT_HEADERS[key]);

        // Результаты по турнирам.
        for (const category of CATEGORIES) {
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
            profile.country || "",
            profile.natId || "",
            profile.matches
        ];

        for (const category of CATEGORIES) {
            row.push(
                profile.categories[category].matches
            );
        }

        row.push(
            profile.plus,
            profile.minus,
            profile.balance
        );

        for (const key of Object.keys(LOCAL_POINT_HEADERS)) row.push(profile[key] || 0);

        for (const category of CATEGORIES) {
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
            `ВСОЛ_Аналитика_выбранные_команды_` +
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
        console.log("АНАЛИЗ ВЫБРАННЫХ КОМАНД ВСОЛ + МЕСТНЫЕ ИГРОКИ");
        console.log("==================================================");

        console.log("ID команд:", TEAM_IDS.join(", "));
        console.log("Сезоны:", SEASONS.join(", "));
        console.log("Фильтр категорий:", CATEGORY_FILTER);
        console.log("Местные игроки определяются отдельно для каждой команды по nat_id её страны.");
        console.log("Задержка между запросами:", REQUEST_DELAY, "мс");

        // Загружаем выбранные команды и определяем nat_id страны каждой из них.
        const targetTeams = await collectTargetTeams();

        multiResult.targetTeams = targetTeams;

        if (COUNTRY_CHECK_ONLY) {
            multiResult.completed = true;
            multiResult.countryCheckOnly = true;
            multiResult.finishedAt = new Date().toISOString();

            console.log("Проверка команд и национальностей завершена. Сбор матчей отключён.");
            console.table(targetTeams.map(team => ({
                id: team.id,
                name: team.name,
                country: team.country,
                natId: team.natId
            })));

            return;
        }

        // Обрабатываем сезоны строго последовательно.
        for (let i = 0; i < SEASONS.length; i++) {
            const season = SEASONS[i];

            console.log("");
            console.log("##################################################");
            console.log(`НАЧИНАЕМ СЕЗОН ${season}`);
            console.log("##################################################");

            const seasonResult = await collectSeasonMatches(
                season,
                targetTeams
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

            uniqueMatches: 0,
            parsedMatches: 0,
            teamMatchEntries: 0,

            plus: 0,
            minus: 0,
            balance: 0,

            mvp: 0,

            prs: 0,
            pps: 0,

            ...makeEmptyLocalPoints(),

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

            generalTotals.prs += team.factors.prs;
            generalTotals.pps += team.factors.pps;
            for (const key of Object.keys(LOCAL_POINT_HEADERS)) {
                generalTotals[key] += team[key] || 0;
            }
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
        console.log("НОВАЯ ВЕРСИЯ ПАРСЕРА. ЗАГРУЗКА ЗАВЕРШЕНА");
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
                ...Object.fromEntries(
                    Object.keys(LOCAL_POINT_HEADERS).map(key => [key, team[key] || 0])
                ),
                mvp: team.mvp,
                prs: team.factors.prs,
                pps: team.factors.pps
            }))
        );

        console.log("");
        console.log("Файл Excel:", filename);

        console.log(
            "Полный результат: window.VSOL_LOCAL_PLUS_TARGET_SEASON_DATA"
        );

        console.log(
            "Результаты сезонов: " +
            "window.VSOL_LOCAL_PLUS_TARGET_SEASON_DATA.seasonResults"
        );

        console.log(
            "Общие профили: " +
            "window.VSOL_LOCAL_PLUS_TARGET_SEASON_DATA.teamProfiles"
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
            "window.VSOL_LOCAL_PLUS_TARGET_SEASON_DATA"
        );

    } finally {
        window.VSOL_LOCAL_PLUS_TARGET_RUNNING = false;
    }

})();
