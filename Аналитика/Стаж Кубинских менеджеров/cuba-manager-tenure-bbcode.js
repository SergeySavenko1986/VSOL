/**
 * VSOL — BBCode-таблица стажа менеджеров Кубы
 * Требует предварительного запуска ../../scripts/cuba-manager-tenure.js.
 * Результат: window.VSOL_CUBA_MANAGER_TENURE_BBCODE
 */
(() => {
  "use strict";

  const data = window.VSOL_CUBA_MANAGER_TENURE;
  if (!data || !Array.isArray(data.results) || !data.results.length) {
    console.error("[VSOL] Сначала запусти сборщик стажа: ../../scripts/cuba-manager-tenure.js");
    return;
  }
  if (data.errors?.length) {
    console.warn("[VSOL] Внимание: в исходном сборе есть ошибки:", data.errors.length);
  }

  const yearWord = n => {
    const lastTwo = n % 100;
    const last = n % 10;
    if (lastTwo >= 11 && lastTwo <= 14) return "лет";
    if (last === 1) return "год";
    if (last >= 2 && last <= 4) return "года";
    return "лет";
  };

  // Конвенция исходного сборщика: 365 дней в году, 30 дней в месяце.
  const duration = totalDays => {
    const days = Math.max(0, Number(totalDays) || 0);
    const years = Math.floor(days / 365);
    const remainder = days - years * 365;
    const months = Math.floor(remainder / 30);
    const rest = remainder - months * 30;
    return `${years} ${yearWord(years)}, ${months} мес., ${rest} дн.`;
  };

  const escapeCell = value => String(value ?? "")
    .replace(/\[/g, "&#91;")
    .replace(/\]/g, "&#93;")
    .replace(/\|/g, "&#124;")
    .replace(/\r?\n/g, " ");

  const rows = data.results
    .filter(item => item.status === "ok" || Number.isFinite(item.totalDays))
    .map(item => {
      const current = (item.stints || []).filter(stint => stint.current);
      if (current.length !== 1) {
        throw new Error(`У менеджера ${item.managerId} должно быть ровно одно действующее назначение; найдено: ${current.length}`);
      }
      const stint = current[0];
      const managerUrl = `https://www.virtualsoccer.ru/v3_profile.php?num=${encodeURIComponent(item.managerId)}`;
      const clubUrl = `https://www.virtualsoccer.ru/roster.php?num=${encodeURIComponent(stint.clubId)}`;
      return {
        managerId: item.managerId,
        managerName: item.managerName,
        managerNickname: item.managerNickname || "",
        clubName: String(stint.clubName || "").replace(/\s*\(Куба\)\s*/g, "").trim(),
        clubId: stint.clubId,
        managerUrl,
        clubUrl,
        currentDays: item.currentDays,
        totalDays: item.totalDays
      };
    })
    .sort((a, b) => b.totalDays - a.totalDays || String(a.managerName).localeCompare(String(b.managerName), "ru"));

  const lines = ["[table width = 100% border=0]"];
  const headerCell = label => `[td bgcolor=#0080BF][color=#FFFFFF][b]${label}[/b][/color][/td]`;
  lines.push("[tr]" + ["№", "менеджер", "клуб", "стаж в текущем клубе", "общий стаж на Кубе"].map(headerCell).join("") + "[/tr]");

  rows.forEach((item, index) => {
    lines.push(
      "[tr]" +
      `[td][color=#000000]${index + 1}[/color][/td]` +
      `[td][color=#000000][url=${item.managerUrl}]${escapeCell(item.managerName)}${item.managerNickname ? " [b]" + escapeCell(item.managerNickname) + "[/b]" : ""}[/url][/color][/td]` +
      `[td][color=#000000][url=${item.clubUrl}]${escapeCell(item.clubName)}[/url][/color][/td]` +
      `[td][color=#000000]${duration(item.currentDays)}[/color][/td]` +
      `[td][color=#000000]${duration(item.totalDays)}[/color][/td]` +
      "[/tr]"
    );
  });
  lines.push("[/table]");

  const bbcode = lines.join("\n");
  window.VSOL_CUBA_MANAGER_TENURE_BBCODE = bbcode;
  console.log(`[VSOL] BB-Code готов: ${rows.length} менеджеров.`);
  console.log("[VSOL] Результат: window.VSOL_CUBA_MANAGER_TENURE_BBCODE");
  console.log("[VSOL] Для копирования: copy(window.VSOL_CUBA_MANAGER_TENURE_BBCODE)");
  console.log(bbcode);
})();