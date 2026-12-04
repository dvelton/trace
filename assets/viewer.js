(function () {
  'use strict';

  var app = document.getElementById('trace-app');
  var error = document.getElementById('trace-error');
  var source = document.body.getAttribute('data-trace-src');
  var instance = null;

  function showError(message) {
    app.innerHTML = '';
    error.hidden = false;
    error.textContent = message;
  }

  async function load() {
    error.hidden = true;
    if (instance) instance.destroy();
    try {
      var loaded;
      if (source) {
        var response = await fetch(source);
        if (!response.ok) throw new Error('The Trace source could not be loaded.');
        loaded = { text: await response.text() };
      } else {
        loaded = await Trace.loadFromLocation();
        if (!loaded) throw new Error('This link does not contain a Trace. Create one or open a complete share link.');
      }
      var trace = Trace.parseTrace(loaded.text);
      if (!trace.finalOutput && trace.units.length) trace.finalOutput = trace.units.map(function (unit) { return unit.text; }).filter(Boolean).join('\n\n');
      if (!trace.finalOutput && !trace.sessionMessages.length && !trace.units.length) throw new Error('The Trace has no readable records.');
      instance = Trace.mount(app, trace);
      document.title = 'Trace: ' + (trace.title || 'Untitled');
      var titleMeta = document.querySelector('meta[property="og:title"]');
      var descMeta = document.querySelector('meta[property="og:description"]');
      if (titleMeta) titleMeta.setAttribute('content', trace.title || 'Trace');
      if (descMeta) descMeta.setAttribute('content', Trace.summary(trace));
    } catch (reason) {
      var detail = reason && reason.message ? ' ' + reason.message : '';
      showError('This Trace link is incomplete or corrupt.' + detail);
    }
  }

  window.addEventListener('hashchange', load);
  load();
})();
