(async function () {
  'use strict';
  function redirectLegacyLink() {
    if (!/^#(?:trace|gist)=/.test(location.hash)) return false;
    var readerUrl = new URL('read/', location.href);
    readerUrl.hash = location.hash;
    location.replace(readerUrl.toString());
    return true;
  }
  window.addEventListener('hashchange', redirectLegacyLink);
  if (redirectLegacyLink()) return;
  var promptResponse = await fetch('assets/closing-prompt.txt');
  var prompt = await promptResponse.text();
  document.getElementById('closing-prompt').textContent = prompt;
  document.getElementById('copy-closing-prompt').addEventListener('click', function () {
    var button = this;
    Trace.copyText(prompt).then(function () {
      button.textContent = 'Copied';
      setTimeout(function () { button.textContent = 'Copy closing prompt'; }, 1500);
    });
  });
  var exampleResponse = await fetch('examples/data/the-update.trace');
  var trace = Trace.parseTrace(await exampleResponse.text());
  Trace.mount(document.getElementById('landing-demo'), trace, { preopen: trace.units[0] && trace.units[0].uid });
})();
