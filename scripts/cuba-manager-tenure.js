/**
 * VSOL — стаж менеджеров кубинских клубов
 * Запуск: teams_cntr.php?num=80, авторизованная вкладка VirtualSoccer.
 * Результат: window.VSOL_CUBA_MANAGER_TENURE и window.VSOL_CUBA_MANAGER_TENURE_CSV
 */
(async () => {
  "use strict";
  const CFG = { federationId: 80, delay: 300, retries: 2, daysPerYear: 365, daysPerMonth: 30, historyColumns: 13 };
  const MONTHS = {
    "янв":0,"января":0,"фев":1,"февраля":1,"мар":2,"марта":2,
    "апр":3,"апреля":3,"май":4,"мая":4,"июн":5,"июня":5,
    "июл":6,"июля":6,"авг":7,"августа":7,"сен":8,"сентября":8,
    "окт":9,"октября":9,"ноя":10,"ноября":10,"дек":11,"декабря":11
  };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clean = value => (value ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  const getId = (href, file) => {
    const match = String(href || "").match(new RegExp(file + "(?:\\?|&)num=(\\d+)"));
    return match ? match[1] : null;
  };
  function parseDate(value) {
    const text = clean(value).toLowerCase().replace(/ё/g, "е");
    const m = text.match(/(\d{1,2})\s+([а-я]+)\s+(\d{4})/i);
    if (!m) throw new Error("Не удалось разобрать дату: " + JSON.stringify(value));
    const day = Number(m[1]), month = MONTHS[m[2]], year = Number(m[3]);
    if (month === undefined) throw new Error("Неизвестный месяц: " + value);
    const date = new Date(Date.UTC(year, month, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day)
      throw new Error("Некорректная дата: " + value);
    return date;
  }
  function today() {
    const d = new Date();
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  }
  const daysBetween = (a, b) => Math.round((b - a) / 86400000);
  function splitDays(days) {
    const years = Math.floor(days / CFG.daysPerYear);
    const rem = days - years * CFG.daysPerYear;
    const months = Math.floor(rem / CFG.daysPerMonth);
    const rest = rem - months * CFG.daysPerMonth;
    return { years, months, days: rest, text: years + " лет " + months + " мес. " + rest + " дн." };
  }
  function findFederationTable(doc) {
    return [...doc.querySelectorAll("table.tbl")].find(t => {
      const s = clean(t.innerText).toLowerCase();
      return s.includes("название команды") && s.includes("менеджер") && s.includes("последний визит");
    });
  }
  function collectManagers(doc) {
    const table = findFederationTable(doc);
    if (!table) throw new Error("Не найдена таблица команд Кубы.");
    const rows = [...table.querySelectorAll("tr")].filter(r => r.closest("table") === table);
    const clubs = [], map = new Map();
    for (const row of rows) {
      const clubLink = row.querySelector('a[href^="roster.php?num="]');
      if (!clubLink) continue;
      const clubId = getId(clubLink.getAttribute("href"), "roster\\.php");
      if (!clubId) continue;
      // Ссылки могут быть относительными или абсолютными; ищем по имени страницы, а ID проверяем отдельно.
      const managerLinks = [...row.querySelectorAll('a[href*="v3_profile.php"]')];
      const managerIds = [...new Set(managerLinks.map(a => getId(a.getAttribute("href"), "v3_profile\\.php")).filter(Boolean))];
      const clubName = clean(clubLink.textContent);
      clubs.push({ clubId, clubName, managerIds });
      for (const managerId of managerIds) {
        const linksForManager = managerLinks.filter(a => getId(a.getAttribute("href"), "v3_profile\\.php") === managerId && clean(a.textContent));
        const nameLink = linksForManager[0];
        const nicknameLink = linksForManager[1];
        if (!map.has(managerId)) map.set(managerId, {
          managerId,
          managerName: clean(nameLink?.textContent) || ("Менеджер #" + managerId),
          managerNickname: clean(nicknameLink?.textContent),
          federationClubs: []
        });
        const item = map.get(managerId);
        if (!item.managerNickname && nicknameLink) item.managerNickname = clean(nicknameLink.textContent);
        if (!item.federationClubs.some(c => c.clubId === clubId)) item.federationClubs.push({ clubId, clubName });
      }
    }
    return { clubs, managers: [...map.values()] };
  }
  function extractStints(doc) {
    const tables = [...doc.querySelectorAll("table.tbl")];
    const table = tables.find(t => {
      const ownRows = [...t.querySelectorAll("tr")].filter(r => r.closest("table") === t);
      return ownRows.some(row =>
        [...row.cells].some(cell => clean(cell.textContent) === "История управления командами")
      );
    });
    if (!table) throw new Error("Не найдена таблица истории управления командами.");

    // Заголовок и записи проверяются только среди собственных строк найденной таблицы.
    const rows = [...table.querySelectorAll("tr")].filter(r => r.closest("table") === table);
    const header = rows.find(row =>
      [...row.cells].some(cell => clean(cell.textContent) === "История управления командами")
    );
    if (!header || header.cells.length !== CFG.historyColumns)
      throw new Error("Неожиданная структура заголовка истории управления командами.");

    const stints = [];
    for (const row of rows) {
      const link = row.querySelector('a[href^="roster.php?num="]');
      if (!link) continue;
      const clubName = clean(link.textContent);

      // Сначала отбираем только клубы Кубы: открытые назначения в других федерациях не учитываются.
      if (!clubName.includes("(Куба)")) continue;

      if (row.cells.length !== CFG.historyColumns)
        throw new Error("Неверное число ячеек у записи " + clubName + ": " + row.cells.length);

      // Даты назначения и увольнения находятся в той же строке, что и ссылка на клуб.
      const appointmentText = clean(row.cells[9]?.textContent);
      const dismissalText = clean(row.cells[12]?.textContent);
      if (!appointmentText) throw new Error("Пустая дата принятия: " + clubName);

      const appointmentDate = parseDate(appointmentText);
      const current = !dismissalText || dismissalText === "—" || dismissalText === "-";
      const dismissalDate = current ? null : parseDate(dismissalText);
      if (dismissalDate && dismissalDate < appointmentDate)
        throw new Error("Увольнение раньше принятия: " + clubName);

      stints.push({
        clubName, clubId: getId(link.getAttribute("href"), "roster\\.php"),
        appointmentText, dismissalText: current ? "" : dismissalText,
        appointmentDate, dismissalDate, current
      });
    }

    if (!stints.length)
      throw new Error("В истории не найдено ни одного назначения в клубе Кубы.");
    return stints;
  }
  async function fetchDoc(url) {
    let lastError;
    for (let n = 0; n <= CFG.retries; n++) {
      try {
        const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
        if (!response.ok) throw new Error("HTTP " + response.status + ": " + url);
        const doc = new DOMParser().parseFromString(await response.text(), "text/html");
        if (!doc.querySelector("table.tbl")) throw new Error("Нет ожидаемых таблиц: " + url);
        return doc;
      } catch (e) {
        lastError = e;
        if (n < CFG.retries) await sleep(700 * (n + 1));
      }
    }
    throw lastError;
  }
  const csvCell = v => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  try {
    if (location.pathname !== "/teams_cntr.php" || new URL(location.href).searchParams.get("num") !== String(CFG.federationId))
      throw new Error("Запусти скрипт на https://www.virtualsoccer.ru/teams_cntr.php?num=80");
    console.log("[VSOL] Собираю список клубов и менеджеров Кубы...");
    const federation = collectManagers(document);
    const asOf = today();
    const asOfLabel = [asOf.getUTCDate(), String(asOf.getUTCMonth()+1).padStart(2,"0"), asOf.getUTCFullYear()].join(".");
    console.log("[VSOL] Клубов:", federation.clubs.length, "| уникальных менеджеров:", federation.managers.length, "| дата:", asOfLabel);
    const results = [], errors = [];
    for (let i = 0; i < federation.managers.length; i++) {
      const manager = federation.managers[i];
      const url = new URL("/v3_teamshistory.php?num=" + encodeURIComponent(manager.managerId), location.origin);
      try {
        const doc = await fetchDoc(url.href);
        const stints = extractStints(doc);
        const currentStints = stints.filter(s => s.current);
        if (currentStints.length > 1)
          throw new Error("Несколько действующих кубинских назначений: " + currentStints.map(s => s.clubName).join("; "));
        const details = stints.map(s => {
          const end = s.current ? asOf : s.dismissalDate;
          const days = daysBetween(s.appointmentDate, end);
          if (days < 0) throw new Error("Отрицательная длительность: " + s.clubName);
          return { clubName:s.clubName, clubId:s.clubId, appointment:s.appointmentText, dismissal:s.dismissalText || "Действует", current:s.current, days };
        });
        const totalDays = details.reduce((sum, s) => sum + s.days, 0);
        const currentDays = details.find(s => s.current)?.days ?? 0;
        const totalParts = splitDays(totalDays), currentParts = splitDays(currentDays);
        const federationClub = manager.federationClubs.map(c => c.clubName).join("; ");
        const activeClub = currentStints[0]?.clubName || "";
        const normalizeClub = s => s.replace(/\s*\(Куба\)\s*/g, "").trim();
        const warning = manager.federationClubs.length > 1
          ? "Менеджер указан в нескольких строках федерации"
          : (activeClub && manager.federationClubs.length &&
             !manager.federationClubs.some(c => normalizeClub(c.clubName) === normalizeClub(activeClub))
             ? "Клуб федерации не совпадает с действующей записью истории" : "");
        results.push({
          managerId:manager.managerId, managerName:manager.managerName, managerNickname:manager.managerNickname, federationClub,
          currentCubaClub:activeClub, currentDays, currentDuration:currentParts.text,
          totalDays, totalDuration:totalParts.text, stintsCount:details.length,
          stints:details, warning, status:"ok"
        });
      } catch (e) {
        errors.push({ managerId:manager.managerId, managerName:manager.managerName,
          federationClub:manager.federationClubs.map(c => c.clubName).join("; "),
          error:String(e?.message || e) });
      }
      if ((i + 1) % 10 === 0 || i + 1 === federation.managers.length)
        console.log("[VSOL] Обработано " + (i + 1) + "/" + federation.managers.length);
      if (i + 1 < federation.managers.length) await sleep(CFG.delay);
    }
    results.sort((a,b) => b.totalDays-a.totalDays || a.managerName.localeCompare(b.managerName,"ru"));
    const totalDaysAll = results.reduce((sum,r) => sum + r.totalDays, 0);
    const totalPartsAll = splitDays(totalDaysAll);
    const view = results.map(r => ({
      Менеджер:r.managerName, Никнейм:r.managerNickname || "—", ID:r.managerId, "Клуб федерации":r.federationClub,
      "Текущий клуб Кубы":r.currentCubaClub || "—",
      "Текущий стаж, дни":r.currentDays, "Текущий стаж":r.currentDuration,
      "Общий стаж, дни":r.totalDays, "Общий стаж":r.totalDuration,
      Назначений:r.stintsCount, Предупреждение:r.warning
    }));
    const headers = ["managerId","managerName","managerNickname","federationClub","currentCubaClub","currentDays","currentDuration","totalDays","totalDuration","stintsCount","warning"];
    const csv = [headers.join(";"), ...results.map(r => [
      r.managerId,r.managerName,r.managerNickname,r.federationClub,r.currentCubaClub,r.currentDays,r.currentDuration,
      r.totalDays,r.totalDuration,r.stintsCount,r.warning
    ].map(csvCell).join(";"))].join("\n");
    window.VSOL_CUBA_MANAGER_TENURE = {
      generatedAt:new Date().toISOString(), asOfDate:asOfLabel, federationId:CFG.federationId,
      clubsFound:federation.clubs.length, managersFound:federation.managers.length,
      managersProcessed:results.length, errors, totalDaysAllManagers:totalDaysAll,
      totalDurationAllManagers:totalPartsAll.text, results
    };
    window.VSOL_CUBA_MANAGER_TENURE_CSV = csv;
    console.log("[VSOL] ГОТОВО. Успешно:",results.length,"Ошибок:",errors.length);
    console.log("[VSOL] Сумма стажа:",totalDaysAll,"дней =",totalPartsAll.text);
    console.table(view);
    if (errors.length) { console.warn("[VSOL] Ошибки (не включены в сумму):"); console.table(errors); }
    console.log("[VSOL] Полный результат: window.VSOL_CUBA_MANAGER_TENURE");
    console.log("[VSOL] CSV: window.VSOL_CUBA_MANAGER_TENURE_CSV");
    console.log("[VSOL] Копирование CSV: copy(window.VSOL_CUBA_MANAGER_TENURE_CSV)");
  } catch (e) {
    console.error("[VSOL] Сбор остановлен:", e);
  }
})();