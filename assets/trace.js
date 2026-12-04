(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Trace = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ROLE_LABELS = { prompt: 'Ask', reaction: 'Pushback', edit: 'Edit' };
  var VALID_ROLES = ['prompt', 'reaction', 'edit'];

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/`/g, '&#96;');
  }

  function trimBlankLines(value) {
    var lines = String(value || '').split('\n');
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines.join('\n');
  }

  function unwrapOuterDocumentFence(lines) {
    function hasDocumentLabel(start, end) {
      for (var index = start; index < end; index++) {
        if (isLabel(lines[index], 'TRACE') || isLabel(lines[index], 'FINAL OUTPUT')) return true;
      }
      return false;
    }
    for (var i = 0; i < lines.length; i++) {
      var opening = String(lines[i] || '').match(/^\s*(`{3,}|~{3,})(.*)$/);
      if (!opening) continue;
      var delimiter = opening[1];
      var character = delimiter.charAt(0);
      var closing = -1;
      for (var j = i + 1; j < lines.length; j++) {
        var candidate = String(lines[j] || '').match(/^\s*(`{3,}|~{3,})\s*$/);
        if (candidate && candidate[1].charAt(0) === character && candidate[1].length >= delimiter.length) {
          closing = j;
          break;
        }
      }
      if (closing < 0) continue;
      var first = i + 1;
      while (first < closing && (!lines[first].trim() || /^\s*-{3,}\s*$/.test(lines[first]))) first++;
      if (first < closing && (isLabel(lines[first], 'TRACE') || isLabel(lines[first], 'FINAL OUTPUT')) &&
          !hasDocumentLabel(0, i) && !hasDocumentLabel(closing + 1, lines.length)) {
        var unwrapped = lines.slice();
        unwrapped[i] = '';
        unwrapped[closing] = 'END TRACE';
        return unwrapped;
      }
      i = closing;
    }
    return lines;
  }

  function stripClosingSeparators(lines) {
    var cleaned = lines.slice();
    while (cleaned.length && !cleaned[cleaned.length - 1].trim()) cleaned.pop();
    if (cleaned.length && /^\s*-{3,}\s*$/.test(cleaned[cleaned.length - 1])) {
      cleaned.pop();
      while (cleaned.length && !cleaned[cleaned.length - 1].trim()) cleaned.pop();
    }
    return cleaned;
  }

  function cleanTextValue(value) {
    if (value == null) return null;
    var cleaned = trimBlankLines(value);
    return cleaned || null;
  }

  function cleanNullValue(value) {
    if (value == null) return null;
    var cleaned = trimBlankLines(value).replace(/(?:^|\n)\s*-{3,}\s*$/g, '');
    cleaned = trimBlankLines(cleaned);
    var normalized = cleaned.trim().toLowerCase();
    if (!normalized || normalized === 'none' || normalized === 'n/a' || normalized === 'na' || normalized === '-' || normalized === '—') return null;
    return cleaned;
  }

  function plainLabel(line) {
    return String(line || '')
      .trim()
      .replace(/^#{1,6}\s*/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\*{1,2}|\*{1,2}$/g, '')
      .replace(/^_{1,2}|_{1,2}$/g, '')
      .replace(/:$/, '')
      .trim();
  }

  function isLabel(line, label) {
    return plainLabel(line).toUpperCase() === label;
  }

  function fieldMatch(line, fields) {
    var candidate = String(line || '').replace(/^\s*[-*+]\s+/, '').trimStart();
    var opener = candidate.match(/^(\*\*|__|\*|_)/);
    var match;
    if (opener) {
      var markerText = opener[1];
      var rest = candidate.slice(markerText.length);
      var escapedMarker = markerText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      match = rest.match(new RegExp('^\\s*([A-Za-z ]+?)\\s*' + escapedMarker + '\\s*:\\s?(.*)$')) ||
        rest.match(new RegExp('^\\s*([A-Za-z ]+?)\\s*:\\s*' + escapedMarker + '\\s?(.*)$'));
    } else {
      match = candidate.match(/^\s*([A-Za-z ]+?)\s*:\s?(.*)$/);
    }
    if (!match) return null;
    var name = match[1].trim().toUpperCase();
    if (fields.indexOf(name) < 0) return null;
    var value = match[2];
    if (name === 'ROLE' && VALID_ROLES.indexOf(value.trim().toLowerCase()) < 0) return null;
    if (name === 'TYPE' && !/^(prompted|human|hybrid|ai[- ]?assisted|written by (?:the )?author|human\b)/i.test(value.trim())) return null;
    if (name === 'ROUNDS' && value.trim() && !/^\[?\s*\d+(?:\s*[,;]\s*\d+)*\s*\]?$/.test(value.trim())) return null;
    return { name: name, value: value };
  }

  function parseFields(lines, fields) {
    var result = {};
    var current = null;
    var values = [];
    var scalar = { ROLE: true, TYPE: true, ROUNDS: true };

    function save() {
      if (!current) return;
      result[current] = trimBlankLines(values.join('\n'));
    }

    lines.forEach(function (line) {
      var match = fieldMatch(line, fields);
      if (match) {
        save();
        current = match.name;
        values = [match.value];
      } else if (current && !scalar[current]) {
        values.push(line);
      }
    });
    save();
    return result;
  }

  function normalizeRole(value) {
    var role = String(value || '').trim().toLowerCase();
    return VALID_ROLES.indexOf(role) >= 0 ? role : 'prompt';
  }

  function normalizeType(value) {
    var type = String(value || '').trim().toLowerCase();
    if (/^human\b/.test(type) || type === 'written by author' || type === 'written by the author') return 'human';
    if (type === 'hybrid') return 'hybrid';
    return 'prompted';
  }

  function parseRounds(value) {
    if (!value) return [];
    var matches = String(value).match(/\d+/g) || [];
    return matches.map(Number).filter(function (number, index, values) {
      return number > 0 && values.indexOf(number) === index;
    });
  }

  function marker(line, kind) {
    var cleaned = plainLabel(line);
    var pattern = kind === 'unit' ? /^\[?UNIT\s+(\d+)\]?$/i : /^\[(\d+)\]$/;
    var match = cleaned.match(pattern);
    return match ? Number(match[1]) : null;
  }

  function canonicalLabel(line, label) {
    var value = String(line || '').trim();
    if (/^(?:#{1,6}|[-*+])\s/.test(value)) return false;
    var wrappers = ['**', '__', '*', '_'];
    wrappers.some(function (wrapper) {
      if (value.indexOf(wrapper) === 0 && value.lastIndexOf(wrapper) === value.length - wrapper.length) {
        value = value.slice(wrapper.length, -wrapper.length).trim();
        return true;
      }
      return false;
    });
    return value.replace(/:$/, '').trim().toUpperCase() === label;
  }

  function nextRecordLine(lines, index) {
    for (var i = index + 1; i < lines.length; i++) {
      if (!lines[i].trim() || /^\s*(?:-{3,}|```[^`]*)\s*$/.test(lines[i])) continue;
      return i;
    }
    return -1;
  }

  function supportsRelaxedSection(lines, index, label) {
    if (label !== 'SESSION RECORD' && label !== 'UNIT RECORD') return true;
    var markerIndex = nextRecordLine(lines, index);
    if (markerIndex < 0) return false;
    var kind = label === 'SESSION RECORD' ? 'message' : 'unit';
    if (marker(lines[markerIndex], kind) == null) return false;
    var expected = label === 'SESSION RECORD' ? ['MESSAGE'] : ['TEXT'];
    for (var i = markerIndex + 1; i < Math.min(lines.length, markerIndex + 8); i++) {
      if (fieldMatch(lines[i], expected)) return true;
      if (marker(lines[i], kind) != null) return false;
    }
    return false;
  }

  function sectionIndex(lines, label, start) {
    var fence = null;
    for (var i = start || 0; i < lines.length; i++) {
      if (label === 'TRACE' && (canonicalLabel(lines[i], label) || isLabel(lines[i], label))) return i;
      var fenceMatch = String(lines[i] || '').match(/^\s*(`{3,}|~{3,})(.*)$/);
      if (fenceMatch) {
        if (!fence) fence = { character: fenceMatch[1].charAt(0), length: fenceMatch[1].length };
        else if (fence.character === fenceMatch[1].charAt(0) && fenceMatch[1].length >= fence.length && !fenceMatch[2].trim()) fence = null;
        continue;
      }
      if (fence) continue;
      if (canonicalLabel(lines[i], label)) return i;
      if (isLabel(lines[i], label) && supportsRelaxedSection(lines, i, label)) return i;
    }
    return -1;
  }

  function parseTrace(input) {
    var raw = String(input || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var lines = unwrapOuterDocumentFence(raw.split('\n'));
    var traceStart = sectionIndex(lines, 'TRACE', 0);
    var finalIndex = sectionIndex(lines, 'FINAL OUTPUT', Math.max(0, traceStart));
    var sessionIndex = sectionIndex(lines, 'SESSION RECORD', Math.max(0, finalIndex));
    var unitIndex = sectionIndex(lines, 'UNIT RECORD', sessionIndex >= 0 ? sessionIndex + 1 : Math.max(0, finalIndex));
    var endIndex = sectionIndex(lines, 'END TRACE', unitIndex >= 0 ? unitIndex + 1 : Math.max(0, finalIndex));
    var trace = {
      title: '', date: '', tool: '', finalOutput: '',
      sessionMessages: [], humanAdditions: [], units: [], raw: raw,
      warnings: []
    };

    if (traceStart >= 0) {
      var headerEnd = finalIndex >= 0 ? finalIndex : lines.length;
      var header = [];
      for (var h = traceStart + 1; h < headerEnd; h++) {
        var headerLine = lines[h];
        if (/^\s*-{3,}\s*$/.test(headerLine)) {
          if (header.length) break;
          continue;
        }
        if (headerLine.trim()) header.push(headerLine.trim());
      }
      trace.title = header[0] || '';
      trace.date = header[1] || '';
      trace.tool = header[2] || '';
    }

    if (finalIndex >= 0) {
      var finalEnd = [sessionIndex, unitIndex, endIndex].filter(function (index) { return index > finalIndex; });
      finalEnd = finalEnd.length ? Math.min.apply(Math, finalEnd) : lines.length;
      var finalLines = lines.slice(finalIndex + 1, finalEnd);
      while (finalLines.length && !finalLines[0].trim()) finalLines.shift();
      while (finalLines.length) {
        while (finalLines.length && !finalLines[finalLines.length - 1].trim()) finalLines.pop();
        if (finalLines.length && /^\s*-{3,}\s*$/.test(finalLines[finalLines.length - 1])) finalLines.pop();
        else break;
      }
      trace.finalOutput = trimBlankLines(finalLines.join('\n'));
    }

    if (sessionIndex >= 0) {
      var sessionEnd = unitIndex > sessionIndex ? unitIndex : (endIndex > sessionIndex ? endIndex : lines.length);
      var sessionLines = stripClosingSeparators(lines.slice(sessionIndex + 1, sessionEnd));
      var humanAt = -1;
      for (var s = 0; s < sessionLines.length; s++) {
        if (/^\s*(?:#{1,6}\s*)?\[?HUMAN ADDITIONS?\]?\s*$/i.test(plainLabel(sessionLines[s]))) {
          humanAt = s;
          break;
        }
      }
      var messageLines = humanAt >= 0 ? sessionLines.slice(0, humanAt) : sessionLines;
      var positions = [];
      messageLines.forEach(function (line, index) {
        var id = marker(line, 'message');
        if (id != null) positions.push({ id: id, index: index });
      });
      positions.forEach(function (position, index) {
        var next = positions[index + 1] ? positions[index + 1].index : messageLines.length;
        var fields = parseFields(messageLines.slice(position.index + 1, next), ['MESSAGE', 'ROLE']);
        var message = cleanTextValue(fields.MESSAGE);
        if (message) trace.sessionMessages.push({
          id: position.id,
          uid: 'message-' + position.id + '-' + index,
          message: message,
          role: normalizeRole(fields.ROLE)
        });
      });
      if (humanAt >= 0) {
        var humanLines = sessionLines.slice(humanAt + 1);
        var humanFields = parseFields(humanLines, ['TEXT']);
        var addition = cleanNullValue(humanFields.TEXT);
        if (addition) trace.humanAdditions.push(addition);
      }
    }

    if (unitIndex >= 0) {
      var unitEnd = endIndex > unitIndex ? endIndex : lines.length;
      var unitLines = stripClosingSeparators(lines.slice(unitIndex + 1, unitEnd));
      var unitPositions = [];
      unitLines.forEach(function (line, index) {
        var id = marker(line, 'unit');
        if (id != null) unitPositions.push({ id: id, index: index });
      });
      unitPositions.forEach(function (position, index) {
        var next = unitPositions[index + 1] ? unitPositions[index + 1].index : unitLines.length;
        var fields = parseFields(unitLines.slice(position.index + 1, next), ['TEXT', 'PROMPT', 'REACTION', 'TYPE', 'ROUNDS']);
        trace.units.push({
          id: position.id,
          uid: 'unit-' + position.id + '-' + index,
          text: cleanTextValue(fields.TEXT) || '',
          prompt: cleanNullValue(fields.PROMPT),
          reaction: cleanNullValue(fields.REACTION),
          type: normalizeType(fields.TYPE),
          rounds: parseRounds(fields.ROUNDS)
        });
      });
    }

    validateTrace(trace);
    return trace;
  }

  function normalizeText(value) {
    return String(value || '')
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, '-')
      .replace(/\s*--+\s*/g, ' - ')
      .replace(/…/g, '...')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function validateTrace(trace) {
    var ids = trace.sessionMessages.map(function (message) { return message.id; });
    trace.units.forEach(function (unit) {
      unit.rounds.forEach(function (round) {
        if (ids.indexOf(round) < 0) trace.warnings.push('Paragraph ' + unit.id + ' points to missing message ' + round + '.');
      });
      var text = normalizeText(unit.text);
      if (text && normalizeText(trace.finalOutput).indexOf(text) < 0) {
        trace.warnings.push('Paragraph ' + unit.id + ' was not found exactly in the final text.');
      }
    });
    if (!trace.title) trace.warnings.push('The Trace has no title.');
    return trace.warnings;
  }

  function serializeTrace(trace) {
    var output = ['---', 'TRACE', trace.title || 'Untitled Trace', trace.date || '', trace.tool || '', '---', '', 'FINAL OUTPUT:', trace.finalOutput || '', '', '---', '', 'SESSION RECORD:', ''];
    trace.sessionMessages.forEach(function (message) {
      output.push('[' + message.id + ']', 'MESSAGE: ' + message.message, 'ROLE: ' + normalizeRole(message.role), '');
    });
    if (trace.humanAdditions.length) output.push('[HUMAN ADDITIONS]', 'TEXT: ' + trace.humanAdditions.join('\n\n'), '');
    output.push('---', '', 'UNIT RECORD:', '');
    trace.units.forEach(function (unit) {
      output.push('[UNIT ' + unit.id + ']', 'TEXT: ' + unit.text, 'TYPE: ' + normalizeType(unit.type));
      if (unit.rounds.length) output.push('ROUNDS: ' + unit.rounds.join(', '));
      else {
        if (unit.prompt) output.push('PROMPT: ' + unit.prompt);
        if (unit.reaction) output.push('REACTION: ' + unit.reaction);
      }
      output.push('');
    });
    output.push('---', 'END TRACE');
    return output.join('\n').replace(/\n{4,}/g, '\n\n\n');
  }

  function toBase64Url(value) {
    return value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(value) {
    var result = value.replace(/-/g, '+').replace(/_/g, '/');
    while (result.length % 4) result += '=';
    return result;
  }

  function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    var binary = '';
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function base64ToBytes(value) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(value, 'base64'));
    var binary = atob(value);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function compressTrace(text) {
    if (typeof CompressionStream === 'undefined') {
      var plain = typeof Buffer !== 'undefined' ? Buffer.from(text, 'utf8').toString('base64') : btoa(unescape(encodeURIComponent(text)));
      return '0' + toBase64Url(plain);
    }
    var stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate'));
    var bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    return '1' + toBase64Url(bytesToBase64(bytes));
  }

  async function decompressTrace(data) {
    if (!data) throw new Error('The link contains no Trace data.');
    var prefix = data.charAt(0);
    var payload = data.slice(1);
    if (prefix === '0') {
      var decoded = bytesToBase64(base64ToBytes(fromBase64Url(payload)));
      if (typeof Buffer !== 'undefined') return Buffer.from(decoded, 'base64').toString('utf8');
      return decodeURIComponent(escape(atob(decoded)));
    }
    if (prefix !== '1' || typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open the compressed Trace.');
    var bytes = base64ToBytes(fromBase64Url(payload));
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Response(stream).text();
  }

  function safeHref(value) {
    var href = String(value || '').trim();
    if (/^(https?:|mailto:)/i.test(href) || /^(\/|\.\/|\.\.\/|#)/.test(href)) return href;
    return null;
  }

  function inlineMarkdown(value) {
    var tokens = [];
    var text = String(value || '').replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (_, label, href) {
      var safe = safeHref(href);
      if (!safe) return label;
      var token = '§§TRACE' + tokens.length + '§§';
      tokens.push('<a href="' + escapeAttr(safe) + '" rel="noopener noreferrer">' + escapeHtml(label) + '</a>');
      return token;
    });
    text = escapeHtml(text)
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
    tokens.forEach(function (token, index) { text = text.replace('§§TRACE' + index + '§§', function () { return token; }); });
    return text;
  }

  function markdownBlocks(text) {
    var lines = String(text || '').split('\n');
    var blocks = [];
    var paragraph = [];
    var list = null;

    function flushParagraph() {
      if (!paragraph.length) return;
      var raw = paragraph.join('\n');
      blocks.push({ kind: 'p', raw: raw, plain: raw, html: '<p>' + inlineMarkdown(raw).replace(/\n/g, '<br>') + '</p>' });
      paragraph = [];
    }

    function flushList() {
      if (!list) return;
      var plain = list.items.map(function (item) { return item.text; }).join(' ');
      blocks.push({ kind: list.kind, raw: list.items.map(function (item) { return item.raw; }).join('\n'), plain: plain, html: '<' + list.kind + '>' + list.items.map(function (item) { return '<li>' + inlineMarkdown(item.text) + '</li>'; }).join('') + '</' + list.kind + '>' });
      list = null;
    }

    lines.forEach(function (line) {
      var heading = line.match(/^(#{1,6})\s+(.+)$/);
      var unordered = line.match(/^\s*[-*+]\s+(.+)$/);
      var ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
      var quote = line.match(/^>\s?(.*)$/);
      if (!line.trim()) {
        flushParagraph();
        flushList();
      } else if (heading) {
        flushParagraph(); flushList();
        var level = Math.min(6, heading[1].length);
        blocks.push({ kind: 'h' + level, raw: heading[2], plain: heading[2], html: '<h' + level + '>' + inlineMarkdown(heading[2]) + '</h' + level + '>' });
      } else if (unordered || ordered) {
        flushParagraph();
        var kind = unordered ? 'ul' : 'ol';
        if (list && list.kind !== kind) flushList();
        if (!list) list = { kind: kind, items: [] };
        list.items.push({ text: (unordered || ordered)[1], raw: line });
      } else if (quote) {
        flushParagraph(); flushList();
        blocks.push({ kind: 'blockquote', raw: quote[1], plain: quote[1], html: '<blockquote>' + inlineMarkdown(quote[1]) + '</blockquote>' });
      } else {
        flushList();
        paragraph.push(line);
      }
    });
    flushParagraph(); flushList();
    return blocks;
  }

  function messagesForUnit(trace, unit) {
    var messages = [];
    unit.rounds.forEach(function (round) {
      trace.sessionMessages.forEach(function (message) {
        if (message.id === round) messages.push(message);
      });
    });
    if (!messages.length) {
      if (unit.prompt) messages.push({ id: 1, uid: unit.uid + '-legacy-prompt', message: unit.prompt, role: 'prompt', legacy: true });
      if (unit.reaction) messages.push({ id: messages.length + 1, uid: unit.uid + '-legacy-reaction', message: unit.reaction, role: 'reaction', legacy: true });
    }
    return messages;
  }

  function unitsForMessage(trace, message) {
    return trace.units.filter(function (unit) { return unit.rounds.indexOf(message.id) >= 0; });
  }

  function spotlightPushback(value) {
    var text = String(value || '');
    var regex = /(“)([^”\n]{2,120})(”)(?=$|[\s.,!?;:)\]}])|(")([^"\n]{2,120})(")(?=$|[\s.,!?;:)\]}])|(‘)([^\n]{2,120}?)(’)(?=$|[\s.,!?;:)\]}])|(^|[\s([{])(')([^\n]{2,120}?)(')(?=$|[\s.,!?;:)\]}])/gm;
    var result = '';
    var cursor = 0;
    var match;
    while ((match = regex.exec(text))) {
      var prefix = match[10] || '';
      var opener = match[1] || match[4] || match[7] || match[11];
      var content = match[2] || match[5] || match[8] || match[12];
      var closer = match[3] || match[6] || match[9] || match[13];
      var quoteStart = match.index + prefix.length;
      result += escapeHtml(text.slice(cursor, quoteStart));
      result += escapeHtml(opener) + '<span class="trace-rejected"><del>' + escapeHtml(content) + '</del></span>' + escapeHtml(closer);
      cursor = match.index + match[0].length;
    }
    return (result + escapeHtml(text.slice(cursor))).replace(/\n/g, '<br>');
  }

  function summary(trace) {
    var promptCount = trace.sessionMessages.length;
    var pushbacks = trace.sessionMessages.filter(function (message) { return message.role === 'reaction'; }).length;
    var hand = trace.units.filter(function (unit) { return unit.type === 'human'; }).length;
    var parts = [];
    parts.push(promptCount + ' ' + (promptCount === 1 ? 'prompt' : 'prompts'));
    parts.push(pushbacks + ' ' + (pushbacks === 1 ? 'pushback' : 'pushbacks'));
    parts.push(hand + ' ' + (hand === 1 ? 'paragraph' : 'paragraphs') + ' by hand');
    return parts.join(' · ');
  }

  function portableSummary(trace) {
    return [trace.tool, summary(trace)].filter(Boolean).join(' · ');
  }

  function unitSnippet(unit, limit) {
    var text = String(unit && unit.text || '').replace(/\s+/g, ' ').trim();
    var max = limit || 58;
    if (text.length > max) {
      var cut = text.slice(0, max + 1);
      var space = cut.lastIndexOf(' ');
      text = (space > Math.floor(max * .6) ? cut.slice(0, space) : cut.slice(0, max)).replace(/[.,;:!?-]+$/, '') + '...';
    }
    return '"' + text + '"';
  }

  function threadActions(unit, messages) {
    var timeline = messages && messages.filter(function (message) { return !message.legacy; })[0];
    var actions = [];
    if (timeline) actions.push('<a href="#" data-go-message="' + escapeAttr(timeline.uid) + '">View in timeline</a>');
    actions.push('<button type="button" data-copy-unit="' + escapeAttr(unit.uid) + '">Copy link</button>');
    return '<div class="trace-thread-actions">' + actions.join('<span aria-hidden="true">·</span>') + '</div>';
  }

  function threadHtml(trace, unit) {
    if (unit.type === 'human') return '<div class="trace-thread trace-thread-human"><div class="trace-thread-type">Written by author</div><p>This paragraph was written directly by the author.</p>' + threadActions(unit, []) + '</div>';
    var messages = messagesForUnit(trace, unit);
    var html = '<div class="trace-thread"><ol class="trace-rounds">';
    messages.forEach(function (message) {
      var label = ROLE_LABELS[message.role] || 'Ask';
      var content = message.role === 'reaction' ? spotlightPushback(message.message) : escapeHtml(message.message).replace(/\n/g, '<br>');
      html += '<li class="trace-round trace-round-' + escapeAttr(message.role) + '">';
      html += '<div class="trace-round-head"><span class="trace-round-number">' + escapeHtml(message.id) + '</span><span>' + label + '</span></div>';
      html += '<div class="trace-round-text">' + content + '</div>';
      html += '</li>';
    });
    html += '</ol>' + threadActions(unit, messages) + '</div>';
    return html;
  }

  function assignUnits(trace, blocks) {
    var finalText = normalizeText(trace.finalOutput);
    var blockCursor = 0;
    var blockSpans = blocks.map(function (block) {
      var text = normalizeText(block.raw);
      var start = finalText.indexOf(text, blockCursor);
      if (start < 0) start = finalText.indexOf(text);
      if (start < 0) return { start: -1, end: -1 };
      blockCursor = start + text.length;
      return { start: start, end: start + text.length };
    });
    var unitCursor = 0;
    var unitSpans = trace.units.map(function (unit) {
      var text = normalizeText(unit.text);
      var start = finalText.indexOf(text, unitCursor);
      if (start < 0) start = finalText.indexOf(text);
      if (start < 0) return { start: -1, end: -1, unit: unit };
      unitCursor = start + text.length;
      return { start: start, end: start + text.length, unit: unit };
    });
    return blocks.map(function (block, index) {
      var span = blockSpans[index];
      var matches = unitSpans.filter(function (unitSpan) {
        return span.start >= 0 && unitSpan.start >= 0 && span.start < unitSpan.end && span.end > unitSpan.start;
      }).map(function (unitSpan) { return unitSpan.unit; });
      return { block: block, units: matches };
    });
  }

  function renderMarker(unit) {
    if (!unit) return '<span class="trace-marker trace-marker-none" aria-hidden="true"></span>';
    if (unit.type === 'human') return '<span class="trace-marker trace-marker-human" aria-hidden="true"></span>';
    var count = Math.max(1, unit.rounds.length || (unit.prompt ? 1 : 0) + (unit.reaction ? 1 : 0));
    if (count === 1) return '<span class="trace-marker trace-marker-single" aria-hidden="true"></span>';
    var ticks = '';
    for (var i = 0; i < count; i++) ticks += '<i></i>';
    return '<span class="trace-marker trace-marker-stacked" aria-hidden="true">' + ticks + '</span>';
  }

  function traceDocumentHtml(trace, assignments) {
    var lastByUnit = {};
    assignments.forEach(function (assignment, index) {
      assignment.units.forEach(function (unit) { lastByUnit[unit.uid] = index; });
    });
    return assignments.map(function (assignment, index) {
      var units = assignment.units;
      var refs = units.map(function (unit) { return unit.uid; }).join(' ');
      var primary = units.slice().sort(function (a, b) { return messagesForUnit(trace, b).length - messagesForUnit(trace, a).length; })[0];
      var type = units.length && units.every(function (unit) { return unit.type === 'human'; }) ? 'human' : 'assisted';
      var controls = units.length ? '<div class="trace-disclosures">' + units.map(function (unit) {
        return '<button class="trace-disclosure" type="button" data-unit-control="' + escapeAttr(unit.uid) + '" aria-expanded="false" aria-label="Show steering for ' + escapeAttr(unitSnippet(unit)) + '">' + renderMarker(unit) + '</button>';
      }).join('') + '</div>' : '';
      var threads = units.filter(function (unit) { return lastByUnit[unit.uid] === index; }).map(function (unit) {
        return '<span data-thread-home="' + escapeAttr(unit.uid) + '" hidden></span><div class="trace-inline-thread" id="inline-' + escapeAttr(unit.uid) + '" aria-hidden="true">' + threadHtml(trace, unit) + '</div>';
      }).join('');
      return '<div class="trace-piece trace-piece-' + type + '" id="piece-' + index + '"' + (refs ? ' data-unit-refs="' + escapeAttr(refs) + '" data-primary-unit="' + escapeAttr(primary.uid) + '"' : '') + '>' +
        controls + '<div class="trace-piece-body">' + assignment.block.html + '</div></div>' + threads;
    }).join('');
  }

  function timelineHtml(trace) {
    return '<section class="trace-timeline" aria-label="Conversation timeline">' +
      '<div class="trace-timeline-controls"><button data-step="-1" aria-label="Previous message">Prev</button><span id="trace-step-status">Message 1 of ' + trace.sessionMessages.length + '</span><button data-step="1" aria-label="Next message">Next</button><label><input type="checkbox" id="trace-pushbacks-only"> Pushbacks only</label></div>' +
      '<ol class="trace-message-list">' + trace.sessionMessages.map(function (message) {
        var shaped = unitsForMessage(trace, message);
        return '<li class="trace-message trace-message-' + escapeAttr(message.role) + '" id="timeline-' + escapeAttr(message.uid) + '" data-message="' + escapeAttr(message.uid) + '" data-role="' + escapeAttr(message.role) + '">' +
          '<div class="trace-round-head"><span class="trace-round-number">' + escapeHtml(message.id) + '</span><span>' + (ROLE_LABELS[message.role] || 'Ask') + '</span></div>' +
          '<div class="trace-round-text">' + (message.role === 'reaction' ? spotlightPushback(message.message) : escapeHtml(message.message).replace(/\n/g, '<br>')) + '</div>' +
          (shaped.length ? '<div class="trace-shaped-links">Shaped: ' + shaped.map(function (unit) { return '<a href="#" data-go-unit="' + escapeAttr(unit.uid) + '">' + escapeHtml(unitSnippet(unit)) + '</a>'; }).join(', ') + '</div>' : '<div class="trace-shaped-links">No paragraph link recorded</div>') +
          (shaped.length ? '<div class="trace-message-snippets"><div class="trace-message-snippets-label">In the finished piece</div>' + shaped.map(function (unit) { return '<a href="#" data-go-unit="' + escapeAttr(unit.uid) + '">' + escapeHtml(unitSnippet(unit, 90)) + '</a>'; }).join('') + '</div>' : '') +
          '<button class="trace-copy-link" data-copy-message="' + escapeAttr(message.uid) + '">Copy message link</button>' +
          '</li>';
      }).join('') + '</ol></section>';
  }

  function exportFooterHtml() {
    return '<footer class="trace-export" aria-label="Trace exports"><p class="trace-verbatim">Prompts are verbatim.</p><div class="trace-export-actions"><button class="trace-export-primary" data-export="link">Copy link</button><details class="trace-export-more"><summary>More options</summary><div><button data-export="clean">Copy clean text</button><button data-export="trace">Download .trace</button><button data-export="markdown">Copy as Markdown</button><button data-export="html">Download standalone HTML</button><button data-export="png">Share card PNG</button></div></details><span class="trace-export-status" aria-live="polite"></span></div></footer>';
  }

  function mount(container, trace, options) {
    options = options || {};
    var blocks = markdownBlocks(trace.finalOutput);
    var assignments = assignUnits(trace, blocks);
    var assisted = trace.units.filter(function (unit) { return unit.type !== 'human'; }).length;
    var human = trace.units.filter(function (unit) { return unit.type === 'human'; }).length;
    var total = assisted + human || 1;
    container.innerHTML = '<article class="trace-viewer" data-view="annotated">' +
      '<header class="trace-doc-header"><div class="trace-kicker">TRACE</div><h1>' + escapeHtml(trace.title || 'Untitled Trace') + '</h1>' +
      '<div class="trace-meta">' + [trace.date, trace.tool].filter(Boolean).map(escapeHtml).join(' · ') + '</div>' +
      '<div class="trace-summary">' + escapeHtml(summary(trace)) + '</div>' +
      '<div class="trace-composition" aria-label="Composition: ' + assisted + ' AI-assisted and ' + human + ' written by author"><span style="width:' + (assisted / total * 100) + '%"></span><i style="width:' + (human / total * 100) + '%"></i></div></header>' +
      '<div class="trace-toolbar"><div class="trace-segments" role="tablist" aria-label="Reader view"><button role="tab" data-view="clean" aria-selected="false">Clean</button><button role="tab" data-view="annotated" aria-selected="true">Annotated</button><button role="tab" data-view="timeline" aria-selected="false">Timeline</button></div><button class="trace-show-all" aria-pressed="false">Show all</button></div>' +
      '<div class="trace-content-layout">' + timelineHtml(trace) +
      '<div class="trace-reader-grid"><div class="trace-document">' + traceDocumentHtml(trace, assignments) + '</div><aside class="trace-margin" aria-live="polite"></aside></div></div>' +
      exportFooterHtml() + '</article>';

    var viewer = container.querySelector('.trace-viewer');
    var state = { view: 'annotated', open: null, anchor: null, all: false, step: 0, filtered: false };
    var compactQuery = window.matchMedia('(max-width: 1023px)');

    function unitByUid(uid) { return trace.units.filter(function (unit) { return unit.uid === uid; })[0]; }
    function disableDisclosures(value) {
      viewer.querySelectorAll('.trace-disclosure').forEach(function (control) { control.disabled = value; });
    }
    function setView(view) {
      state.view = view;
      viewer.dataset.view = view;
      if (view !== 'annotated') {
        closeUnit();
        state.all = false;
        disableDisclosures(false);
        viewer.querySelector('.trace-show-all').setAttribute('aria-pressed', 'false');
        viewer.querySelector('.trace-show-all').textContent = 'Show all';
      }
      viewer.querySelectorAll('[data-view]').forEach(function (button) {
        if (button.getAttribute('role') === 'tab') button.setAttribute('aria-selected', String(button.dataset.view === view));
      });
      if (view === 'timeline') stepTo(state.step, false);
    }

    function closeUnit() {
      viewer.querySelectorAll('.trace-disclosure').forEach(function (control) { control.setAttribute('aria-expanded', 'false'); });
      viewer.querySelectorAll('.trace-piece').forEach(function (piece) { piece.classList.remove('unit-open'); });
      viewer.querySelectorAll('.trace-inline-thread').forEach(function (thread) { thread.classList.remove('open'); thread.setAttribute('aria-hidden', 'true'); });
      viewer.querySelectorAll('[data-thread-home]').forEach(function (home) {
        var thread = viewer.querySelector('#inline-' + cssEscape(home.dataset.threadHome));
        if (thread) home.insertAdjacentElement('afterend', thread);
      });
      viewer.querySelector('.trace-margin').innerHTML = '';
      viewer.querySelector('.trace-margin').style.paddingTop = '0px';
      state.open = null;
      state.anchor = null;
    }

    function openUnit(uid, scroll, forceInline, anchorPiece) {
      var unit = unitByUid(uid);
      var piece = anchorPiece && anchorPiece.matches('[data-unit-refs~="' + cssEscape(uid) + '"]') ? anchorPiece : null;
      var control = piece ? piece.querySelector('[data-unit-control="' + cssEscape(uid) + '"]') : viewer.querySelector('[data-unit-control="' + cssEscape(uid) + '"]');
      if (!piece) piece = control ? control.closest('.trace-piece') : null;
      if (!unit || !piece || !control) return;
      if (!state.all) closeUnit();
      if (state.all) viewer.querySelectorAll('[data-unit-control="' + cssEscape(uid) + '"]').forEach(function (relatedControl) { relatedControl.setAttribute('aria-expanded', 'true'); });
      else control.setAttribute('aria-expanded', 'true');
      viewer.querySelectorAll('[data-unit-refs~="' + cssEscape(uid) + '"]').forEach(function (relatedPiece) { relatedPiece.classList.add('unit-open'); });
      state.open = uid;
      state.anchor = piece.id;
      var inline = viewer.querySelector('#inline-' + cssEscape(uid));
      var useInline = forceInline || state.all || compactQuery.matches;
      if (useInline) {
        if (compactQuery.matches && !state.all) piece.insertAdjacentElement('afterend', inline);
        inline.classList.add('open'); inline.setAttribute('aria-hidden', 'false');
        if (compactQuery.matches && inline.getBoundingClientRect().top > window.innerHeight - 80) {
          inline.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
        }
      } else {
        var margin = viewer.querySelector('.trace-margin');
        margin.innerHTML = threadHtml(trace, unit);
        margin.style.paddingTop = Math.max(0, piece.offsetTop - viewer.querySelector('.trace-document').offsetTop) + 'px';
      }
      if (scroll) piece.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    }

    function toggleUnit(uid, piece) {
      if (state.open === uid && state.anchor === (piece && piece.id) && !state.all) closeUnit();
      else openUnit(uid, false, false, piece);
    }

    function showAll() {
      state.all = !state.all;
      disableDisclosures(state.all);
      viewer.querySelector('.trace-show-all').setAttribute('aria-pressed', String(state.all));
      viewer.querySelector('.trace-show-all').textContent = state.all ? 'Collapse all' : 'Show all';
      closeUnit();
      if (state.all) trace.units.forEach(function (unit) { openUnit(unit.uid, false, true); });
    }

    function visibleMessages() {
      return trace.sessionMessages.filter(function (message) { return !state.filtered || message.role === 'reaction'; });
    }

    function stepTo(index, scroll, instant) {
      var messages = visibleMessages();
      if (!messages.length) return;
      state.step = Math.max(0, Math.min(index, messages.length - 1));
      var message = messages[state.step];
      viewer.querySelectorAll('.trace-message').forEach(function (item) { item.classList.toggle('active', item.dataset.message === message.uid); });
      viewer.querySelectorAll('.trace-piece').forEach(function (piece) { piece.classList.remove('trace-shaped'); });
      var shapedPieces = [];
      unitsForMessage(trace, message).forEach(function (unit) {
        viewer.querySelectorAll('[data-unit-refs~="' + cssEscape(unit.uid) + '"]').forEach(function (piece) { piece.classList.add('trace-shaped'); });
      });
      shapedPieces = Array.prototype.slice.call(viewer.querySelectorAll('.trace-piece.trace-shaped'));
      var status = viewer.querySelector('#trace-step-status');
      if (status) status.textContent = 'Message ' + (state.step + 1) + ' of ' + messages.length;
      if (scroll) {
        var item = viewer.querySelector('[data-message="' + cssEscape(message.uid) + '"]');
        if (compactQuery.matches) {
          if (item) item.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
        } else {
          var timeline = viewer.querySelector('.trace-timeline');
          var controls = viewer.querySelector('.trace-timeline-controls');
          var passagePane = viewer.querySelector('.trace-reader-grid');
          var behavior = instant ? 'instant' : reducedMotion() ? 'auto' : 'smooth';
          if (item && timeline) {
            var timelineRect = timeline.getBoundingClientRect();
            var itemRect = item.getBoundingClientRect();
            var controlsRect = controls ? controls.getBoundingClientRect() : timelineRect;
            var controlsHeight = controls ? controls.offsetHeight : 0;
            var targetTop = timeline.scrollTop + itemRect.top - timelineRect.top - controlsHeight - 12;
            var clampedTop = Math.max(0, Math.min(targetTop, timeline.scrollHeight - timeline.clientHeight));
            var projectedTop = itemRect.top - (clampedTop - timeline.scrollTop);
            var projectedBottom = projectedTop + itemRect.height;
            var controlsVisible = controlsRect.bottom > 0 && controlsRect.top < window.innerHeight;
            var passageVisible = true;
            if (shapedPieces[0] && passagePane) {
              var currentPassageRect = shapedPieces[0].getBoundingClientRect();
              var currentPaneRect = passagePane.getBoundingClientRect();
              var targetPassageTop = passagePane.scrollTop + currentPassageRect.top - currentPaneRect.top - Math.max(0, (passagePane.clientHeight - currentPassageRect.height) / 2);
              var clampedPassageTop = Math.max(0, Math.min(targetPassageTop, passagePane.scrollHeight - passagePane.clientHeight));
              var projectedPassageTop = currentPassageRect.top - (clampedPassageTop - passagePane.scrollTop);
              var projectedPassageBottom = projectedPassageTop + currentPassageRect.height;
              if (currentPassageRect.height > passagePane.clientHeight) passageVisible = currentPaneRect.top >= 0 && currentPaneRect.bottom <= window.innerHeight;
              else passageVisible = projectedPassageTop >= 0 && projectedPassageBottom <= window.innerHeight;
            }
            if (instant || !controlsVisible || projectedTop < controlsRect.bottom - 1 || projectedBottom > window.innerHeight || !passageVisible) {
              viewer.querySelector('.trace-content-layout').scrollIntoView({ behavior: behavior, block: 'start' });
            }
          }
          if (item && timeline) {
            var top = timeline.scrollTop + item.getBoundingClientRect().top - timeline.getBoundingClientRect().top - (controls ? controls.offsetHeight : 0) - 12;
            timeline.scrollTo({ top: Math.max(0, top), behavior: behavior });
          }
          if (shapedPieces[0] && passagePane) {
            var passageRect = shapedPieces[0].getBoundingClientRect();
            var paneRect = passagePane.getBoundingClientRect();
            var passageTop = passagePane.scrollTop + passageRect.top - paneRect.top - Math.max(0, (passagePane.clientHeight - passageRect.height) / 2);
            passagePane.scrollTo({ top: Math.max(0, passageTop), behavior: behavior });
          }
        }
      }
    }

    viewer.addEventListener('click', function (event) {
      var viewButton = event.target.closest('[role="tab"][data-view]');
      if (viewButton) return setView(viewButton.dataset.view);
      if (event.target.closest('.trace-show-all')) return showAll();
      var disclosure = event.target.closest('[data-unit-control]');
      if (disclosure) return toggleUnit(disclosure.dataset.unitControl, disclosure.closest('.trace-piece'));
      var stepButton = event.target.closest('[data-step]');
      if (stepButton) return stepTo(state.step + Number(stepButton.dataset.step), true);
      var unitLink = event.target.closest('[data-go-unit]');
      if (unitLink) { event.preventDefault(); setView('annotated'); openUnit(unitLink.dataset.goUnit, true, false); return; }
      var messageLink = event.target.closest('[data-go-message]');
      if (messageLink) {
        event.preventDefault(); setView('timeline');
        var targetMessage = trace.sessionMessages.filter(function (message) { return message.uid === messageLink.dataset.goMessage; })[0];
        if (state.filtered && targetMessage && targetMessage.role !== 'reaction') setPushbackFilter(false);
        var list = visibleMessages();
        var index = list.findIndex(function (message) { return message.uid === messageLink.dataset.goMessage; });
        stepTo(index < 0 ? 0 : index, true); return;
      }
      var copyUnit = event.target.closest('[data-copy-unit]');
      if (copyUnit) return copyDeepLink('p', copyUnit.dataset.copyUnit, viewer, options.baseUrl);
      var copyMessage = event.target.closest('[data-copy-message]');
      if (copyMessage) return copyDeepLink('m', copyMessage.dataset.copyMessage, viewer, options.baseUrl);
      var exportButton = event.target.closest('[data-export]');
      if (exportButton) return handleExport(exportButton.dataset.export, trace, state, viewer, options.baseUrl);
      var piece = event.target.closest('.trace-piece[data-primary-unit]');
      if (piece && state.view === 'annotated' && !event.target.closest('a, button, input, textarea, select, summary, label')) {
        var selection = window.getSelection && window.getSelection();
        var selectingPiece = selection && String(selection).trim() && (piece.contains(selection.anchorNode) || piece.contains(selection.focusNode));
        if (!selectingPiece) toggleUnit(piece.dataset.primaryUnit, piece);
      }
    });

    var filter = viewer.querySelector('#trace-pushbacks-only');
    function setPushbackFilter(value) {
      state.filtered = value;
      filter.checked = value;
      viewer.querySelectorAll('.trace-message').forEach(function (message) { message.hidden = state.filtered && message.dataset.role !== 'reaction'; });
      stepTo(0, false);
    }
    filter.addEventListener('change', function () { setPushbackFilter(filter.checked); });

    function keyboard(event) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
      if (event.key === 'j' || event.key === 'ArrowRight') { if (state.view === 'timeline') { event.preventDefault(); stepTo(state.step + 1, true); } }
      if (event.key === 'k' || event.key === 'ArrowLeft') { if (state.view === 'timeline') { event.preventDefault(); stepTo(state.step - 1, true); } }
      if (event.key.toLowerCase() === 'a' && state.view === 'annotated' && !/BUTTON|A/.test(document.activeElement.tagName)) { event.preventDefault(); showAll(); }
    }
    document.addEventListener('keydown', keyboard);

    function syncThreadPlacement() {
      if (state.view === 'annotated' && state.open && !state.all) openUnit(state.open, false, compactQuery.matches, viewer.querySelector('#' + cssEscape(state.anchor)));
    }
    if (compactQuery.addEventListener) compactQuery.addEventListener('change', syncThreadPlacement);
    else compactQuery.addListener(syncThreadPlacement);

    var deep = deepLinkParams();
    if (deep.p) { setView('annotated'); openUnit(deep.p, true, false); var deepControl = viewer.querySelector('[data-unit-control="' + cssEscape(deep.p) + '"]'); flash(deepControl && deepControl.closest('.trace-piece')); }
    else if (deep.m) {
      setView('timeline');
      var messageIndex = visibleMessages().findIndex(function (message) { return message.uid === deep.m; });
      stepTo(messageIndex < 0 ? 0 : messageIndex, true, true);
      flash(viewer.querySelector('[data-message="' + cssEscape(deep.m) + '"]'));
    } else if (options.preopen) {
      openUnit(options.preopen, false, false);
    } else if (window.matchMedia('(min-width: 1024px)').matches) {
      var most = trace.units.filter(function (unit) { return unit.type !== 'human'; }).sort(function (a, b) { return messagesForUnit(trace, b).length - messagesForUnit(trace, a).length; })[0];
      if (most) openUnit(most.uid, false, false);
    } else {
      var firstControl = viewer.querySelector('.trace-disclosure');
      var first = firstControl && firstControl.closest('.trace-piece');
      if (first) {
        var cue = document.createElement('div'); cue.className = 'trace-mobile-cue'; cue.textContent = 'Tap a marked paragraph to see how it was shaped.';
        first.insertAdjacentElement('afterend', cue);
      }
    }
    return { destroy: function () {
      document.removeEventListener('keydown', keyboard);
      if (compactQuery.removeEventListener) compactQuery.removeEventListener('change', syncThreadPlacement);
      else compactQuery.removeListener(syncThreadPlacement);
    }, setView: setView, openUnit: openUnit };
  }

  function cssEscape(value) {
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  function reducedMotion() {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function flash(element) {
    if (!element) return;
    element.classList.add('trace-flash');
    setTimeout(function () { element.classList.remove('trace-flash'); }, 1800);
  }

  function deepLinkParams() {
    if (typeof location === 'undefined') return {};
    var query = new URLSearchParams(location.search);
    var hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    return { p: query.get('p') || hash.get('p'), m: query.get('m') || hash.get('m') };
  }

  function deepUrl(kind, value, baseUrl) {
    var url = new URL(baseUrl || location.href);
    if (url.hash.indexOf('#trace=') === 0 || url.hash.indexOf('#gist=') === 0) {
      var params = new URLSearchParams(url.hash.slice(1));
      params.delete('p'); params.delete('m'); params.set(kind, value);
      url.hash = params.toString();
    } else {
      url.searchParams.delete('p'); url.searchParams.delete('m'); url.searchParams.set(kind, value);
      url.hash = '';
    }
    return url.toString();
  }

  function copyText(text, fallbackElement) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text, fallbackElement); });
    }
    return Promise.resolve(legacyCopy(text, fallbackElement));
  }

  function legacyCopy(text, fallbackElement) {
    var area = document.createElement('textarea');
    area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.appendChild(area); area.select();
    var copied = false;
    try { copied = document.execCommand('copy'); } catch (_) { copied = false; }
    area.remove();
    if (!copied && fallbackElement && typeof fallbackElement.select === 'function') fallbackElement.select();
    return copied;
  }

  function copyDeepLink(kind, value, viewer, baseUrl) {
    copyText(deepUrl(kind, value, baseUrl)).then(function () { status(viewer, kind === 'm' ? 'Message link copied.' : 'Passage link copied.'); });
  }

  function status(viewer, message) {
    var element = viewer.querySelector('.trace-export-status');
    if (!element) return;
    element.textContent = message;
    setTimeout(function () { element.textContent = ''; }, 1800);
  }

  function download(name, type, content) {
    var link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([content], { type: type }));
    link.download = name;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
  }

  function slug(value) {
    return String(value || 'trace').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trace';
  }

  function markdownLiteral(value) {
    return String(value || '').split('\n').map(function (line) { return '    ' + line; }).join('\n');
  }

  function escapeMarkdownHtml(value) {
    var lines = String(value || '').split('\n');
    var fence = null;
    var inlineLength = 0;
    function escapeText(text) { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
    function containerInfo(line) {
      var prefix = line.match(/^(?: {0,3}> ?)*/)[0];
      return { prefix: prefix, quoteDepth: (prefix.match(/>/g) || []).length, content: line.slice(prefix.length) };
    }
    function markdownFence(line) {
      var info = containerInfo(line);
      var match = info.content.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (!match || (match[1].charAt(0) === '`' && match[2].indexOf('`') >= 0)) return null;
      return { character: match[1].charAt(0), length: match[1].length, suffix: match[2], quoteDepth: info.quoteDepth };
    }
    function hasFenceClose(lineIndex, opening) {
      for (var index = lineIndex + 1; index < lines.length; index++) {
        if (opening.quoteDepth && containerInfo(lines[index]).quoteDepth < opening.quoteDepth) return false;
        var candidate = markdownFence(lines[index]);
        if (candidate && candidate.character === opening.character && candidate.length >= opening.length &&
            candidate.quoteDepth === opening.quoteDepth && !candidate.suffix.trim()) return true;
      }
      return false;
    }
    function looksLikeFence(content) {
      return /^ {0,3}(?:`{3,}|~{3,})/.test(content);
    }
    function startsHtmlBlock(content) {
      return /^ {0,3}(?:<!--|<\?|<![A-Z]|<!\[CDATA\[|<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul|script|style|pre)(?:\s|\/?>|$))/i.test(content);
    }
    function startsParagraphBlock(content) {
      return !content.trim() || looksLikeFence(content) || /^ {0,3}#{1,6}(?:\s|$)/.test(content) ||
        /^ {0,3}(?:[-+*]|\d+[.)])\s+/.test(content) || /^ {4}/.test(content) ||
        /^ {0,3}(?:(?:[-*_]\s*){3,}$|(?:=+|-+)\s*$)/.test(content) || startsHtmlBlock(content);
    }
    function escapedBacktick(line, position) {
      var slashes = 0;
      for (var index = position - 1; index >= 0 && line.charAt(index) === '\\'; index--) slashes++;
      return slashes % 2 === 1;
    }
    function hasInlineClose(lineIndex, position, length) {
      var openingInfo = containerInfo(lines[lineIndex]);
      var sameLineOnly = startsParagraphBlock(openingInfo.content) || looksLikeFence(openingInfo.content);
      for (var index = lineIndex; index < lines.length; index++) {
        if (index > lineIndex) {
          var info = containerInfo(lines[index]);
          if (sameLineOnly || info.quoteDepth !== openingInfo.quoteDepth || startsParagraphBlock(info.content)) return false;
        }
        var ticks = /`+/g;
        ticks.lastIndex = index === lineIndex ? position : 0;
        var candidate;
        while ((candidate = ticks.exec(lines[index]))) {
          if (candidate[0].length === length) return true;
        }
      }
      return false;
    }
    return lines.map(function (line, lineIndex) {
      var fenceMatch = markdownFence(line);
      if (fence) {
        if (fenceMatch && fence.character === fenceMatch.character && fenceMatch.length >= fence.length &&
            fence.quoteDepth === fenceMatch.quoteDepth && !fenceMatch.suffix.trim()) fence = null;
        return line;
      }
      if (!inlineLength && fenceMatch && hasFenceClose(lineIndex, fenceMatch)) {
        fence = { character: fenceMatch.character, length: fenceMatch.length, quoteDepth: fenceMatch.quoteDepth };
        return line;
      }
      var result = '';
      var cursor = 0;
      var match;
      var ticks = /`+/g;
      while ((match = ticks.exec(line))) {
        result += inlineLength ? line.slice(cursor, match.index) : escapeText(line.slice(cursor, match.index));
        result += match[0];
        if (!inlineLength && !escapedBacktick(line, match.index) && hasInlineClose(lineIndex, match.index + match[0].length, match[0].length)) inlineLength = match[0].length;
        else if (match[0].length === inlineLength) inlineLength = 0;
        cursor = match.index + match[0].length;
      }
      result += inlineLength ? line.slice(cursor) : escapeText(line.slice(cursor));
      return result;
    }).join('\n');
  }

  function markdownExport(trace) {
    var result = escapeMarkdownHtml(trace.finalOutput) + '\n\n---\n\n## How this was shaped\n';
    trace.units.forEach(function (unit) {
      result += '\n<details>\n<summary>' + (unit.type === 'human' ? 'Written by author' : 'Prompts for ' + escapeHtml(unitSnippet(unit))) + '</summary>\n\n';
      if (unit.type === 'human') result += 'Written directly by the author.\n';
      else messagesForUnit(trace, unit).forEach(function (message) { result += '**' + (ROLE_LABELS[message.role] || 'Ask') + ' ' + message.id + ':**\n\n' + markdownLiteral(message.message) + '\n\n'; });
      result += '</details>\n';
    });
    return result;
  }

  function standaloneHtml(trace) {
    var title = escapeHtml(trace.title || 'Trace');
    var disclosures = trace.units.map(function (unit) {
      return '<details><summary>' + (unit.type === 'human' ? 'Written by author' : 'Prompts for ' + escapeHtml(unitSnippet(unit))) + '</summary>' + threadHtml(trace, unit) + '</details>';
    }).join('');
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title><meta property="og:title" content="' + escapeAttr(trace.title || 'Trace') + '"><meta property="og:description" content="' + escapeAttr(portableSummary(trace)) + '"><style>body{margin:0;background:#f5f0e8;color:#241f19;font:18px/1.7 Georgia,serif}.page{max-width:760px;margin:auto;padding:56px 24px}h1{font-weight:400}.meta,summary,.trace-thread{font-family:Arial,sans-serif}.meta{color:#665c50;font-size:14px}.text{white-space:pre-wrap;margin:44px 0}.text a{color:inherit}.trace-thread{background:#fffaf2;padding:18px;margin:12px 0;font-size:15px}.trace-rounds{list-style:none;padding:0}.trace-round{border-left:2px solid #d59a54;padding:0 0 18px 16px}.trace-round-head{font-weight:700}.trace-round-text{white-space:pre-wrap}details{margin:12px 0}button,.trace-copy-link,.trace-thread-link,.trace-thread-actions{display:none}</style></head><body><main class="page"><div>TRACE</div><h1>' + title + '</h1><div class="meta">' + escapeHtml(portableSummary(trace)) + '</div><article class="text">' + markdownBlocks(trace.finalOutput).map(function (block) { return block.html; }).join('') + '</article><section><h2>How this was shaped</h2>' + disclosures + '</section></main></body></html>';
  }

  function shareCard(trace) {
    var canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 630;
    var context = canvas.getContext('2d');
    context.fillStyle = '#f5f0e8'; context.fillRect(0, 0, 1200, 630);
    context.fillStyle = '#241f19'; context.font = '600 21px Arial'; context.fillText('TRACE', 72, 58);
    context.fillStyle = '#665c50'; context.font = '18px Arial'; context.textAlign = 'right'; context.fillText('dvelton.github.io/trace', 1128, 58); context.textAlign = 'left';
    context.fillStyle = '#241f19'; context.font = '40px Georgia';
    var titleLines = wrapCanvas(context, trace.title || 'Untitled Trace', 72, 116, 1056, 48, 2);
    var titleBottom = 116 + Math.max(0, titleLines - 1) * 48;
    context.fillStyle = '#665c50'; context.font = '20px Arial'; wrapCanvas(context, portableSummary(trace), 72, titleBottom + 42, 1056, 24, 1);
    var units = trace.units.filter(function (unit) { return unit.type !== 'human'; });
    var unit = units.sort(function (a, b) { return messagesForUnit(trace, b).length - messagesForUnit(trace, a).length; })[0] || trace.units[0];
    var panelTop = titleBottom + 72;
    context.fillStyle = '#fffaf2'; context.fillRect(60, panelTop, 1080, 630 - panelTop - 48);
    context.fillStyle = '#765f48'; context.font = '600 15px Arial'; context.fillText(unit && unit.type === 'human' ? 'WRITTEN BY AUTHOR' : 'MOST STEERED PASSAGE', 84, panelTop + 35);
    context.fillStyle = '#241f19'; context.font = '27px Georgia';
    var body = unit ? unit.text : trace.finalOutput.split(/\n\n+/)[0];
    wrapCanvas(context, body, 84, panelTop + 82, 1032, 36, 3);
    var messages = unit ? messagesForUnit(trace, unit) : [];
    var pushbacks = messages.filter(function (message) { return message.role === 'reaction'; }).slice(0, 2);
    if (!pushbacks.length && messages[0]) pushbacks = [messages[0]];
    var promptY = panelTop + 206;
    pushbacks.forEach(function (message, index) {
      var y = promptY + index * 72;
      context.fillStyle = message.role === 'reaction' ? '#9a4f38' : '#765f48';
      context.font = '600 16px Arial';
      context.fillText((ROLE_LABELS[message.role] || 'Ask') + ' ' + message.id, 84, y);
      context.font = '18px Arial';
      drawCanvasTokens(context, pushbackCanvasTokens(message.message, message.role === 'reaction'), 178, y, 925, 25, 2);
    });
    context.fillStyle = '#665c50'; context.font = '17px Arial'; context.fillText('Read the finished piece and the prompts that shaped it.', 72, 604);
    return new Promise(function (resolve) { canvas.toBlob(resolve, 'image/png'); });
  }

  function wrapCanvas(context, text, x, y, width, lineHeight, maxLines) {
    var words = String(text || '').replace(/\s+/g, ' ').split(' '), line = '', lines = [];
    words.forEach(function (word) {
      word = fitCanvasToken(context, word, width);
      var test = line ? line + ' ' + word : word;
      if (context.measureText(test).width > width && line) { lines.push(line); line = word; } else line = test;
    });
    if (line) lines.push(line);
    lines.slice(0, maxLines).forEach(function (item, index) {
      if (index === maxLines - 1 && lines.length > maxLines) item = truncateCanvasText(context, /\.\.\.$/.test(item) ? item : item + '...', width);
      context.fillText(item, x, y + index * lineHeight);
    });
    return Math.min(lines.length, maxLines);
  }

  function pushbackCanvasTokens(text, highlightRejected) {
    var holder = document.createElement('div');
    if (highlightRejected) holder.innerHTML = spotlightPushback(text).replace(/<br\s*\/?>/gi, ' ');
    else holder.textContent = String(text || '').replace(/\s+/g, ' ');
    var tokens = [];
    function walk(node, rejected) {
      if (node.nodeType === 3) {
        String(node.nodeValue || '').trim().split(/\s+/).filter(Boolean).forEach(function (word) { tokens.push({ text: word, rejected: rejected }); });
        return;
      }
      Array.prototype.forEach.call(node.childNodes, function (child) { walk(child, rejected || node.nodeName === 'DEL'); });
    }
    walk(holder, false);
    return tokens;
  }

  function drawCanvasTokens(context, tokens, x, y, width, lineHeight, maxLines) {
    var cursorX = x;
    var line = 0;
    var index = 0;
    var truncated = false;
    for (; index < tokens.length; index++) {
      var token = tokens[index];
      var tokenText = token.text;
      var word = tokenText + ' ';
      var wordWidth = context.measureText(word).width;
      if (wordWidth > width) {
        if (cursorX > x) {
          if (line === maxLines - 1) { truncated = true; break; }
          line += 1; cursorX = x;
        }
        tokenText = fitCanvasToken(context, tokenText, width);
        word = tokenText + ' ';
        wordWidth = context.measureText(word).width;
      }
      if (cursorX > x && cursorX + wordWidth > x + width) {
        if (line === maxLines - 1) { truncated = true; break; }
        line += 1; cursorX = x;
      }
      context.fillStyle = token.rejected ? '#8a402f' : '#3d352d';
      context.fillText(word, cursorX, y + line * lineHeight);
      if (token.rejected) {
        context.strokeStyle = '#8a402f'; context.lineWidth = 1;
        context.beginPath(); context.moveTo(cursorX, y + line * lineHeight - 6); context.lineTo(cursorX + wordWidth - context.measureText(' ').width, y + line * lineHeight - 6); context.stroke();
      }
      cursorX += wordWidth;
    }
    if (truncated || index < tokens.length) {
      context.fillStyle = '#3d352d';
      context.fillText('...', Math.min(cursorX, x + width - context.measureText('...').width), y + line * lineHeight);
    }
  }

  function fitCanvasToken(context, text, width) {
    return truncateCanvasText(context, text, width, true);
  }

  function truncateCanvasText(context, text, width, includeSpace) {
    var suffix = '...';
    var spacing = includeSpace ? ' ' : '';
    if (context.measureText(text + spacing).width <= width) return text;
    var source = text.slice(-suffix.length) === suffix ? text.slice(0, -suffix.length) : text;
    var low = 0;
    var high = source.length;
    while (low < high) {
      var middle = Math.ceil((low + high) / 2);
      if (context.measureText(source.slice(0, middle) + suffix + spacing).width <= width) low = middle;
      else high = middle - 1;
    }
    return source.slice(0, low) + suffix;
  }

  function handleExport(kind, trace, state, viewer, baseUrl) {
    var name = slug(trace.title);
    if (kind === 'clean') copyText(trace.finalOutput).then(function () { status(viewer, 'Clean text copied.'); });
    if (kind === 'trace') { download(name + '.trace', 'text/plain;charset=utf-8', serializeTrace(trace)); status(viewer, '.trace downloaded.'); }
    if (kind === 'markdown') copyText(markdownExport(trace)).then(function () { status(viewer, 'Markdown copied.'); });
    if (kind === 'html') { download(name + '.html', 'text/html;charset=utf-8', standaloneHtml(trace)); status(viewer, 'HTML downloaded.'); }
    if (kind === 'link') copyText(baseUrl || location.href).then(function () { status(viewer, 'Link copied.'); });
    if (kind === 'png') shareCard(trace).then(function (blob) {
      var link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = name + '-share-card.png'; link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000); status(viewer, 'Share card downloaded.');
    });
  }

  async function loadFromLocation() {
    var params = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (params.has('trace')) return { text: await decompressTrace(params.get('trace')), source: 'link' };
    if (params.has('gist')) {
      var id = params.get('gist').replace(/[^a-f0-9]/gi, '');
      if (!id) throw new Error('The Gist id is not valid.');
      var response = await fetch('https://api.github.com/gists/' + id, { headers: { Accept: 'application/vnd.github+json' } });
      if (!response.ok) throw new Error('The Gist could not be loaded. Check that it is public and the id is correct.');
      var gist = await response.json();
      var names = Object.keys(gist.files || {}).filter(function (name) { return /\.(trace|txt)$/i.test(name); });
      if (!names.length) throw new Error('The Gist needs a .trace or .txt file.');
      var file = gist.files[names[0]];
      if (file.truncated) {
        if (!file.raw_url) throw new Error('The Gist file is truncated and has no full-file URL.');
        var rawResponse = await fetch(file.raw_url);
        if (!rawResponse.ok) throw new Error('The full Gist file could not be loaded.');
        return { text: await rawResponse.text(), source: 'gist' };
      }
      return { text: file.content, source: 'gist' };
    }
    return null;
  }

  return {
    parseTrace: parseTrace,
    validateTrace: validateTrace,
    serializeTrace: serializeTrace,
    compressTrace: compressTrace,
    decompressTrace: decompressTrace,
    escapeHtml: escapeHtml,
    escapeAttr: escapeAttr,
    markdownBlocks: markdownBlocks,
    assignUnits: assignUnits,
    messagesForUnit: messagesForUnit,
    spotlightPushback: spotlightPushback,
    markdownExport: markdownExport,
    standaloneHtml: standaloneHtml,
    summary: summary,
    unitSnippet: unitSnippet,
    shareCard: shareCard,
    mount: mount,
    copyText: copyText,
    loadFromLocation: loadFromLocation
  };
});
