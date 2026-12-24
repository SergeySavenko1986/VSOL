/*
 * VirtualSoccer match report parser — first extractor layer.
 * Browser runtime required: DOMParser.
 * This file does not execute page scripts and does not evaluate RMp/jRMp code.
 */
(function (root) {
  "use strict";

  const VERSION = "0.3.0";
  const EVENT_TYPES = new Set([
    "goal", "shot", "foul", "free_kick_awarded", "corner",
    "yellow_card", "second_yellow", "red_card", "substitution",
    "offside", "tactical_change", "aggression_change",
    "penalty_taker_change", "set_piece_taker_change", "injury",
    "penalty_awarded", "penalty_attempt", "unknown"
  ]);

  function decodeHtml(value, doc) {
    const box = doc.createElement("div");
    box.innerHTML = String(value || "");
    return (box.textContent || box.innerText || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  }

  function cleanText(node) {
    return node ? (node.textContent || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim() : "";
  }

  function attrSnapshot(node) {
    const out = {};
    if (!node || !node.attributes) return out;
    for (const a of Array.from(node.attributes)) out[a.name] = a.value;
    return out;
  }

  function playerLinks(node) {
    if (!node) return [];
    const anchors = [];
    if (node.nodeType === 1 && node.matches && node.matches('a[href*="player.php?num="]')) {
      anchors.push(node);
    }
    anchors.push(...Array.from(node.querySelectorAll('a[href*="player.php?num="]')));
    return anchors.map(a => {
      const href = a.getAttribute("href") || "";
      const id = Number((href.match(/[?&]num=(\d+)/) || [])[1]);
      return { player_id: Number.isFinite(id) && id > 0 ? id : null, name: cleanText(a) };
    }).filter(x => x.player_id !== null);
  }

  function parseMinute(label) {
    const s = String(label || "").replace(/\s+/g, " ").trim();
    if (!s) return { minute: null, added_time: null, display_minute: null };
    const m = s.match(/(\d{1,3})\s*(?:\+\s*(\d{1,2}))?/);
    if (!m) return { minute: null, added_time: null, display_minute: null };
    const minute = Number(m[1]);
    const added = m[2] == null ? 0 : Number(m[2]);
    return {
      minute,
      added_time: added,
      display_minute: added ? minute + "+" + added : String(minute)
    };
  }

  function minuteFromText(text) {
    const m = String(text || "").match(/(\d{1,3})\s*(?:\+\s*(\d{1,2}))?\s*мин/i);
    return m ? parseMinute(m[0]) : { minute: null, added_time: null, display_minute: null };
  }

  function resolveTeam(name, options, playerId) {
    if (playerId != null && options.playerTeamById && options.playerTeamById[playerId] != null) {
      return Number(options.playerTeamById[playerId]);
    }
    if (name && options.teamIdByName && options.teamIdByName[name] != null) {
      return Number(options.teamIdByName[name]);
    }
    return null;
  }

  function sourceRecord(matchId, sourceType, selector, index, rawTitle, rawText, attributes, sequence) {
    return {
      source_record_id: String(matchId || "unknown") + "-" + sourceType + "-" + String(index + 1).padStart(4, "0"),
      source_type: sourceType,
      selector,
      source_index: index,
      source_sequence: sequence == null ? null : sequence,
      raw_title_attribute: rawTitle == null || rawTitle === "" ? null : rawTitle,
      raw_text: rawText == null || rawText === "" ? null : rawText,
      attributes: attributes || {}
    };
  }

  function makeEvent(matchId, sequence, type, time, teamId, playerId, relatedPlayerId, details, source) {
    return {
      event_id: String(matchId || "unknown") + "-e" + String(sequence).padStart(4, "0"),
      sequence,
      event_type: EVENT_TYPES.has(type) ? type : "unknown",
      minute: time.minute,
      added_time: time.added_time,
      display_minute: time.display_minute,
      team_id: teamId == null ? null : Number(teamId),
      player_id: playerId == null ? null : Number(playerId),
      related_player_id: relatedPlayerId == null ? null : Number(relatedPlayerId),
      related_event_ids: [],
      details: details || {},
      source_records: source ? [source] : []
    };
  }

  function parseChartTitle(raw, doc) {
    const holder = doc.createElement("div");
    holder.innerHTML = String(raw || "").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&amp;/gi, "&");
    const plain = cleanText(holder).replace(/ё/g, "е");
    const boldNames = Array.from(holder.querySelectorAll("b")).map(cleanText).filter(Boolean);
    return { plain, boldNames };
  }

  function chartEventType(text) {
    const s = text.toLowerCase().replace(/ё/g, "е");
    if (/начало матча|конец матча|тактик|все в атаку|суператак|атакующ|нормальн|защитн/.test(s)) return "tactical_change";
    if (/микротравм|получил травм|получила травм|травм/.test(s)) return "injury";
    if (/вторая желт|вторую желт/.test(s)) return "second_yellow";
    if (/красн.*карточ|удал[её]н/.test(s)) return "red_card";
    if (/гол!/.test(s)) return "goal";
    if (/удар/.test(s)) return "shot";
    if (/сфолил/.test(s)) return "foul";
    if (/штрафной/.test(s)) return "free_kick_awarded";
    if (/угловой/.test(s)) return "corner";
    if (/офсайд/.test(s)) return "offside";
    if (/вторая желт/.test(s)) return "second_yellow";
    if (/красн.*карточ/.test(s)) return "red_card";
    if (/желт.*карточ/.test(s)) return "yellow_card";
    if (/замен/.test(s)) return "substitution";
    return "unknown";
  }

  function laneTeam(marker, options) {
    const style = marker.getAttribute("style") || "";
    const top = Number((style.match(/top\s*:\s*(-?\d+(?:\.\d+)?)px/i) || [])[1]);
    if (!Number.isFinite(top)) return null;
    if (top < 75) return options.homeTeamId == null ? null : Number(options.homeTeamId);
    return options.awayTeamId == null ? null : Number(options.awayTeamId);
  }

  function parseTimelineGraph(doc, options) {
    const matchId = options.matchId || "unknown";
    const candidates = Array.from(doc.querySelectorAll('div[style*="height:150px"]'))
      .filter(div => div.querySelector('.qh[title]'));
    const chart = candidates[0] || null;
    const events = [];
    const unmatched = [];
    const diagnostics = [];
    if (!chart) {
      diagnostics.push({ code: "TIMELINE_NOT_FOUND", message: "Не найден графический контейнер высотой 150px с маркерами .qh." });
      return { events, unmatched_source_records: unmatched, diagnostics };
    }

    const markers = Array.from(chart.querySelectorAll(".qh[title]"));
    markers.forEach((marker, index) => {
      const rawTitle = marker.getAttribute("title") || "";
      const parsed = parseChartTitle(rawTitle, doc);
      const text = parsed.plain;
      const type = chartEventType(text);
      const time = minuteFromText(text);
      const names = parsed.boldNames;
      const player = names[0] || null;
      const related = names[1] || null;
      const playerId = null; // The graph title generally contains names, not player IDs.
      const relatedPlayerId = null;
      const src = marker.getAttribute("src") || "";
      const style = marker.getAttribute("style") || "";
      const source = sourceRecord(
        matchId, "timeline_graph", ".qh", index, rawTitle, cleanText(marker),
        { class: marker.getAttribute("class"), style, src }, null
      );

      const details = { raw_event_text: text };
      if (player && !["tactical_change"].includes(type)) details.player_name = player;
      if (related && !["tactical_change"].includes(type)) details.related_player_name = related;
      if (type === "shot") {
        details.shot_result = /в створ/i.test(text) ? "on_target" : (/мимо/i.test(text) ? "off_target" : null);
      }
      if (type === "goal") {
        const score = text.match(/сч[её]т\s*([0-9]+\s*:\s*[0-9]+)/i);
        if (score) details.score = score[1].replace(/\s/g, "");
      }
      if (type === "tactical_change") {
        details.state_scope = /начало матча/i.test(text) ? "initial" : (/конец матча/i.test(text) ? "final" : "in_match");
        const tactics = text.replace(/^(?:начало матча|конец матча|\d{1,3}\s*мин\.?)\s*/i, "").trim();
        if (tactics) details.tactic = tactics;
      }
      if (type === "substitution") {
        details.grouped_or_individual = /замен[аы]/i.test(text) && /<ul|<li/i.test(rawTitle) ? "group" : "unknown";
        if (details.grouped_or_individual === "group") {
          const holder = doc.createElement("div");
          holder.innerHTML = rawTitle.replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&amp;/gi, "&");
          details.group_items_text = cleanText(holder);
        }
      }

      if (type === "unknown") {
        unmatched.push(source);
        diagnostics.push({ code: "UNKNOWN_TIMELINE_MARKER", source_record_id: source.source_record_id, text });
        return;
      }

      const event = makeEvent(
        matchId, events.length + 1, type, time, laneTeam(marker, options),
        playerId, relatedPlayerId, details, source
      );
      if (player && type !== "tactical_change") event.details.player_name = player;
      if (related && type !== "tactical_change") event.details.related_player_name = related;
      events.push(event);
    });
    return { events, unmatched_source_records: unmatched, diagnostics, marker_count: markers.length };
  }

  function classifyChronicleRow(row, cells, text, iconTitle) {
    const label = (iconTitle || "").toLowerCase().replace(/ё/g, "е");
    const s = text.toLowerCase().replace(/ё/g, "е");
    if (/послематчевый пенальти/.test(s)) return "penalty_attempt";
    if (/получает вторую желт|получает вторую жёлт|вторая желт.*красн|вторая жёлт.*красн/.test(s)) return "second_yellow";
    if (/красн.*карточ/.test(s) || /удал[её]н/.test(s)) return "red_card";
    if (/получает желт|желтую карточ/.test(s) || /желтая карточка/.test(label)) return "yellow_card";
    if (/микротравм|получил травм|получила травм/.test(s)) return "injury";
    if (/заменен|попросил замену/.test(s) || label === "замена") return "substitution";
    if (/пенальтистом теперь/.test(s)) return "penalty_taker_change";
    if (/угловые теперь|штрафные теперь/.test(s)) return "set_piece_taker_change";
    if (/команда меняет тактик/.test(s)) return "tactical_change";
    if (/команда играет грубо|команда играет аккуратно/.test(s)) return "aggression_change";
    if (/забивает|не забивает/.test(s) && /пенальти/.test(s)) return "penalty_attempt";
    if (/гол/.test(label) || (cells[4] && /^\d+\s*:\s*\d+$/.test(cells[4]))) return "goal";
    if (/штрафной|с углового|удар|замкнул|выход один на один/.test(s) && cells[4]) return "goal";
    return "unknown";
  }

  function parseEventChronicle(doc, options) {
    const matchId = options.matchId || "unknown";
    const header = Array.from(doc.querySelectorAll("tr")).find(tr =>
      Array.from(tr.children).some(td => td.tagName === "TD" && /Хроника событий/i.test(cleanText(td)))
    );
    const events = [];
    const unmatched = [];
    const diagnostics = [];
    if (!header) {
      diagnostics.push({ code: "CHRONICLE_NOT_FOUND", message: "Не найдена строка заголовка «Хроника событий»." });
      return { events, unmatched_source_records: unmatched, diagnostics };
    }

    const table = header.closest("table");
    const rows = Array.from(table.querySelectorAll("tr"));
    const start = rows.indexOf(header) + 1;
    let sourceIndex = 0;
    const shootoutAttempts = Object.create(null);

    for (const row of rows.slice(start)) {
      const cells = Array.from(row.children).filter(x => x.tagName === "TD");
      if (cells.length < 4 || !cells.some(td => /lh16/.test(td.className || ""))) continue;
      const cellText = cells.map(cleanText);
      const minuteLabel = cellText[0] || "";
      const iconCell = cells[1];
      const teamName = cellText[2] || "";
      const descriptionCell = cells[3];
      const description = cleanText(descriptionCell);
      if (!description && !iconCell.getAttribute("title")) continue;

      const icon = iconCell.querySelector("img");
      const iconTitle = iconCell.getAttribute("title") || (icon && icon.getAttribute("title")) || "";
      const type = classifyChronicleRow(row, cellText, description, iconTitle);
      const links = playerLinks(descriptionCell);
      const shootout = type === "penalty_attempt";
      const time = shootout
        ? { minute: null, added_time: null, display_minute: null }
        : parseMinute(minuteLabel);
      const teamId = resolveTeam(teamName, options, links[0] && links[0].player_id);
      const attrs = {
        row: attrSnapshot(row),
        icon_cell: attrSnapshot(iconCell),
        icon: icon ? attrSnapshot(icon) : null,
        description_cell: attrSnapshot(descriptionCell),
        player_links: links
      };
      const source = sourceRecord(
        matchId, "event_chronicle", "tr:has(td.lh16.txt)", sourceIndex,
        iconTitle || null, description, attrs, sourceIndex + 1
      );
      const details = { raw_event_text: description };
      if (teamName) details.team_name = teamName;
      if (links[0]) details.player_name = links[0].name;
      if (links[1]) details.related_player_name = links[1].name;
      if (cellText[4]) details.score = cellText[4];

      if (type === "goal") {
        if (/с пенальти/i.test(description)) details.goal_method = "penalty";
        if (links[1]) details.passer_player_id = links[1].player_id;
      } else if (type === "substitution") {
        details.outgoing_player_id = links[0] ? links[0].player_id : null;
        details.incoming_player_id = links[1] ? links[1].player_id : null;
        details.outgoing_player_name = links[0] ? links[0].name : null;
        details.incoming_player_name = links[1] ? links[1].name : null;
        if (/попросил замену/i.test(description)) details.substitution_reason = "requested";
      } else if (type === "penalty_attempt") {
        const key = teamId == null ? (teamName || "unknown") : String(teamId);
        shootoutAttempts[key] = (shootoutAttempts[key] || 0) + 1;
        details.attempt_number = shootoutAttempts[key];
        details.is_shootout = true;
        details.result = /не забивает/i.test(description) ? "missed" : "scored";
        details.score_after_attempt = cellText[4] || null;
        details.source_minute_label = minuteLabel || null;
      } else if (type === "tactical_change") {
        const m = description.match(/\(([^)]+)\)/);
        details.tactic = m ? m[1] : null;
      } else if (type === "aggression_change") {
        details.aggression = /грубо/i.test(description) ? "rough" : "careful";
      } else if (type === "set_piece_taker_change") {
        details.set_piece_type = /угловые/i.test(description) ? "corner" : "free_kick";
        details.player_id = links[0] ? links[0].player_id : null;
      } else if (type === "penalty_taker_change") {
        details.player_id = links[0] ? links[0].player_id : null;
      } else if (type === "second_yellow") {
        details.card_kind = "second_yellow";
        details.dismissal = true;
      } else if (type === "yellow_card") {
        details.card_kind = "yellow";
      } else if (type === "red_card") {
        details.card_kind = "red";
        details.dismissal = true;
      } else if (type === "injury") {
        const duration = description.match(/на\s+(\d+)\s+матч/i);
        details.duration_matches = duration ? Number(duration[1]) : null;
        details.left_team_short = /меньшинств/i.test(description);
      }

      sourceIndex++;
      if (type === "unknown") {
        unmatched.push(source);
        diagnostics.push({ code: "UNKNOWN_CHRONICLE_ROW", source_record_id: source.source_record_id, text: description });
        continue;
      }

      const playerId = shootout
        ? (links[0] ? links[0].player_id : null)
        : (type === "substitution" ? (links[0] ? links[0].player_id : null) :
          (type === "set_piece_taker_change" || type === "penalty_taker_change" ? (links[0] ? links[0].player_id : null) :
          (links[0] ? links[0].player_id : null)));
      const relatedId = type === "substitution" && links[1] ? links[1].player_id : (type === "goal" && links[1] ? links[1].player_id : null);
      const event = makeEvent(matchId, events.length + 1, type, time, teamId, playerId, relatedId, details, source);
      events.push(event);
    }
    return { events, unmatched_source_records: unmatched, diagnostics, row_count: sourceIndex };
  }

  function parseRosterAnnotations(doc, options) {
    const matchId = options.matchId || "unknown";
    const icons = Array.from(doc.querySelectorAll('img[src*="inj"], img[src*="zhk"], img[src*="red"], img[src*="card"]'));
    const events = [];
    const unmatched = [];
    const diagnostics = [];
    icons.forEach((icon, index) => {
      const src = icon.getAttribute("src") || "";
      const title = icon.getAttribute("title") || "";
      const row = icon.closest("tr");
      const anchor = row && row.querySelector('a[href*="player.php?num="]');
      // Ignore timeline graph markers: roster annotations must belong to an actual player row.
      if (!row || !anchor) return;
      const link = playerLinks(anchor)[0];
      const playerId = link ? link.player_id : null;
      const playerName = link ? link.name : null;
      const source = sourceRecord(
        matchId, "roster_annotation", "img[src]", index, title, cleanText(row),
        { src, class: icon.getAttribute("class"), style: icon.getAttribute("style"), row_class: row ? row.getAttribute("class") : null }, null
      );
      const s = (src + " " + title).toLowerCase().replace(/ё/g, "е");
      let type = "unknown";
      const details = { player_name: playerName, icon_src: src };
      const time = minuteFromText(title);
      if (/inj/.test(s) || /травм/.test(s)) {
        type = "injury";
        const duration = title.match(/на\s+(\d+)\s+матч/i);
        details.duration_matches = duration ? Number(duration[1]) : null;
        details.left_team_short = /меньшинств/i.test(title);
      } else if (/zhkk/.test(s) || /вторая желт/.test(s)) {
        type = "second_yellow";
        details.card_kind = "second_yellow";
        details.dismissal = true;
      } else if (/zhk/.test(s) || /желт/.test(s)) {
        type = "yellow_card";
        details.card_kind = "yellow";
      } else if (/red|krasn/.test(s) || /красн.*карточ/.test(s)) {
        type = "red_card";
        details.card_kind = "red";
        details.dismissal = true;
      }
      if (type === "unknown") {
        unmatched.push(source);
        return;
      }
      const teamId = resolveTeam("", options, playerId);
      events.push(makeEvent(matchId, events.length + 1, type, time, teamId, playerId, null, details, source));
    });
    if (!icons.length) diagnostics.push({ code: "NO_ROSTER_ANNOTATIONS", message: "В составах не найдены иконки травм/карточек из проверяемого набора." });
    return { events, unmatched_source_records: unmatched, diagnostics, annotation_count: icons.length };
  }

  function eventMinuteKey(event) {
    return event.minute == null ? "?" : String(event.minute) + "+" + String(event.added_time || 0);
  }

  function sameEvent(a, b) {
    const typeCompatible = a.event_type === b.event_type ||
      (a.event_type === "yellow_card" && b.event_type === "second_yellow") ||
      (a.event_type === "second_yellow" && b.event_type === "yellow_card");
    if (!typeCompatible || eventMinuteKey(a) !== eventMinuteKey(b)) return false;
    // Unknown-minute events are never auto-merged: identical type/player is not sufficient proof.
    if (a.minute == null) return false;
    if (a.team_id != null && b.team_id != null && a.team_id !== b.team_id) return false;
    const aSource = a.source_records[0] && a.source_records[0].source_type;
    const bSource = b.source_records[0] && b.source_records[0].source_type;
    if (aSource === bSource && aSource === "timeline_graph") {
      const aRaw = a.source_records[0].raw_title_attribute;
      const bRaw = b.source_records[0].raw_title_attribute;
      if (aRaw !== bRaw) return false;
    }
    if (a.player_id != null && b.player_id != null && a.player_id !== b.player_id) return false;
    if (a.details.player_name && b.details.player_name && a.details.player_name !== b.details.player_name) return false;
    if (a.details.related_player_name && b.details.related_player_name && a.details.related_player_name !== b.details.related_player_name) return false;
    if (a.player_id != null && b.related_player_id != null && a.player_id !== b.related_player_id) return false;
    if (b.player_id != null && a.related_player_id != null && b.player_id !== a.related_player_id) return false;
    if (a.event_type === "substitution") {
      const ai = a.details.incoming_player_id || a.related_player_id;
      const bi = b.details.incoming_player_id || b.related_player_id;
      if (ai != null && bi != null && ai !== bi) return false;
    }
    return true;
  }

  function reconcileSources(graph, chronicle, roster, options) {
    const matchId = options.matchId || "unknown";
    const events = [];
    const unmatched = [
      ...(graph.unmatched_source_records || []),
      ...(chronicle.unmatched_source_records || []),
      ...(roster.unmatched_source_records || [])
    ];
    const diagnostics = [
      ...(graph.diagnostics || []),
      ...(chronicle.diagnostics || []),
      ...(roster.diagnostics || [])
    ];

    for (const candidate of [...(graph.events || []), ...(chronicle.events || [])]) {
      const match = events.find(existing => sameEvent(existing, candidate));
      if (match) {
        match.source_records.push(...candidate.source_records);
        Object.assign(match.details, Object.fromEntries(Object.entries(candidate.details).filter(([k, v]) =>
          match.details[k] == null && v != null
        )));
        // A positive signal from any source must not be erased by another source's default false.
        if (candidate.details.left_team_short === true) match.details.left_team_short = true;
        if (match.team_id == null && candidate.team_id != null) match.team_id = candidate.team_id;
        if (match.player_id == null && candidate.player_id != null) match.player_id = candidate.player_id;
        if (match.related_player_id == null && candidate.related_player_id != null) match.related_player_id = candidate.related_player_id;
        if (candidate.event_type === "second_yellow") {
          match.event_type = "second_yellow";
          match.details.dismissal = true;
        }
      } else {
        events.push(JSON.parse(JSON.stringify(candidate)));
      }
    }

    for (const annotation of roster.events || []) {
      const match = events.find(existing =>
        existing.event_type === annotation.event_type &&
        (
          (existing.player_id != null && existing.player_id === annotation.player_id) ||
          (existing.details.player_name && annotation.details.player_name &&
            existing.details.player_name === annotation.details.player_name)
        ) &&
        (annotation.minute == null || existing.minute == null || existing.minute === annotation.minute)
      );
      if (match) {
        match.source_records.push(...annotation.source_records);
        Object.assign(match.details, Object.fromEntries(Object.entries(annotation.details).filter(([k, v]) =>
          match.details[k] == null && v != null
        )));
        if (annotation.details.left_team_short === true) match.details.left_team_short = true;
      } else {
        events.push(JSON.parse(JSON.stringify(annotation)));
      }
    }

    events.forEach((event, index) => {
      event.sequence = index + 1;
      event.event_id = String(matchId) + "-e" + String(index + 1).padStart(4, "0");
    });
    return { events, unmatched_source_records: unmatched, diagnostics };
  }


  function extractHandlerBody(scriptsText, buttonId) {
    const startToken = '$("#' + buttonId + '").click(function() {';
    const start = scriptsText.indexOf(startToken);
    if (start < 0) return null;
    const bodyStart = start + startToken.length;
    const end = scriptsText.indexOf("\n})", bodyStart);
    return end < 0 ? null : scriptsText.slice(bodyStart, end);
  }

  function readHandlerNumber(body, selector, chainedShow) {
    if (!body) return null;
    const showPart = chainedShow ? '(?:\\.show\\(\\))?' : '';
    const re = new RegExp('\\$\\("#' + selector + '"\\)' + showPart +
      '\\.html\\("<b>([+-]?\\d+(?:\\.\\d+)?)<\\/b>"\\)');
    const match = body.match(re);
    return match ? Number(match[1]) : null;
  }

  function readHeaderPointCount(button, iconName) {
    if (!button) return null;
    const cell = button.closest("td");
    if (!cell) return null;
    const icon = cell.querySelector('img[src*="' + iconName + '.svg"]');
    if (!icon) return null;
    const valueNode = icon.nextElementSibling;
    if (!valueNode) return null;
    const value = Number(cleanText(valueNode).replace(",", "."));
    return Number.isInteger(value) && value >= 0 ? value : null;
  }

  function readTeamIdFromHeader(button, sideIndex) {
    if (!button) return null;
    const row = button.closest("tr");
    if (!row) return null;
    const links = Array.from(row.querySelectorAll('a[href*="roster.php?num="]'));
    const link = links[sideIndex];
    const match = link && (link.getAttribute("href") || "").match(/[?&]num=(\d+)/);
    return match ? Number(match[1]) : null;
  }

  function parseOneTeamStrengthBreakdown(body, button, teamId) {
    if (!body || readHandlerNumber(body, "ps8", false) == null) return null;
    const fieldMap = {
      ps1: "power_rating",
      ps2: "team_value",
      ps3: "competition",
      ps4: "game_morale",
      ps5: "score_margin",
      ps6: "formation_optimality",
      ps7: "squad_optimality"
    };
    const result = { team_id: teamId == null ? null : Number(teamId) };
    for (const [id, key] of Object.entries(fieldMap)) {
      result[key] = readHandlerNumber(body, id, false);
    }
    result.calculated_total = readHandlerNumber(body, "ps8", false);

    const labelMatch = body.match(/\$\("#psC1"\)\.show\(\)\.html\("([^"]+)"\)/);
    const prospectValue = readHandlerNumber(body, "psC2", true);
    result.growth_prospect = null;
    result.decline_prospect = null;
    if (labelMatch && prospectValue != null) {
      const label = labelMatch[1].toLowerCase().replace(/ё/g, "е");
      if (/перспективность роста/.test(label)) result.growth_prospect = prospectValue;
      else if (/перспективность падения/.test(label)) result.decline_prospect = prospectValue;
    }

    result.best_player_bonus = /\$\("#trb"\)\.show\(\)/.test(body) ? 1.0 : 0.0;
    result.actual_gained = readHeaderPointCount(button, "up");
    result.actual_lost = readHeaderPointCount(button, "dn");
    result.unavailable_fields = [];
    for (const key of Object.values(fieldMap)) {
      if (result[key] == null) result.unavailable_fields.push(key);
    }
    if (result.calculated_total == null) result.unavailable_fields.push("calculated_total");
    if (result.actual_gained == null) result.unavailable_fields.push("actual_gained");
    if (result.actual_lost == null) result.unavailable_fields.push("actual_lost");
    return result;
  }

  function parseTeamStrengthChangeBreakdown(doc, options) {
    const scriptsText = Array.from(doc.querySelectorAll("script"))
      .map(script => script.textContent || "")
      .join("\n");
    const homeButton = doc.querySelector("#pnts_1");
    const awayButton = doc.querySelector("#pnts_2");
    const homeId = options.homeTeamId != null ? Number(options.homeTeamId) : readTeamIdFromHeader(homeButton, 0);
    const awayId = options.awayTeamId != null ? Number(options.awayTeamId) : readTeamIdFromHeader(awayButton, 1);
    const homeBody = extractHandlerBody(scriptsText, "pnts_1");
    const awayBody = extractHandlerBody(scriptsText, "pnts_2");
    const home = parseOneTeamStrengthBreakdown(homeBody, homeButton, homeId);
    const away = parseOneTeamStrengthBreakdown(awayBody, awayButton, awayId);

    if (!home && !away) {
      return {
        status: "not_applicable_or_unavailable",
        home: null,
        away: null,
        diagnostics: [{
          code: "TEAM_STRENGTH_BREAKDOWN_NOT_FOUND",
          message: "В отчёте не найдены числовые обработчики расшифровки командных баллов. Возможно, это товарищеский матч или изменённая разметка."
        }]
      };
    }
    const diagnostics = [];
    if (!home) diagnostics.push({ code: "HOME_TEAM_BREAKDOWN_NOT_FOUND", message: "Не извлечена расшифровка домашней команды." });
    if (!away) diagnostics.push({ code: "AWAY_TEAM_BREAKDOWN_NOT_FOUND", message: "Не извлечена расшифровка гостевой команды." });
    for (const [side, team] of [["home", home], ["away", away]]) {
      if (!team) continue;
      const components = [
        team.power_rating, team.team_value, team.competition, team.game_morale,
        team.score_margin, team.formation_optimality, team.squad_optimality,
        team.growth_prospect, team.decline_prospect
      ].filter(value => value != null);
      const sum = components.reduce((total, value) => total + value, 0);
      if (Math.abs(sum - team.calculated_total) > 0.001) {
        diagnostics.push({
          code: "TEAM_STRENGTH_TOTAL_MISMATCH",
          side,
          calculated_from_components: Number(sum.toFixed(3)),
          displayed_total: team.calculated_total
        });
      }
      if (team.team_id == null) diagnostics.push({ code: "TEAM_ID_NOT_FOUND", side });
    }
    return { status: home && away ? "parsed" : "partial", home, away, diagnostics };
  }

  function parseMatchReport(html, options) {
    options = Object.assign({}, options || {});
    if (!options.matchId) {
      const match = String(html || "").match(/[?&]match_id=(\d+)/);
      options.matchId = match ? Number(match[1]) : "unknown";
    }
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    const graph = parseTimelineGraph(doc, options);
    const chronicle = parseEventChronicle(doc, options);
    const roster = parseRosterAnnotations(doc, options);
    const reconciled = reconcileSources(graph, chronicle, roster, options);
    const teamStrengthBreakdown = parseTeamStrengthChangeBreakdown(doc, options);

    return {
      result_type: "partial_extraction",
      output_schema_version: "1.0.0",
      event_schema_version: "2.0.0",
      parser_version: VERSION,
      source_archive: {
        format_version: "1.0",
        storage_policy: "embedded_source_records",
        raw_html_document_stored: false
      },
      source: {
        provider: "VirtualSoccer",
        match_id: options.matchId,
        canonical_url: doc.querySelector('link[rel="canonical"]')?.getAttribute("href") || null
      },
      match_evaluation: {
        team_strength_change_breakdown: teamStrengthBreakdown,
        strength_points: teamStrengthBreakdown.home && teamStrengthBreakdown.away &&
          teamStrengthBreakdown.home.actual_gained != null && teamStrengthBreakdown.home.actual_lost != null &&
          teamStrengthBreakdown.away.actual_gained != null && teamStrengthBreakdown.away.actual_lost != null ? {
            home: teamStrengthBreakdown.home.actual_gained - teamStrengthBreakdown.home.actual_lost,
            away: teamStrengthBreakdown.away.actual_gained - teamStrengthBreakdown.away.actual_lost
          } : null
      },
      events: reconciled.events,
      unmatched_source_records: reconciled.unmatched_source_records,
      diagnostics: {
        timeline_graph: graph.diagnostics,
        event_chronicle: chronicle.diagnostics,
        roster_annotations: roster.diagnostics,
        reconciliation: reconciled.diagnostics,
        team_strength_change_breakdown: teamStrengthBreakdown.diagnostics,
        counts: {
          timeline_markers: graph.marker_count || 0,
          chronicle_rows: chronicle.row_count || 0,
          roster_annotations: roster.annotation_count || 0,
          normalized_events: reconciled.events.length,
          unmatched_source_records: reconciled.unmatched_source_records.length
        }
      }
    };
  }

  root.VSOLMatchReportParser = {
    version: VERSION,
    parseMatchReport,
    parseTimelineGraph,
    parseEventChronicle,
    parseRosterAnnotations,
    parseTeamStrengthChangeBreakdown,
    reconcileSources
  };
})(typeof window !== "undefined" ? window : globalThis);
