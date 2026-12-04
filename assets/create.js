(function () {
  'use strict';

  var input = document.getElementById('trace-input');
  var error = document.getElementById('creator-error');
  var review = document.getElementById('review');
  var share = document.getElementById('share-result');
  var generateButton = document.getElementById('generate-link');
  var trace = null;
  var focusedEditable = null;
  var previewInstance = null;
  var reviewVersion = 0;
  var redactions = [];

  function showError(message) {
    error.hidden = false;
    error.textContent = message;
  }

  function clearError() { error.hidden = true; error.textContent = ''; }

  function invalidateShare() {
    reviewVersion += 1;
    share.classList.remove('open');
    document.getElementById('share-url').value = '';
    if (previewInstance) { previewInstance.destroy(); previewInstance = null; }
    document.getElementById('creator-preview').innerHTML = '';
  }

  function setGenerateEnabled(enabled) {
    generateButton.disabled = !enabled;
  }

  function normalizedText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function growFinalOutput() {
    var area = document.getElementById('edit-final-output');
    area.style.height = 'auto';
    area.style.height = Math.max(260, area.scrollHeight + 2) + 'px';
  }

  function updateHumanMatchNotes() {
    var paragraphs = Trace.markdownBlocks(document.getElementById('edit-final-output').value).filter(function (block) { return block.kind === 'p'; }).map(function (block) { return normalizedText(block.raw); }).filter(Boolean);
    document.querySelectorAll('[data-human-index]').forEach(function (item) {
      var addition = normalizedText(item.querySelector('textarea').value);
      item.querySelector('.review-match-note').hidden = !addition || paragraphs.indexOf(addition) < 0;
    });
  }

  function brokenLinkHtml(gist) {
    return gist ? '<p>This Gist could not be loaded as a Trace. Check that it is public and contains a .trace or .txt file.</p><p><a href="../create/">Create a Trace</a> · <a href="../examples/">Examples</a></p>' : '<p>This link looks incomplete. It may have been cut off when it was shared.</p><p><a href="../create/">Create a Trace</a> · <a href="../examples/">Examples</a></p>';
  }

  async function copyPrompt() {
    var response = await fetch('../assets/closing-prompt.txt');
    await Trace.copyText(await response.text());
    document.getElementById('copy-prompt').textContent = 'Closing prompt copied';
    setTimeout(function () { document.getElementById('copy-prompt').textContent = 'Copy closing prompt'; }, 1600);
  }

  async function loadSample() {
    var response = await fetch('../examples/data/the-update.trace');
    input.value = await response.text();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  }

  function parseForReview() {
    clearError();
    try {
      var parsed = Trace.parseTrace(input.value);
      if (!parsed.finalOutput || !parsed.units.length) throw new Error('A Trace needs FINAL OUTPUT and UNIT RECORD sections. Paste the complete output from the AI.');
      trace = parsed;
      redactions = [];
      invalidateShare();
      renderReview();
      review.classList.add('open');
      share.classList.remove('open');
      setGenerateEnabled(true);
      growFinalOutput();
      review.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } catch (reason) {
      trace = null;
      invalidateShare();
      review.classList.remove('open');
      setGenerateEnabled(false);
      showError(reason.message || 'This Trace could not be parsed.');
    }
  }

  function renderReview() {
    document.getElementById('review-summary').innerHTML =
      '<div><strong>' + trace.sessionMessages.length + '</strong> messages</div>' +
      '<div><strong>' + trace.units.length + '</strong> paragraphs</div>' +
      '<div><strong>' + trace.warnings.length + '</strong> warnings</div>';
    document.getElementById('edit-title').value = trace.title;
    document.getElementById('edit-date').value = trace.date;
    document.getElementById('edit-tool').value = trace.tool;
    document.getElementById('edit-final-output').value = trace.finalOutput;
    document.getElementById('review-warnings').innerHTML = trace.warnings.length ? '<ul>' + trace.warnings.map(function (warning) { return '<li>' + Trace.escapeHtml(warning) + '</li>'; }).join('') + '</ul>' : 'No parser warnings.';
    document.getElementById('redaction-warning').hidden = true;
    var humanList = document.getElementById('human-editor');
    humanList.innerHTML = trace.humanAdditions.length ? trace.humanAdditions.map(function (addition, index) {
      return '<div class="review-item" data-human-index="' + index + '"><label>Human addition ' + (index + 1) + '<textarea class="review-redactable">' + Trace.escapeHtml(addition) + '</textarea></label><p class="review-match-note" hidden>This also appears as a paragraph in the final output.</p></div>';
    }).join('') : '<p class="creator-intro">No human additions were recorded.</p>';
    var list = document.getElementById('message-editor');
    list.innerHTML = trace.sessionMessages.map(function (message) {
      return '<div class="review-message" data-uid="' + Trace.escapeAttr(message.uid) + '"><div class="review-message-head"><span>Message ' + Trace.escapeHtml(message.id) + '</span><select aria-label="Role for message ' + Trace.escapeHtml(message.id) + '"><option value="prompt"' + (message.role === 'prompt' ? ' selected' : '') + '>Ask</option><option value="reaction"' + (message.role === 'reaction' ? ' selected' : '') + '>Pushback</option><option value="edit"' + (message.role === 'edit' ? ' selected' : '') + '>Edit</option></select><button type="button" data-delete>Delete</button></div><textarea class="review-redactable" aria-label="Message ' + Trace.escapeHtml(message.id) + '">' + Trace.escapeHtml(message.message) + '</textarea></div>';
    }).join('');
    document.getElementById('unit-editor').innerHTML = trace.units.map(function (unit) {
      var legacy = '';
      if (unit.prompt != null) legacy += '<label>Legacy prompt<textarea class="review-redactable" data-unit-prompt>' + Trace.escapeHtml(unit.prompt) + '</textarea></label>';
      if (unit.reaction != null) legacy += '<label>Legacy reaction<textarea class="review-redactable" data-unit-reaction>' + Trace.escapeHtml(unit.reaction) + '</textarea></label>';
      return '<div class="review-item" data-unit-uid="' + Trace.escapeAttr(unit.uid) + '"><div class="review-item-grid"><label>Paragraph ' + Trace.escapeHtml(unit.id) + '<textarea class="review-redactable" data-unit-text>' + Trace.escapeHtml(unit.text) + '</textarea></label><div><label>Type<select data-unit-type><option value="prompted"' + (unit.type === 'prompted' ? ' selected' : '') + '>AI-assisted</option><option value="hybrid"' + (unit.type === 'hybrid' ? ' selected' : '') + '>Hybrid</option><option value="human"' + (unit.type === 'human' ? ' selected' : '') + '>Written by author</option></select></label><label>Rounds<input data-unit-rounds value="' + Trace.escapeAttr(unit.rounds.join(', ')) + '"></label></div></div>' + legacy + '</div>';
    }).join('');
    updateHumanMatchNotes();
  }

  function parseReviewedRounds(value, unitId) {
    var cleaned = String(value || '').trim();
    if (!cleaned) return [];
    if (!/^(?:\d+(?:\s*[,;]\s*\d+)*|\[\s*\d+(?:\s*[,;]\s*\d+)*\s*\])$/.test(cleaned)) {
      throw new Error('Paragraph ' + unitId + ' has malformed rounds. Use message numbers separated by commas.');
    }
    var rounds = (cleaned.match(/\d+/g) || []).map(Number);
    if (rounds.some(function (round) { return !Number.isSafeInteger(round) || round <= 0; })) {
      throw new Error('Paragraph ' + unitId + ' has malformed rounds. Use positive message numbers separated by commas.');
    }
    return rounds.filter(function (round, index, values) {
      return values.indexOf(round) === index;
    });
  }

  function syncReview() {
    trace.title = document.getElementById('edit-title').value.trim();
    trace.date = document.getElementById('edit-date').value.trim();
    trace.tool = document.getElementById('edit-tool').value.trim();
    trace.finalOutput = document.getElementById('edit-final-output').value;
    trace.humanAdditions = Array.prototype.map.call(document.querySelectorAll('#human-editor textarea'), function (area) { return area.value; }).filter(function (value) { return value.trim(); });
    var byUid = {};
    trace.sessionMessages.forEach(function (message) { byUid[message.uid] = message; });
    var messages = [];
    document.querySelectorAll('.review-message').forEach(function (item) {
      var original = byUid[item.dataset.uid];
      if (!original) return;
      var message = item.querySelector('textarea').value;
      messages.push({ id: original.id, uid: original.uid, message: message, role: item.querySelector('select').value });
    });
    trace.sessionMessages = messages;
    var messagesById = {};
    messages.forEach(function (message) {
      if (messagesById[message.id] == null || (!messagesById[message.id].message.trim() && message.message.trim())) messagesById[message.id] = message;
    });
    var unitsByUid = {};
    trace.units.forEach(function (unit) { unitsByUid[unit.uid] = unit; });
    trace.units = Array.prototype.map.call(document.querySelectorAll('[data-unit-uid]'), function (item) {
      var original = unitsByUid[item.dataset.unitUid];
      var prompt = item.querySelector('[data-unit-prompt]');
      var reaction = item.querySelector('[data-unit-reaction]');
      var rounds = parseReviewedRounds(item.querySelector('[data-unit-rounds]').value, original.id);
      return {
        id: original.id,
        uid: original.uid,
        text: item.querySelector('[data-unit-text]').value,
        prompt: prompt && prompt.value.trim() ? prompt.value : null,
        reaction: reaction && reaction.value.trim() ? reaction.value : null,
        type: item.querySelector('[data-unit-type]').value,
        rounds: rounds,
        roundUids: rounds.map(function (round) { return messagesById[round] && messagesById[round].uid; }).filter(Boolean)
      };
    });
  }

  function traceTextValues(value) {
    var values = [value.title, value.date, value.tool, value.finalOutput].concat(value.humanAdditions);
    value.sessionMessages.forEach(function (message) { values.push(message.message); });
    value.units.forEach(function (unit) { values.push(unit.text, unit.prompt || '', unit.reaction || ''); });
    return values;
  }

  function remainingRedactions(values) {
    return redactions.filter(function (redaction) {
      return values.some(function (value) { return String(value || '').split('[redacted]').join('').indexOf(redaction) >= 0; });
    });
  }

  function updateRedactionWarning() {
    var values = Array.prototype.map.call(document.querySelectorAll('.review-redactable'), function (field) { return field.value; });
    var remaining = remainingRedactions(values);
    var warning = document.getElementById('redaction-warning');
    warning.hidden = remaining.length === 0;
    warning.textContent = remaining.length ? 'Redaction warning: selected text still appears in ' + remaining.length + ' redaction ' + (remaining.length === 1 ? 'set' : 'sets') + '. Redact every copy before generating the link.' : '';
    return remaining;
  }

  function redactSelection() {
    if (!focusedEditable || typeof focusedEditable.selectionStart !== 'number') return showError('Select text in a review field first.');
    var start = focusedEditable.selectionStart;
    var end = focusedEditable.selectionEnd;
    if (start === end) return showError('Select the words you want to redact.');
    var selected = focusedEditable.value.slice(start, end);
    if (redactions.indexOf(selected) < 0) redactions.push(selected);
    document.querySelectorAll('.review-redactable').forEach(function (field) {
      field.value = field.value.split(selected).join('[redacted]');
    });
    growFinalOutput();
    updateHumanMatchNotes();
    focusedEditable.focus();
    invalidateShare();
    updateRedactionWarning();
    clearError();
  }

  function prepareShareTrace(value) {
    var messagesById = {};
    value.sessionMessages.forEach(function (message) {
      if (!message.message.trim()) return;
      if (messagesById[message.id] == null) messagesById[message.id] = message;
    });
    var prepared = {
      title: value.title,
      date: value.date,
      tool: value.tool,
      finalOutput: value.finalOutput,
      humanAdditions: value.humanAdditions.slice(),
      sessionMessages: value.sessionMessages.filter(function (message) { return message.message.trim(); }).map(function (message) {
        return { id: message.id, uid: message.uid, message: message.message, role: message.role };
      }),
      units: value.units.map(function (unit) {
        return {
          id: unit.id,
          uid: unit.uid,
          text: unit.text,
          prompt: unit.prompt,
          reaction: unit.reaction,
          type: unit.type,
          rounds: unit.rounds.slice(),
          roundUids: (unit.roundUids || unit.rounds.map(function (round) { return messagesById[round] && messagesById[round].uid; })).filter(Boolean)
        };
      })
    };
    var legacyUid = 1;
    var survivingUids = {};
    prepared.sessionMessages.forEach(function (message) { survivingUids[message.uid] = true; });
    prepared.units.forEach(function (unit) {
      unit.roundUids = unit.roundUids.filter(function (uid) { return survivingUids[uid]; });
    });
    prepared.units.forEach(function (unit) {
      if (unit.roundUids.length) return;
      [['prompt', unit.prompt], ['reaction', unit.reaction]].forEach(function (entry) {
        if (!entry[1]) return;
        var existing = prepared.sessionMessages.filter(function (message) { return message.role === entry[0] && message.message === entry[1]; })[0];
        if (!existing) {
          existing = { id: 0, uid: 'legacy-message-' + legacyUid++, message: entry[1], role: entry[0] };
          prepared.sessionMessages.push(existing);
        }
        unit.roundUids.push(existing.uid);
      });
      unit.prompt = null;
      unit.reaction = null;
    });
    function safeId(used, cursor) {
      var attempts = 0;
      while (used[cursor] || redactions.some(function (redaction) { return redaction && String(cursor).indexOf(redaction) >= 0; })) {
        cursor += 1;
        attempts += 1;
        if (attempts > 100000) throw new Error('The selected redaction cannot be removed from Trace record numbers.');
      }
      used[cursor] = true;
      return cursor;
    }
    var messageMap = {};
    var usedMessages = {};
    var messageCursor = 1;
    prepared.sessionMessages.forEach(function (message) {
      var newId = safeId(usedMessages, messageCursor);
      messageCursor = newId + 1;
      messageMap[message.uid] = newId;
      message.id = newId;
    });
    prepared.units.forEach(function (unit) {
      unit.rounds = unit.roundUids.map(function (uid) { return messageMap[uid]; }).filter(Boolean);
      delete unit.roundUids;
    });
    var usedUnits = {};
    var unitCursor = 1;
    prepared.units.forEach(function (unit) {
      unit.id = safeId(usedUnits, unitCursor);
      unitCursor = unit.id + 1;
    });
    return prepared;
  }

  async function generate() {
    if (!trace || generateButton.disabled) return showError('Review a valid Trace before generating a link.');
    try { syncReview(); }
    catch (error) { share.classList.remove('open'); showError(error.message); return; }
    if (!trace.finalOutput.trim()) {
      showError('Add final output before generating a link.');
      return;
    }
    var leaks = remainingRedactions(traceTextValues(trace));
    if (leaks.length) {
      updateRedactionWarning();
      showError('The link was not generated because selected text still remains in a reviewed field.');
      return;
    }
    var version = reviewVersion;
    var shareTrace;
    try { shareTrace = prepareShareTrace(trace); }
    catch (error) { showError(error.message); return; }
    var text = Trace.serializeTrace(shareTrace);
    var payloadLeaks = remainingRedactions(traceTextValues(Trace.parseTrace(text)));
    if (payloadLeaks.length) {
      var warning = document.getElementById('redaction-warning');
      warning.hidden = false;
      warning.textContent = 'Redaction warning: selected text still appears in the generated Trace. Remove or redact every copy before generating the link.';
      share.classList.remove('open');
      return;
    }
    var compressed = await Trace.compressTrace(text);
    if (version !== reviewVersion) return;
    var reader = new URL('../read/', location.href);
    reader.hash = 'trace=' + compressed;
    var url = reader.toString();
    document.getElementById('share-url').value = url;
    var warning = document.getElementById('long-link-warning');
    if (url.length >= 8000) {
      warning.hidden = false;
      warning.textContent = 'This link is about ' + Math.round(url.length / 1000) + 'K characters. Some apps may shorten or truncate it.';
      document.getElementById('gist-help').hidden = false;
    } else {
      warning.hidden = true;
      document.getElementById('gist-help').hidden = true;
    }
    share.classList.add('open');
    if (previewInstance) previewInstance.destroy();
    previewInstance = Trace.mount(document.getElementById('creator-preview'), Trace.parseTrace(text), { baseUrl: url });
    share.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  async function loadLegacyViewer() {
    var params = new URLSearchParams(location.hash.slice(1));
    if (!params.has('trace') && !params.has('gist')) {
      document.getElementById('creator-ui').hidden = false;
      document.getElementById('legacy-view').hidden = true;
      return false;
    }
    document.getElementById('creator-ui').hidden = true;
    document.getElementById('legacy-view').hidden = false;
    var legacyError = document.getElementById('legacy-error');
    legacyError.hidden = true;
    try {
      var loaded = await Trace.loadFromLocation();
      var parsed = Trace.parseTrace(loaded.text);
      if (!parsed.finalOutput && parsed.units.length) parsed.finalOutput = parsed.units.map(function (unit) { return unit.text; }).filter(Boolean).join('\n\n');
      if (!parsed.finalOutput && !parsed.sessionMessages.length && !parsed.units.length) throw new Error('The link has no readable records.');
      Trace.mount(document.getElementById('legacy-app'), parsed);
      document.title = 'Trace: ' + parsed.title;
    } catch (reason) {
      legacyError.hidden = false;
      legacyError.innerHTML = brokenLinkHtml(params.has('gist'));
      document.getElementById('legacy-app').innerHTML = '';
    }
    return true;
  }

  document.getElementById('copy-prompt').addEventListener('click', copyPrompt);
  document.getElementById('load-sample').addEventListener('click', loadSample);
  document.getElementById('review-button').addEventListener('click', parseForReview);
  document.getElementById('redact-button').addEventListener('click', redactSelection);
  generateButton.addEventListener('click', generate);
  document.getElementById('copy-share-url').addEventListener('click', function () {
    Trace.copyText(document.getElementById('share-url').value, document.getElementById('share-url')).then(function () {
      document.getElementById('copy-share-url').textContent = 'Copied';
      setTimeout(function () { document.getElementById('copy-share-url').textContent = 'Copy'; }, 1400);
    });
  });
  review.addEventListener('focusin', function (event) {
    if (event.target.matches('.review-redactable')) focusedEditable = event.target;
    else if (event.target.id !== 'redact-button') focusedEditable = null;
  });
  document.getElementById('message-editor').addEventListener('click', function (event) {
    if (!event.target.matches('[data-delete]')) return;
    var row = event.target.closest('.review-message');
    if (focusedEditable && row.contains(focusedEditable)) focusedEditable = null;
    row.remove();
    invalidateShare();
    updateRedactionWarning();
  });
  review.addEventListener('input', function (event) {
    if (event.target.id === 'edit-final-output') growFinalOutput();
    if (event.target.id === 'edit-final-output' || event.target.closest('#human-editor')) updateHumanMatchNotes();
    invalidateShare(); updateRedactionWarning();
  });
  review.addEventListener('change', function () { invalidateShare(); updateRedactionWarning(); });
  input.addEventListener('input', function () {
    if (!trace && !review.classList.contains('open')) return;
    trace = null;
    invalidateShare();
    review.classList.remove('open');
    setGenerateEnabled(false);
  });
  window.addEventListener('resize', function () { if (review.classList.contains('open')) growFinalOutput(); });
  window.addEventListener('hashchange', loadLegacyViewer);
  loadLegacyViewer();
})();
