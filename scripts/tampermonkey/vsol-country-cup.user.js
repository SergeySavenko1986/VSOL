// ==UserScript==
// @name         VSOL Assistant — Кубок страны
// @namespace    https://github.com/SergeySavenko1986/VSOL
// @version      0.1.0
// @description  Формирует BB-Code Кубка страны одной кнопкой на странице VirtualSoccer.
// @match        https://www.virtualsoccer.ru/v2ks.php*
// @match        https://virtualsoccer.ru/v2ks.php*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // Запускаемся только на странице сетки Кубка страны с корректными параметрами.
  if (location.pathname !== '/v2ks.php') return;

  const query = new URLSearchParams(location.search);
  const tournamentId = Number(query.get('num'));
  const tour = Number(query.get('tour'));

  if (!Number.isInteger(tournamentId) || !Number.isInteger(tour)) return;
  if (!document.querySelector('.cup-bracket')) return;
  if (document.getElementById('vsol-cup-assistant')) return;

  const BASE_URL = location.origin + '/';
  const STAGE_NAMES = {
    5: '1/16 финала',
    6: '1/8 финала',
    7: '1/4 финала',
    8: 'Финальные стадии'
  };

  const normalize = value => (value || '').replace(/\s+/g, ' ').trim();

  function parseScore(value) {
    const text = normalize(value);
    const match = text.match(/^(\d+)\s*(?:\((\d+)\))?$/);
    if (!match) return { raw: text, score: null, penalties: null };

    return {
      raw: text,
      score: Number(match[1]),
      penalties: match[2] === undefined ? null : Number(match[2])
    };
  }

  function parseMatch(element) {
    const rows = [...element.querySelectorAll('table.cup-match tr')]
      .filter(row => row.querySelector('a[href*="roster.php?num="]'));

    if (rows.length !== 2) {
      return { error: 'Не удалось однозначно определить две команды', html: element.outerHTML };
    }

    const teams = rows.map(row => {
      const nameLink = row.querySelector('a[href*="roster.php?num="]');
      const scoreLink = row.querySelector('a[href*="viewmatch.php"]');
      const teamIdMatch = nameLink.href.match(/[?&]num=(\d+)/);
      const matchUrl = scoreLink ? new URL(scoreLink.href) : null;
      const score = parseScore(scoreLink ? scoreLink.textContent : '');

      return {
        id: teamIdMatch ? Number(teamIdMatch[1]) : null,
        name: normalize(nameLink.textContent),
        score: score.score,
        penalties: score.penalties,
        rawScore: score.raw,
        isWinner: !!nameLink.querySelector('b'),
        matchId: matchUrl ? Number(matchUrl.searchParams.get('match_id')) : null,
        day: matchUrl ? Number(matchUrl.searchParams.get('day')) : null
      };
    });

    const matchIds = [...new Set(teams.map(team => team.matchId).filter(Boolean))];
    if (matchIds.length !== 1) {
      return { error: 'В строках матча не совпадают ID матча', teams };
    }

    if (teams.some(team => team.score === null || !team.day)) {
      return { error: 'Не удалось определить счёт или игровой день', teams };
    }

    return {
      matchId: matchIds[0],
      day: teams[0].day,
      home: teams[0],
      away: teams[1],
      winnerId: (teams.find(team => team.isWinner) || {}).id || null,
      penalties: teams.some(team => team.penalties !== null),
      status: {
        home: { super: null, rest: null, autoLineup: null },
        away: { super: null, rest: null, autoLineup: null },
        source: 'Ожидает извлечения из отчёта матча'
      }
    };
  }

  function findReportHeader(doc, teamA, teamB) {
    const candidates = [...doc.querySelectorAll('h1,h2,h3,td,div,p,span,strong,b')]
      .concat(doc.body ? [doc.body] : [])
      .map(element => normalize(element.textContent))
      .filter(text => text.includes(teamA) && text.includes(teamB))
      .sort((a, b) => a.length - b.length);

    return candidates[0] || '';
  }

  function parseReportOrder(header, teamA, teamB) {
    const indexA = header.indexOf(teamA);
    const indexB = header.indexOf(teamB);

    if (indexA < 0 || indexB < 0 || indexA === indexB) return null;

    const firstIsA = indexA < indexB;
    const firstName = firstIsA ? teamA : teamB;
    const secondName = firstIsA ? teamB : teamA;
    const firstIndex = firstIsA ? indexA : indexB;
    const secondIndex = firstIsA ? indexB : indexA;

    const afterFirst = header.slice(firstIndex + firstName.length, secondIndex);
    const afterSecond = header.slice(secondIndex + secondName.length);

    return {
      firstName,
      secondName,
      firstAuto: /\*/.test(afterFirst),
      secondAuto: /^\s*(?:\([^)]*\))?\s*\*/.test(afterSecond)
    };
  }

  function parseSetting(value) {
    const setting = normalize(value).toLowerCase();
    return {
      value: setting,
      super: setting === 'супер',
      rest: setting === 'отдых'
    };
  }

  async function enrichMatch(match) {
    const url = BASE_URL + 'viewmatch.php?day=' + match.day + '&match_id=' + match.matchId;
    const response = await fetch(url, { credentials: 'same-origin' });
    if (!response.ok) throw new Error('Матч ' + match.matchId + ': HTTP ' + response.status);

    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');

    const settingsLabel = [...doc.querySelectorAll('td')].find(cell =>
      normalize(cell.textContent) === 'Настрой на игру'
    );
    const settingsRow = settingsLabel?.closest('tr');
    const cells = settingsRow ? [...settingsRow.querySelectorAll('td')] : [];

    if (cells.length < 3) {
      throw new Error('Матч ' + match.matchId + ': не найдена строка с двумя настройками');
    }

    const header = findReportHeader(doc, match.home.name, match.away.name);
    const order = parseReportOrder(header, match.home.name, match.away.name);

    if (!order) {
      throw new Error('Матч ' + match.matchId + ': не удалось определить порядок команд в заголовке');
    }

    const firstSetting = parseSetting(cells[0].textContent);
    const secondSetting = parseSetting(cells[2].textContent);
    const byName = {
      [order.firstName]: firstSetting,
      [order.secondName]: secondSetting
    };
    const autoByName = {
      [order.firstName]: order.firstAuto,
      [order.secondName]: order.secondAuto
    };

    for (const team of [match.home, match.away]) {
      const setting = byName[team.name];
      if (!setting) throw new Error('Матч ' + match.matchId + ': команда не сопоставлена с настройкой');
      team.status = {
        ...setting,
        autoLineup: !!autoByName[team.name]
      };
    }

    match.report = {
      url,
      header,
      reportOrder: [order.firstName, order.secondName],
      settings: [firstSetting.value, secondSetting.value]
    };

    return match;
  }

  function formatTeam(team) {
    const status = team.status || {};
    let result = status.autoLineup
      ? team.name + ' [color=#FF0000][b]*[/b][/color]'
      : team.name;

    if (status.super) result += ' [color=#00BF00][b]C[/b][/color]';
    if (status.rest) result += ' [color=#0000bF][b]О[/b][/color]';

    if (team.isWinner) result = result.replace(team.name, '[b]' + team.name + '[/b]');
    return '[color=000000]' + result;
  }

  function generateBBCode(data) {
    const stageTitle = {
      5: '1/16',
      6: '1/8',
      7: '1/4',
      8: 'Финальные стадии'
    }[data.tour] || data.stage;

    const rows = data.matches.map(match => {
      const home = formatTeam(match.home);
      const away = formatTeam(match.away);
      let score = match.home.score + '-' + match.away.score;

      if (match.home.penalties !== null || match.away.penalties !== null) {
        score += '(' + (match.home.penalties ?? 0) + '-' + (match.away.penalties ?? 0) + ')';
      }

      return '[tr][td]' + home + '[/td][td]' + away + '[/td][td][color=000000]' + score + '[/td][/tr]';
    });

    return [
      '[color=#0000bF][b]КУБОК СТРАНЫ. ' + stageTitle + '[/b][/color]',
      '',
      '[table width=50% valign=top align=center border=0]',
      ...rows,
      '[/table]',
      '[color=000000]',
      '[color=#00BF00][b]C[/b][/color] - супер',
      '[color=#0000bF][b]О[/b][/color] - отдых',
      '[color=#FF0000][b]*[/b][/color] - автосостав'
    ].join('\n');
  }

  function readTournamentPage() {
    const canonical = document.querySelector('link[rel="canonical"]')?.href || location.href;
    const canonicalUrl = new URL(canonical);
    const actualTournamentId = Number(canonicalUrl.searchParams.get('num'));

    if (actualTournamentId !== tournamentId) {
      throw new Error('ID турнира не совпадает: ожидался ' + tournamentId + ', получен ' + actualTournamentId);
    }

    const activeStageNode = [...document.querySelectorAll('p')].find(node =>
      node.querySelector('b') && /финал/i.test(node.querySelector('b').textContent)
    )?.querySelector('b');

    const activeStage = normalize(activeStageNode?.textContent);
    const expectedStage = STAGE_NAMES[tour];

    if (expectedStage && activeStage && activeStage !== expectedStage) {
      throw new Error('Стадия не совпадает: tour=' + tour + ' ожидает «' + expectedStage + '», страница показывает «' + activeStage + '»');
    }

    const bracket = document.querySelector('.cup-bracket');
    if (!bracket) throw new Error('На странице не найдена сетка .cup-bracket');

    const headingTable = bracket.previousElementSibling;
    const headings = headingTable
      ? [...headingTable.querySelectorAll('td')].map(cell => normalize(cell.textContent))
      : [];

    const stageLabel = (activeStage || expectedStage || '').toLowerCase();
    const stageIndex = headings.findIndex(text => text.toLowerCase().includes(stageLabel));
    if (stageIndex < 0) {
      throw new Error('Не удалось определить колонку стадии. Заголовки: ' + headings.join(' | '));
    }

    const bracketColumns = [...bracket.querySelectorAll(':scope > tbody > tr > td[width="33%"]')];
    const selectedColumn = bracketColumns[stageIndex];
    if (!selectedColumn) {
      throw new Error('Колонка стадии с индексом ' + stageIndex + ' не найдена. Колонок: ' + bracketColumns.length);
    }

    const matches = [...selectedColumn.querySelectorAll('.cup-bracket-match')].map(parseMatch);
    return {
      source: location.href,
      tournamentId,
      tour,
      stage: activeStage || expectedStage || 'tour=' + tour,
      parsedAt: new Date().toISOString(),
      matches,
      diagnostics: {
        stageHeadings: headings,
        selectedColumnIndex: stageIndex,
        bracketColumns: bracketColumns.length
      }
    };
  }

  async function runParser() {
    const data = readTournamentPage();
    const parseErrors = data.matches.filter(match => match.error);
    const validMatches = data.matches.filter(match => !match.error);
    const enrichmentErrors = [];

    if (!validMatches.length) throw new Error('В выбранной стадии не найдено корректных матчей.');

    for (let index = 0; index < validMatches.length; index++) {
      const match = validMatches[index];
      setStatus('Загружаю отчёты матчей: ' + (index + 1) + ' из ' + validMatches.length + '…');
      try {
        await enrichMatch(match);
      } catch (error) {
        enrichmentErrors.push({ matchId: match.matchId, error: error.message });
      }
    }

    data.matchCount = validMatches.length;
    data.matches = validMatches;
    data.parseErrors = parseErrors;
    data.enrichmentErrors = enrichmentErrors;

    if (enrichmentErrors.length) {
      const details = enrichmentErrors.map(item => 'Матч ' + item.matchId + ': ' + item.error).join('; ');
      throw new Error('Не удалось обработать все отчёты. BB-Code не сформирован. ' + details);
    }

    data.bbcode = generateBBCode(data);
    return data;
  }

  const style = document.createElement('style');
  style.textContent = [
    '#vsol-cup-assistant{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:360px;max-width:calc(100vw - 24px);background:#fff;color:#172033;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,.24);font:14px/1.45 Arial,sans-serif;padding:14px;box-sizing:border-box}',
    '#vsol-cup-assistant *{box-sizing:border-box}',
    '#vsol-cup-assistant .vsol-head{display:flex;align-items:center;gap:8px;margin-bottom:8px}',
    '#vsol-cup-assistant .vsol-title{font-weight:700;font-size:15px;flex:1}',
    '#vsol-cup-assistant .vsol-meta{font-size:12px;color:#64748b;margin-bottom:10px}',
    '#vsol-cup-assistant button{border:0;border-radius:7px;padding:9px 12px;font-weight:600;cursor:pointer}',
    '#vsol-cup-assistant button:disabled{opacity:.5;cursor:default}',
    '#vsol-cup-assistant .vsol-run{width:100%;background:#185abd;color:#fff}',
    '#vsol-cup-assistant .vsol-copy{background:#15803d;color:#fff;flex:1}',
    '#vsol-cup-assistant .vsol-close{background:#eef2f7;color:#334155;padding:4px 9px}',
    '#vsol-cup-assistant .vsol-status{font-size:12px;color:#475569;margin:9px 0;min-height:18px;overflow-wrap:anywhere}',
    '#vsol-cup-assistant textarea{width:100%;height:180px;resize:vertical;border:1px solid #cbd5e1;border-radius:7px;padding:8px;font:12px/1.4 monospace;color:#111827;background:#f8fafc}',
    '#vsol-cup-assistant .vsol-actions{display:flex;gap:8px;margin-top:8px}',
    '#vsol-cup-assistant .vsol-hide{display:none}'
  ].join('\n');
  document.head.appendChild(style);

  const panel = document.createElement('section');
  panel.id = 'vsol-cup-assistant';
  panel.innerHTML = [
    '<div class="vsol-head"><div class="vsol-title">VSOL Assistant · Кубок страны</div><button type="button" class="vsol-close" title="Закрыть">×</button></div>',
    '<div class="vsol-meta">Турнир ID: ' + tournamentId + ' · Параметр tour: ' + tour + '</div>',
    '<button type="button" class="vsol-run">Сформировать BB-Code</button>',
    '<div class="vsol-status" role="status" aria-live="polite">Готов к запуску.</div>',
    '<textarea class="vsol-output vsol-hide" readonly aria-label="Готовый BB-Code"></textarea>',
    '<div class="vsol-actions vsol-hide"><button type="button" class="vsol-copy">Копировать BB-Code</button></div>'
  ].join('');
  document.body.appendChild(panel);

  const runButton = panel.querySelector('.vsol-run');
  const copyButton = panel.querySelector('.vsol-copy');
  const statusNode = panel.querySelector('.vsol-status');
  const output = panel.querySelector('.vsol-output');
  const actions = panel.querySelector('.vsol-actions');

  function setStatus(message) {
    statusNode.textContent = message;
  }

  panel.querySelector('.vsol-close').addEventListener('click', () => panel.remove());

  runButton.addEventListener('click', async () => {
    runButton.disabled = true;
    copyButton.disabled = true;
    output.value = '';
    output.classList.add('vsol-hide');
    actions.classList.add('vsol-hide');
    setStatus('Начинаю обработку страницы…');

    try {
      const data = await runParser();
      output.value = data.bbcode;
      output.classList.remove('vsol-hide');
      actions.classList.remove('vsol-hide');
      copyButton.disabled = false;
      const warning = data.parseErrors.length
        ? ' Есть ошибки разбора: ' + data.parseErrors.length + '.'
        : '';
      setStatus('Готово: обработано матчей — ' + data.matchCount + '.' + warning);
      panel.dataset.result = 'success';
    } catch (error) {
      setStatus('Ошибка: ' + (error?.message || String(error)));
      panel.dataset.result = 'error';
    } finally {
      runButton.disabled = false;
    }
  });

  copyButton.addEventListener('click', async () => {
    if (!output.value) return;
    try {
      await navigator.clipboard.writeText(output.value);
      setStatus('BB-Code скопирован в буфер обмена.');
    } catch (error) {
      output.focus();
      output.select();
      const copied = document.execCommand('copy');
      setStatus(copied
        ? 'BB-Code скопирован в буфер обмена.'
        : 'Автокопирование недоступно. Выделите текст и скопируйте вручную.');
    }
  });
})();