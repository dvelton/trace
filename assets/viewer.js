(function () {
  'use strict';

  var app = document.getElementById('trace-app');
  var error = document.getElementById('trace-error');
  var source = document.body.getAttribute('data-trace-src');
  var instance = null;

  function showError(gist) {
    app.innerHTML = '';
    error.hidden = false;
    error.innerHTML = gist ? '<p>This Gist could not be loaded as a Trace. Check that it is public and contains a .trace or .txt file.</p><p><a href="../create/">Create a Trace</a> · <a href="../examples/">Examples</a></p>' : '<p>This link looks incomplete. It may have been cut off when it was shared.</p><p><a href="../create/">Create a Trace</a> · <a href="../examples/">Examples</a></p>';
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
      showError(new URLSearchParams(location.hash.replace(/^#/, '')).has('gist'));
    }
  }

  window.addEventListener('hashchange', load);
  load();
})();
