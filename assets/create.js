(function () {
  'use strict';

  var input = document.getElementById('trace-input');
  var error = document.getElementById('creator-error');
  var review = document.getElementById('review');
  var share = document.getElementById('share-result');
  var trace = null;
  var focusedMessage = null;
  var previewInstance = null;
  var reviewVersion = 0;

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

  function upgradeLegacyUnits(parsed) {
    var nextId = parsed.sessionMessages.reduce(function (max, message) { return Math.max(max, message.id); }, 0) + 1;
    parsed.units.forEach(function (unit) {
      if (unit.rounds.length) return;
      [['prompt', unit.prompt], ['reaction', unit.reaction]].forEach(function (entry) {
        if (!entry[1]) return;
        var existing = parsed.sessionMessages.filter(function (message) { return message.role === entry[0] && message.message === entry[1]; })[0];
        if (!existing) {
          existing = { id: nextId, uid: 'message-' + nextId + '-legacy', message: entry[1], role: entry[0] };
          parsed.sessionMessages.push(existing);
          nextId += 1;
        }
        unit.rounds.push(existing.id);
      });
      unit.prompt = null;
      unit.reaction = null;
    });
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
    input.focus();
  }

  function parseForReview() {
    clearError();
    try {
      trace = Trace.parseTrace(input.value);
      if (!trace.finalOutput || !trace.units.length) throw new Error('A Trace needs FINAL OUTPUT and UNIT RECORD sections. Paste the complete output from the AI.');
      upgradeLegacyUnits(trace);
      invalidateShare();
      renderReview();
      review.classList.add('open');
      share.classList.remove('open');
      review.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } catch (reason) { showError(reason.message || 'This Trace could not be parsed.'); }
  }

  function renderReview() {
    document.getElementById('review-summary').innerHTML =
      '<div><strong>' + trace.sessionMessages.length + '</strong> messages</div>' +
      '<div><strong>' + trace.units.length + '</strong> paragraphs</div>' +
      '<div><strong>' + trace.warnings.length + '</strong> warnings</div>';
    document.getElementById('edit-title').value = trace.title;
    document.getElementById('edit-date').value = trace.date;
    document.getElementById('edit-tool').value = trace.tool;
    document.getElementById('review-warnings').innerHTML = trace.warnings.length ? '<ul>' + trace.warnings.map(function (warning) { return '<li>' + Trace.escapeHtml(warning) + '</li>'; }).join('') + '</ul>' : 'No parser warnings.';
    var list = document.getElementById('message-editor');
    list.innerHTML = trace.sessionMessages.map(function (message, index) {
      return '<div class="review-message" data-uid="' + Trace.escapeAttr(message.uid) + '"><div class="review-message-head"><span>Message ' + Trace.escapeHtml(message.id) + '</span><select aria-label="Role for message ' + Trace.escapeHtml(message.id) + '"><option value="prompt"' + (message.role === 'prompt' ? ' selected' : '') + '>Ask</option><option value="reaction"' + (message.role === 'reaction' ? ' selected' : '') + '>Pushback</option><option value="edit"' + (message.role === 'edit' ? ' selected' : '') + '>Edit</option></select><button type="button" data-delete>Delete</button></div><textarea aria-label="Message ' + Trace.escapeHtml(message.id) + '">' + Trace.escapeHtml(message.message) + '</textarea></div>';
    }).join('');
  }

  function syncReview() {
    trace.title = document.getElementById('edit-title').value.trim();
    trace.date = document.getElementById('edit-date').value.trim();
    trace.tool = document.getElementById('edit-tool').value.trim();
    var byUid = {};
    trace.sessionMessages.forEach(function (message) { byUid[message.uid] = message; });
    var messages = [];
    document.querySelectorAll('.review-message').forEach(function (item) {
      var original = byUid[item.dataset.uid];
      if (!original) return;
      messages.push({ id: original.id, uid: original.uid, message: item.querySelector('textarea').value, role: item.querySelector('select').value });
    });
    trace.sessionMessages = messages;
  }

  function redactSelection() {
    if (!focusedMessage) return showError('Select text in a message first.');
    var start = focusedMessage.selectionStart;
    var end = focusedMessage.selectionEnd;
    if (start === end) return showError('Select the words you want to redact.');
    focusedMessage.setRangeText('[redacted]', start, end, 'select');
    focusedMessage.focus();
    invalidateShare();
    clearError();
  }

  async function generate() {
    syncReview();
    var version = reviewVersion;
    var text = Trace.serializeTrace(trace);
    trace.raw = text;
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
    previewInstance = Trace.mount(document.getElementById('creator-preview'), trace, { baseUrl: url });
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
      legacyError.textContent = 'This Trace link is incomplete or corrupt.' + (reason.message ? ' ' + reason.message : '');
      document.getElementById('legacy-app').innerHTML = '';
    }
    return true;
  }

  document.getElementById('copy-prompt').addEventListener('click', copyPrompt);
  document.getElementById('load-sample').addEventListener('click', loadSample);
  document.getElementById('review-button').addEventListener('click', parseForReview);
  document.getElementById('redact-button').addEventListener('click', redactSelection);
  document.getElementById('generate-link').addEventListener('click', generate);
  document.getElementById('copy-share-url').addEventListener('click', function () {
    Trace.copyText(document.getElementById('share-url').value, document.getElementById('share-url')).then(function () {
      document.getElementById('copy-share-url').textContent = 'Copied';
      setTimeout(function () { document.getElementById('copy-share-url').textContent = 'Copy'; }, 1400);
    });
  });
  document.getElementById('message-editor').addEventListener('focusin', function (event) {
    if (event.target.tagName === 'TEXTAREA') focusedMessage = event.target;
  });
  document.getElementById('message-editor').addEventListener('click', function (event) {
    if (!event.target.matches('[data-delete]')) return;
    var row = event.target.closest('.review-message');
    if (row.contains(focusedMessage)) focusedMessage = null;
    row.remove();
    invalidateShare();
  });
  review.addEventListener('input', function () { invalidateShare(); });
  review.addEventListener('change', function () { invalidateShare(); });
  window.addEventListener('hashchange', loadLegacyViewer);
  loadLegacyViewer();
})();
