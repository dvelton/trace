(async function () {
  'use strict';

  var results = document.getElementById('results');
  var fixture = document.getElementById('fixture');
  var frame = document.getElementById('creator-frame');
  var failures = [];

  function assert(condition, message) {
    if (!condition) throw new Error(message);
  }

  function contrastRatio(first, second) {
    function luminance(color) {
      var channels = color.match(/[\d.]+/g).slice(0, 3).map(function (value) {
        value = Number(value) / 255;
        return value <= .04045 ? value / 12.92 : Math.pow((value + .055) / 1.055, 2.4);
      });
      return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
    }
    var values = [luminance(first), luminance(second)].sort(function (a, b) { return b - a; });
    return (values[0] + .05) / (values[1] + .05);
  }

  async function test(name, fn) {
    try {
      await fn();
      results.insertAdjacentHTML('beforeend', '<li>PASS: ' + Trace.escapeHtml(name) + '</li>');
    } catch (error) {
      failures.push(name + ': ' + error.message);
      results.insertAdjacentHTML('beforeend', '<li>FAIL: ' + Trace.escapeHtml(name + ': ' + error.message) + '</li>');
    }
  }

  function traceText(options) {
    options = options || {};
    return `---
TRACE
${options.title || 'Browser Test'}
2026
Tool
---
FINAL OUTPUT:
${options.output || 'First sentence. Second sentence.'}

---
SESSION RECORD:
[1]
MESSAGE: ${options.message1 || 'Write the first sentence.'}
ROLE: prompt

[2]
MESSAGE: ${options.message2 || 'Change the second sentence.'}
ROLE: reaction

${options.human ? `[HUMAN ADDITIONS]\nTEXT: ${options.human}\n` : ''}
---
UNIT RECORD:
[UNIT 1]
TEXT: ${options.unit1 || 'First sentence.'}
${options.legacyPrompt ? `PROMPT: ${options.legacyPrompt}\n` : ''}${options.legacyReaction ? `REACTION: ${options.legacyReaction}\n` : ''}TYPE: prompted
${options.legacyPrompt ? '' : 'ROUNDS: 1\n'}
[UNIT 2]
TEXT: ${options.unit2 || 'Second sentence.'}
TYPE: prompted
ROUNDS: 2
---
END TRACE`;
  }

  function loadCreator() {
    return new Promise(function (resolve) {
      frame.onload = function () { resolve(frame.contentWindow); };
      frame.src = '../create/';
    });
  }

  function waitFor(predicate, timeout) {
    var started = Date.now();
    return new Promise(function (resolve, reject) {
      (function check() {
        if (predicate()) return resolve();
        if (Date.now() - started > (timeout || 3000)) return reject(new Error('Timed out waiting for browser state.'));
        setTimeout(check, 20);
      })();
    });
  }

  await test('all overlapping units have separate disclosures', function () {
    var instance = Trace.mount(fixture, Trace.parseTrace(traceText()));
    var controls = fixture.querySelectorAll('.trace-disclosure');
    assert(controls.length === 2, 'Expected two sentence-level disclosure buttons.');
    var firstRect = controls[0].getBoundingClientRect();
    var secondRect = controls[1].getBoundingClientRect();
    var pieceRect = fixture.querySelector('.trace-piece').getBoundingClientRect();
    assert(firstRect.bottom <= secondRect.top, 'Disclosure controls overlap.');
    assert(pieceRect.bottom >= secondRect.bottom, 'Disclosure stack does not consume layout space.');
    controls[1].click();
    var threadText = fixture.querySelector('.trace-margin').textContent + ' ' + Array.from(fixture.querySelectorAll('.trace-inline-thread.open')).map(function (node) { return node.textContent; }).join(' ');
    assert(threadText.indexOf('Change the second sentence.') >= 0, 'Second unit thread was unreachable.');
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('timeline links clear Pushbacks-only when opening an ask', function () {
    var instance = Trace.mount(fixture, Trace.parseTrace(traceText()));
    fixture.querySelector('[data-view="timeline"]').click();
    var filter = fixture.querySelector('#trace-pushbacks-only');
    filter.click();
    fixture.querySelector('[data-view="annotated"]').click();
    fixture.querySelector('[data-unit-control="unit-1-0"]').click();
    fixture.querySelector('[data-go-message="message-1-0"]').click();
    assert(!filter.checked, 'Pushbacks-only remained checked.');
    assert(!fixture.querySelector('[data-message="message-1-0"]').hidden, 'The requested ask remained hidden.');
    assert(fixture.querySelector('[data-message="message-1-0"]').classList.contains('active'), 'The wrong timeline message was active.');
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('paragraph links remain native and modified select-all is not cancelled', function () {
    var linked = traceText({ output: '[Example](https://example.com/) Second sentence.', unit1: '[Example](https://example.com/)' });
    var instance = Trace.mount(fixture, Trace.parseTrace(linked));
    var anchor = fixture.querySelector('.trace-piece-body a');
    assert(anchor && !anchor.closest('button'), 'The final-text link is inside a disclosure button.');
    var before = fixture.querySelector('.trace-disclosure').getAttribute('aria-expanded');
    var enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    anchor.dispatchEvent(enter);
    assert(fixture.querySelector('.trace-disclosure').getAttribute('aria-expanded') === before, 'Enter on a link toggled a disclosure.');
    var selectAll = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(selectAll);
    assert(!selectAll.defaultPrevented, 'Ctrl+A was cancelled.');
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('timeline j and k shortcuts work while a timeline button has focus', function () {
    var instance = Trace.mount(fixture, Trace.parseTrace(traceText()));
    fixture.querySelector('[data-view="timeline"]').click();
    var next = fixture.querySelector('[data-step="1"]');
    next.focus();
    next.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
    assert(fixture.querySelector('#trace-step-status').textContent.indexOf('Message 2') >= 0, 'j did not advance from a focused Timeline button.');
    next.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, cancelable: true }));
    assert(fixture.querySelector('#trace-step-status').textContent.indexOf('Message 1') >= 0, 'k did not go back from a focused Timeline button.');
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('annotation shortcut stays inactive in Timeline', function () {
    var instance = Trace.mount(fixture, Trace.parseTrace(traceText()));
    fixture.querySelector('[data-view="timeline"]').click();
    document.body.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    assert(!fixture.querySelector('.trace-inline-thread.open'), 'The annotation shortcut opened threads in Timeline.');
    assert(fixture.querySelector('.trace-show-all').getAttribute('aria-pressed') === 'false', 'Show all changed state in Timeline.');
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('an open thread follows the reader across the responsive breakpoint', function () {
    var nativeMatchMedia = window.matchMedia;
    var nativeScrollIntoView = Element.prototype.scrollIntoView;
    var listeners = [];
    var compact = false;
    var instance;
    try {
      window.matchMedia = function (query) {
        if (query.indexOf('max-width: 1023px') >= 0) return {
          get matches() { return compact; },
          addEventListener: function (name, listener) { if (name === 'change') listeners.push(listener); },
          removeEventListener: function (name, listener) { listeners = listeners.filter(function (item) { return item !== listener; }); }
        };
        return nativeMatchMedia.call(window, query);
      };
      Element.prototype.scrollIntoView = function () {};
      instance = Trace.mount(fixture, Trace.parseTrace(traceText()));
      var control = fixture.querySelector('.trace-disclosure');
      if (control.getAttribute('aria-expanded') !== 'true') control.click();
      compact = true;
      listeners.slice().forEach(function (listener) { listener({ matches: true }); });
      assert(control.getAttribute('aria-expanded') === 'true', 'The disclosure lost its expanded state.');
      assert(fixture.querySelector('.trace-inline-thread.open'), 'The open margin thread did not move inline.');
      assert(!fixture.querySelector('.trace-margin').textContent.trim(), 'The hidden margin retained the open thread.');
    } finally {
      if (instance) instance.destroy();
      fixture.innerHTML = '';
      window.matchMedia = nativeMatchMedia;
      Element.prototype.scrollIntoView = nativeScrollIntoView;
    }
  });

  await test('paragraph bodies open, realign, and replace the margin thread', function () {
    var multi = traceText({ output: 'Alpha opening.\n\nBeta detail.\n\nGamma close.', unit1: 'Alpha opening.\n\nBeta detail.', unit2: 'Gamma close.' });
    var instance = Trace.mount(fixture, Trace.parseTrace(multi));
    var pieces = fixture.querySelectorAll('.trace-piece');
    assert(pieces.length === 3, 'Expected three visible text blocks.');
    Array.from(fixture.querySelectorAll('.trace-inline-thread:not(.open)')).forEach(function (thread) {
      assert(getComputedStyle(thread).display === 'none', 'A closed thread adds hidden vertical space.');
    });
    pieces[1].querySelector('.trace-piece-body').click();
    if (innerWidth < 1024) assert(pieces[1].nextElementSibling && pieces[1].nextElementSibling.classList.contains('trace-inline-thread'), 'Mobile thread was not placed below the tapped block.');
    var sharedUid = pieces[1].dataset.primaryUnit;
    var sharedControls = fixture.querySelectorAll('[data-unit-control="' + sharedUid + '"]');
    assert(Array.from(sharedControls).filter(function (control) { return control.getAttribute('aria-expanded') === 'true'; }).length === 1, 'More than one shared-unit disclosure is marked expanded.');
    var activeControl = pieces[1].querySelector('[data-unit-control="' + sharedUid + '"]');
    activeControl.click();
    assert(Array.from(sharedControls).every(function (control) { return control.getAttribute('aria-expanded') === 'false'; }), 'The active shared-unit disclosure did not close the thread.');
    assert(!fixture.querySelector('.trace-inline-thread.open') && !fixture.querySelector('.trace-margin').textContent.trim(), 'The shared thread remained open after its expanded control closed.');
    pieces[1].querySelector('.trace-piece-body').click();
    var margin = fixture.querySelector('.trace-margin');
    var expectedTop = pieces[1].offsetTop - fixture.querySelector('.trace-document').offsetTop;
    if (innerWidth >= 1024) assert(Math.abs(parseInt(margin.style.paddingTop, 10) - expectedTop) <= 1, 'Margin thread did not align to the clicked block.');
    pieces[2].querySelector('.trace-piece-body').click();
    var openText = margin.textContent + ' ' + Array.from(fixture.querySelectorAll('.trace-inline-thread.open')).map(function (node) { return node.textContent; }).join(' ');
    assert(openText.indexOf('Change the second sentence.') >= 0, 'The newly clicked paragraph did not replace the thread.');
    assert(openText.indexOf('Write the first sentence.') < 0, 'The prior paragraph thread remained visible.');

    var selection = getSelection(); selection.removeAllRanges();
    var range = document.createRange(); range.selectNodeContents(pieces[0].querySelector('.trace-piece-body')); selection.addRange(range);
    pieces[0].querySelector('.trace-piece-body').click();
    openText = margin.textContent + ' ' + Array.from(fixture.querySelectorAll('.trace-inline-thread.open')).map(function (node) { return node.textContent; }).join(' ');
    assert(openText.indexOf('Change the second sentence.') >= 0, 'Selecting text opened a different thread.');
    selection.removeAllRanges();
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('reader labels use passage snippets and thread cards stay quiet', function () {
    var instance = Trace.mount(fixture, Trace.parseTrace(traceText()));
    var label = fixture.querySelector('.trace-disclosure').getAttribute('aria-label');
    assert(label.indexOf('"First sentence."') >= 0, 'Disclosure label does not quote the passage opening.');
    fixture.querySelector('[data-view="timeline"]').click();
    var shaped = fixture.querySelector('.trace-shaped-links').textContent;
    assert(shaped.indexOf('"First sentence."') >= 0 && !/paragraph 1/i.test(shaped), 'Timeline uses paragraph numbering instead of a snippet.');
    fixture.querySelector('[data-view="annotated"]').click();
    var control = fixture.querySelector('[data-unit-control]');
    if (control.getAttribute('aria-expanded') !== 'true') control.click();
    var thread = fixture.querySelector('.trace-margin .trace-thread') || fixture.querySelector('.trace-inline-thread.open .trace-thread');
    assert(thread.textContent.indexOf('AI-assisted') < 0, 'Thread repeats the AI-assisted label.');
    assert(thread.querySelectorAll('[data-go-message]').length === 1, 'Thread has more than one Timeline action.');
    assert(thread.querySelectorAll('[data-copy-unit]').length === 1, 'Thread has more than one copy-link action.');
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('Show all owns and disables expanded disclosure controls', function () {
    var multi = traceText({ output: 'Alpha opening.\n\nBeta detail.\n\nGamma close.', unit1: 'Alpha opening.\n\nBeta detail.', unit2: 'Gamma close.' });
    var instance = Trace.mount(fixture, Trace.parseTrace(multi));
    fixture.querySelector('.trace-show-all').click();
    var controls = Array.from(fixture.querySelectorAll('.trace-disclosure'));
    assert(controls.every(function (control) { return control.disabled && control.getAttribute('aria-expanded') === 'true'; }), 'Show all left expanded disclosure controls interactive.');
    fixture.querySelector('.trace-show-all').click();
    assert(controls.every(function (control) { return !control.disabled && control.getAttribute('aria-expanded') === 'false'; }), 'Collapse all did not restore disclosure controls.');
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('forced colors keeps selected prose and quotations readable', async function () {
    if (!matchMedia('(forced-colors: active)').matches) return;
    var instance = Trace.mount(fixture, Trace.parseTrace(traceText({
      output: 'Ordinary selected text.\n\n> Selected quotation.\n\nSecond sentence.',
      unit1: 'Ordinary selected text.\n\n> Selected quotation.'
    })));
    fixture.querySelector('[data-view="timeline"]').click();
    await new Promise(function (resolve) { setTimeout(resolve, 200); });
    var shaped = Array.from(fixture.querySelectorAll('.trace-piece.trace-shaped'));
    var prose = shaped.filter(function (piece) { return piece.querySelector('p'); })[0];
    var quotation = shaped.filter(function (piece) { return piece.querySelector('blockquote'); })[0];
    assert(prose && quotation, 'Forced-colors fixture did not shape both prose and quotation blocks.');
    [prose, quotation].forEach(function (piece) {
      var bodyStyle = getComputedStyle(piece.querySelector('.trace-piece-body'));
      var textStyle = getComputedStyle(piece.querySelector('p, blockquote'));
      assert(contrastRatio(bodyStyle.backgroundColor, textStyle.color) >= 4.5, 'Forced-colors selected passage text is below 4.5:1 contrast.');
    });
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('Timeline pairs conversation with the finished piece or mobile snippets', async function () {
    var originalScrollBehavior = document.documentElement.style.scrollBehavior;
    var instance;
    try {
      document.documentElement.style.scrollBehavior = 'auto';
      var timelineOutput = 'First sentence.\n\n' + Array.from({ length: 50 }, function (_, index) { return 'Filler passage ' + (index + 1) + ' keeps the finished piece long enough to scroll.'; }).join('\n\n') + '\n\n> Second sentence.';
      instance = Trace.mount(fixture, Trace.parseTrace(traceText({ output: timelineOutput, unit1: 'First sentence.', unit2: 'Second sentence.' })));
      fixture.querySelector('[data-view="timeline"]').click();
      if (innerWidth >= 1024) {
        var layout = fixture.querySelector('.trace-content-layout');
        var partialTop = window.scrollY + layout.getBoundingClientRect().top - (window.innerHeight - 400);
        window.scrollTo({ top: Math.max(0, partialTop), behavior: 'instant' });
        layout.getBoundingClientRect();
        fixture.querySelector('[data-step="1"]').click();
        if (matchMedia('(forced-colors: active)').matches) {
          await waitFor(function () { return fixture.querySelector('.trace-message.active').dataset.message === 'message-2-1'; });
        } else {
          await waitFor(function () {
            var active = fixture.querySelector('.trace-message.active').getBoundingClientRect();
            var shaped = fixture.querySelector('.trace-piece.trace-shaped').getBoundingClientRect();
            var controlsRect = fixture.querySelector('.trace-timeline-controls').getBoundingClientRect();
            var timelineRect = fixture.querySelector('.trace-timeline').getBoundingClientRect();
            var activeFits = active.height <= timelineRect.bottom - controlsRect.bottom;
            var activeVisible = activeFits
              ? active.top >= controlsRect.bottom - 1 && active.bottom <= timelineRect.bottom + 1
              : active.top >= controlsRect.bottom - 1 && active.top < timelineRect.bottom;
            return activeVisible && shaped.top >= 0 && shaped.bottom <= innerHeight && controlsRect.top >= 0 && controlsRect.bottom <= innerHeight;
          });
        }
        var pageScroll = window.scrollY;
        var shapedPiece = fixture.querySelector('.trace-piece.trace-shaped');
        assert(shapedPiece && shapedPiece.textContent.indexOf('Second sentence.') >= 0, 'Timeline did not highlight the shaped passage.');
        await new Promise(function (resolve) { setTimeout(resolve, 200); });
        var shapedStyle = getComputedStyle(shapedPiece.querySelector('.trace-piece-body'));
        assert(shapedStyle.backgroundColor !== 'rgba(0, 0, 0, 0)' && shapedStyle.backgroundColor !== 'transparent', 'Timeline shaped passage does not keep a visible background.');
        if (!matchMedia('(forced-colors: active)').matches) assert(contrastRatio(shapedStyle.backgroundColor, getComputedStyle(document.body).backgroundColor) >= 1.4, 'Timeline shaped passage fill is too faint against the page.');
        var shapedBodyRect = shapedPiece.querySelector('.trace-piece-body').getBoundingClientRect();
        var readerRect = fixture.querySelector('.trace-reader-grid').getBoundingClientRect();
        var edgeWidth = parseFloat(shapedStyle.borderLeftWidth);
        assert(edgeWidth >= 4 && shapedStyle.borderLeftStyle === 'solid', 'Timeline shaped passage does not have a strong edge.');
        assert(shapedBodyRect.left >= readerRect.left - 1 && shapedBodyRect.left + edgeWidth <= readerRect.right + 1, 'Timeline shaped passage edge is clipped outside the reader pane.');
        if (matchMedia('(forced-colors: active)').matches) {
          assert(shapedStyle.forcedColorAdjust === 'none', 'Forced-colors mode is allowed to erase the active passage treatment.');
          assert(contrastRatio(shapedStyle.backgroundColor, shapedStyle.color) >= 4.5, 'Forced-colors active passage does not preserve readable contrast.');
          assert(contrastRatio(shapedStyle.backgroundColor, shapedStyle.borderLeftColor) >= 3, 'Forced-colors active passage marker is not distinct from its background.');
          var quoteStyle = getComputedStyle(shapedPiece.querySelector('blockquote'));
          assert(quoteStyle.color === shapedStyle.color, 'Forced-colors shaped blockquote does not inherit the selected passage text color.');
          assert(contrastRatio(shapedStyle.backgroundColor, quoteStyle.color) >= 4.5, 'Forced-colors shaped blockquote text does not preserve readable contrast.');
        }
        assert(getComputedStyle(fixture.querySelector('.trace-content-layout')).display === 'grid', 'Desktop Timeline is not two columns.');
        assert(getComputedStyle(fixture.querySelector('.trace-reader-grid')).display !== 'none', 'Desktop Timeline hides the finished piece.');
        fixture.querySelector('[data-step="-1"]').click();
        await waitFor(function () { return fixture.querySelector('.trace-message.active').dataset.message === 'message-1-0'; });
        fixture.querySelector('[data-step="1"]').click();
        await waitFor(function () { return fixture.querySelector('.trace-message.active').dataset.message === 'message-2-1'; });
        var timeline = fixture.querySelector('.trace-timeline');
        var controls = fixture.querySelector('.trace-timeline-controls');
        assert(controls.getBoundingClientRect().top >= timeline.getBoundingClientRect().top - 1, 'Timeline controls scrolled out of reach.');
        assert(window.scrollY === pageScroll, 'Timeline stepping scrolled the whole page.');
        assert(fixture.querySelector('.trace-reader-grid').scrollTop > 0, 'Timeline did not scroll the passage pane independently.');
      } else {
        fixture.querySelector('[data-step="1"]').click();
        var shapedPiece = fixture.querySelector('.trace-piece.trace-shaped');
        assert(shapedPiece && shapedPiece.textContent.indexOf('Second sentence.') >= 0, 'Timeline did not highlight the shaped passage.');
        assert(getComputedStyle(fixture.querySelector('.trace-reader-grid')).display === 'none', 'Mobile Timeline shows the full duplicate piece.');
        var snippets = fixture.querySelector('.trace-message.active .trace-message-snippets');
        assert(snippets && getComputedStyle(snippets).display !== 'none' && snippets.textContent.indexOf('"Second sentence."') >= 0, 'Mobile Timeline does not show the shaped passage snippet.');
        var snippetStyle = getComputedStyle(snippets.querySelector('a'));
        if (!matchMedia('(forced-colors: active)').matches) assert(contrastRatio(snippetStyle.backgroundColor, getComputedStyle(document.body).backgroundColor) >= 1.4, 'Mobile shaped passage snippet fill is too faint against the page.');
        assert(snippetStyle.borderLeftWidth === '4px' && snippetStyle.borderLeftStyle === 'solid', 'Mobile shaped passage snippet does not have a strong edge.');
        if (matchMedia('(forced-colors: active)').matches) {
          assert(snippetStyle.forcedColorAdjust === 'none', 'Forced-colors mode erases the mobile active passage treatment.');
          assert(contrastRatio(snippetStyle.backgroundColor, snippetStyle.color) >= 4.5, 'Forced-colors mobile snippet text is below 4.5:1 contrast.');
          assert(contrastRatio(snippetStyle.backgroundColor, snippetStyle.borderLeftColor) >= 3, 'Forced-colors mobile snippet marker is not distinct from its background.');
        }
      }
      fixture.querySelector('[data-view="annotated"]').click();
      var annotatedStyle = getComputedStyle(shapedPiece.querySelector('.trace-piece-body'));
      if (!matchMedia('(forced-colors: active)').matches) {
        await waitFor(function () { return getComputedStyle(shapedPiece.querySelector('.trace-piece-body')).backgroundColor === 'rgba(0, 0, 0, 0)'; });
        annotatedStyle = getComputedStyle(shapedPiece.querySelector('.trace-piece-body'));
      }
      assert(annotatedStyle.borderLeftWidth === '0px' && annotatedStyle.forcedColorAdjust === 'auto', 'Timeline highlight edge leaked into Annotated view.');
      fixture.querySelector('[data-view="clean"]').click();
      var cleanStyle = getComputedStyle(shapedPiece.querySelector('.trace-piece-body'));
      if (!matchMedia('(forced-colors: active)').matches) assert(cleanStyle.backgroundColor === 'rgba(0, 0, 0, 0)', 'Timeline highlight leaked into Clean view.');
      assert(cleanStyle.borderLeftWidth === '0px' && cleanStyle.forcedColorAdjust === 'auto', 'Timeline highlight edge leaked into Clean view.');
    } finally {
      if (instance) instance.destroy();
      fixture.innerHTML = '';
      document.documentElement.style.scrollBehavior = originalScrollBehavior;
    }
  });

  await test('Timeline keeps an oversized passage inside a visible reader pane', async function () {
    if (innerWidth < 1024) return;
    var originalScrollBehavior = document.documentElement.style.scrollBehavior;
    var instance;
    try {
      document.documentElement.style.scrollBehavior = 'auto';
      var oversized = Array.from({ length: 220 }, function () { return 'long passage text'; }).join(' ');
      instance = Trace.mount(fixture, Trace.parseTrace(traceText({ output: 'First sentence.\n\n' + oversized, unit1: 'First sentence.', unit2: oversized })));
      fixture.querySelector('[data-view="timeline"]').click();
      var layout = fixture.querySelector('.trace-content-layout');
      layout.scrollIntoView({ behavior: 'instant', block: 'start' });
      layout.getBoundingClientRect();
      var pageScroll = window.scrollY;
      fixture.querySelector('[data-step="1"]').click();
      await new Promise(function (resolve) { setTimeout(resolve, 250); });
      var paneRect = fixture.querySelector('.trace-reader-grid').getBoundingClientRect();
      assert(paneRect.top >= 0 && paneRect.bottom <= innerHeight, 'The oversized-passage reader pane is not fully visible.');
      assert(window.scrollY === pageScroll, 'Selecting an oversized passage moved the page unnecessarily.');
    } finally {
      if (instance) instance.destroy();
      fixture.innerHTML = '';
      document.documentElement.style.scrollBehavior = originalScrollBehavior;
    }
  });

  await test('export footer leads with Copy link and hides secondary actions', function () {
    var instance = Trace.mount(fixture, Trace.parseTrace(traceText()));
    var footer = fixture.querySelector('.trace-export');
    assert(footer.querySelector(':scope > .trace-export-actions > [data-export="link"]'), 'Copy link is not the primary footer action.');
    var details = footer.querySelector('details');
    assert(details && !details.open, 'More options starts expanded.');
    assert(details.querySelectorAll('[data-export]').length === 5, 'Secondary export options are missing.');
    instance.destroy(); fixture.innerHTML = '';
  });

  await test('share card is a filled 1200 by 630 image', async function () {
    var blob = await Trace.shareCard(Trace.parseTrace(traceText({ message2: 'Remove "very exciting" and keep it direct.' })));
    assert(blob && blob.size > 10000, 'Share card image is unexpectedly empty.');
    var bitmap = await createImageBitmap(blob);
    assert(bitmap.width === 1200 && bitmap.height === 630, 'Share card dimensions changed.');
    bitmap.close();

    var strokes = 0;
    var labels = [];
    var nativeStroke = CanvasRenderingContext2D.prototype.stroke;
    var nativeFillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.stroke = function () { strokes += 1; return nativeStroke.apply(this, arguments); };
    CanvasRenderingContext2D.prototype.fillText = function (value) { labels.push(String(value)); return nativeFillText.apply(this, arguments); };
    try {
      var askOnly = Trace.parseTrace(traceText({ message1: 'Use "well received", exactly as written.' }));
      askOnly.sessionMessages = [askOnly.sessionMessages[0]];
      askOnly.units = [askOnly.units[0]];
      askOnly.units[0].rounds = [1]; askOnly.units[0].roundUids = [askOnly.sessionMessages[0].uid];
      await Trace.shareCard(askOnly);
      assert(strokes === 0, 'Share card struck through wording in an Ask.');
      assert(labels.some(function (value) { return value.indexOf('Tool ·') === 0; }), 'Share card omitted the recorded tool.');

      strokes = 0; labels = [];
      var longUrl = 'https://example.com/' + 'a'.repeat(500);
      askOnly.sessionMessages[0].message += ' ' + longUrl;
      askOnly.title = longUrl;
      askOnly.tool = longUrl;
      askOnly.finalOutput = longUrl;
      askOnly.units[0].text = longUrl;
      await Trace.shareCard(askOnly);
      assert(strokes === 0, 'Share card struck through wording in an Ask.');
      assert(labels.filter(function (value) { return /^https:\/\/example\.com\/a+\.\.\.\s*$/.test(value); }).length >= 4, 'Share card did not truncate oversized title, summary, passage, and prompt tokens.');
      assert(labels.every(function (value) { return value.indexOf(longUrl) < 0; }), 'Share card drew the oversized token past the panel.');
    } finally {
      CanvasRenderingContext2D.prototype.stroke = nativeStroke;
      CanvasRenderingContext2D.prototype.fillText = nativeFillText;
    }
  });

  await test('broken reader links show a centered plain-language recovery message', async function () {
    var broken = document.createElement('iframe');
    broken.style.width = '500px'; broken.src = '../read/#trace=1broken';
    var loaded = new Promise(function (resolve) { broken.onload = resolve; });
    document.body.appendChild(broken);
    await loaded;
    await waitFor(function () { return !broken.contentDocument.getElementById('trace-error').hidden; });
    var box = broken.contentDocument.getElementById('trace-error');
    assert(box.textContent.indexOf('This link looks incomplete. It may have been cut off when it was shared.') >= 0, 'Broken-link wording is not reader friendly.');
    assert(box.textContent.indexOf('Failed to fetch') < 0 && box.textContent.indexOf('corrupt') < 0, 'Broken-link error exposes raw failure text.');
    assert(box.querySelector('a[href="../create/"]') && box.querySelector('a[href="../examples/"]'), 'Broken-link recovery links are missing.');
    var rect = box.getBoundingClientRect();
    assert(Math.abs(rect.left - (broken.contentWindow.innerWidth - rect.width) / 2) <= 1, 'Broken-link box is not centered.');
    broken.remove();
  });

  await test('creator review keeps message headings on one line and grows the final output', async function () {
    frame.style.width = Math.min(innerWidth, 700) + 'px';
    frame.style.height = '900px';
    var win = await loadCreator();
    var doc = win.document;
    var longOutput = 'First sentence.\n\n' + Array.from({ length: 18 }, function (_, index) { return 'Review paragraph ' + (index + 1) + ' with enough text to occupy a full line in the editor.'; }).join('\n\n');
    doc.getElementById('trace-input').value = traceText({ output: longOutput, human: 'First sentence.' });
    doc.getElementById('review-button').click();
    var messageLabel = doc.querySelector('.review-message-head > span');
    assert(getComputedStyle(messageLabel).whiteSpace === 'nowrap' && messageLabel.getBoundingClientRect().height < 30, 'Message label wraps in the review header.');
    var role = doc.querySelector('.review-message-head select');
    assert(role.getBoundingClientRect().width < role.closest('.review-message-head').getBoundingClientRect().width / 2, 'Role selector crowds the message label.');
    var output = doc.getElementById('edit-final-output');
    assert(output.clientHeight >= output.scrollHeight - 3 && output.clientHeight > 260, 'Final output did not auto-grow to its content.');
    var matchNote = doc.querySelector('.review-match-note');
    assert(matchNote && !matchNote.hidden && matchNote.textContent.indexOf('also appears as a paragraph') >= 0, 'Matching human addition is not explained.');
    output.value = output.value.replace('First sentence.\n\n', ''); output.dispatchEvent(new Event('input', { bubbles: true }));
    assert(matchNote.hidden, 'Human-addition note remained after the published paragraph was removed.');
    frame.style.width = '390px'; win.dispatchEvent(new Event('resize'));
    await new Promise(function (resolve) { setTimeout(resolve, 30); });
    assert(output.clientHeight >= output.scrollHeight - 3, 'Final output clipped after the viewport narrowed.');
    frame.style.width = Math.min(innerWidth, 700) + 'px'; win.dispatchEvent(new Event('resize'));
  });

  await test('creator redacts every reviewed field and blocks reintroduced text', async function () {
    var win = await loadCreator();
    var doc = win.document;
    var secretTrace = traceText({
      title: 'SECRET title', output: 'SECRET final. Second sentence.', unit1: 'SECRET final.',
      message1: 'SECRET message', human: 'SECRET human', legacyPrompt: 'SECRET legacy prompt', legacyReaction: 'SECRET legacy reaction'
    });
    doc.getElementById('trace-input').value = secretTrace;
    doc.getElementById('review-button').click();
    assert(!doc.getElementById('generate-link').disabled, 'Generate was not enabled after valid review.');
    assert(doc.querySelector('[data-unit-prompt]') && doc.querySelector('[data-unit-reaction]'), 'Legacy prompt fields were not reviewable.');
    assert(doc.querySelector('#human-editor textarea'), 'Human additions were not reviewable.');
    var title = doc.getElementById('edit-title');
    title.focus(); title.selectionStart = 0; title.selectionEnd = 6;
    doc.getElementById('redact-button').focus();
    doc.getElementById('redact-button').click();
    var remaining = Array.from(doc.querySelectorAll('.review-redactable')).filter(function (field) { return field.value.indexOf('SECRET') >= 0; });
    assert(remaining.length === 0, 'A reviewed field retained selected text: ' + remaining.map(function (field) { return field.value; }).join(' | '));
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    var params = new URL(doc.getElementById('share-url').value).hash.slice(1);
    var payload = new URLSearchParams(params).get('trace');
    var decoded = await win.Trace.decompressTrace(payload);
    assert(decoded.indexOf('SECRET') < 0, 'The generated link retained redacted text.');
    var output = doc.getElementById('edit-final-output');
    output.value += ' SECRET';
    output.dispatchEvent(new Event('input', { bubbles: true }));
    doc.getElementById('generate-link').click();
    assert(!doc.getElementById('redaction-warning').hidden, 'Reintroduced redacted text did not produce a warning.');
    assert(!doc.getElementById('share-result').classList.contains('open'), 'A link remained available after a redaction leak.');
  });

  await test('failed re-review disables generation instead of retaining stale state', async function () {
    var win = await loadCreator();
    var doc = win.document;
    doc.getElementById('trace-input').value = traceText();
    doc.getElementById('review-button').click();
    assert(!doc.getElementById('generate-link').disabled, 'Valid review did not enable generation.');
    doc.getElementById('trace-input').value = 'not a trace';
    doc.getElementById('review-button').click();
    assert(doc.getElementById('generate-link').disabled, 'Failed review left generation enabled.');
    assert(!doc.getElementById('review').classList.contains('open'), 'Failed review left stale review fields open.');
  });

  await test('empty edited final output cannot generate a mismatched reader link', async function () {
    var win = await loadCreator();
    var doc = win.document;
    doc.getElementById('trace-input').value = traceText();
    doc.getElementById('review-button').click();
    doc.getElementById('edit-final-output').value = '   ';
    doc.getElementById('edit-final-output').dispatchEvent(new Event('input', { bubbles: true }));
    doc.getElementById('generate-link').click();
    assert(!doc.getElementById('creator-error').hidden, 'Empty final output did not show an error.');
    assert(!doc.getElementById('share-result').classList.contains('open'), 'Empty final output generated a link.');
  });

  await test('redaction preserves structural rounds and remaps them by message identity', async function () {
    var win = await loadCreator();
    var doc = win.document;
    doc.getElementById('trace-input').value = traceText({ title: 'dact' });
    doc.getElementById('review-button').click();
    var title = doc.getElementById('edit-title');
    title.focus(); title.selectionStart = 0; title.selectionEnd = 4;
    doc.getElementById('redact-button').click();
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    assert(doc.getElementById('redaction-warning').hidden, 'Text inside [redacted] caused a false leak warning.');

    win = await loadCreator(); doc = win.document;
    var roundsTrace = `TRACE
Project 1
2026
Tool

FINAL OUTPUT:
First sentence.

SESSION RECORD:
[2]
MESSAGE: Wrong message.
ROLE: prompt

[12]
MESSAGE: Correct message.
ROLE: prompt

UNIT RECORD:
[UNIT 1]
TEXT: First sentence.
TYPE: prompted
ROUNDS: 12
END TRACE`;
    doc.getElementById('trace-input').value = roundsTrace;
    doc.getElementById('review-button').click();
    title = doc.getElementById('edit-title');
    title.focus(); title.selectionStart = 8; title.selectionEnd = 9;
    doc.getElementById('redact-button').click();
    var rounds = doc.querySelector('[data-unit-rounds]');
    assert(rounds.value === '12', 'Redaction changed the structural ROUNDS value.');
    assert(!rounds.classList.contains('review-redactable'), 'ROUNDS remained part of content redaction.');
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    var payload = new URLSearchParams(new URL(doc.getElementById('share-url').value).hash.slice(1)).get('trace');
    var decoded = await win.Trace.decompressTrace(payload);
    var shared = win.Trace.parseTrace(decoded);
    assert(win.Trace.messagesForUnit(shared, shared.units[0])[0].message === 'Correct message.', 'ROUNDS remapped to the wrong message.');
    assert(decoded.indexOf('1') < 0, 'A redacted digit survived in generated record numbers.');
    rounds.value = '[redacted]2'; rounds.dispatchEvent(new Event('input', { bubbles: true }));
    doc.getElementById('generate-link').click();
    assert(!doc.getElementById('creator-error').hidden && doc.getElementById('creator-error').textContent.indexOf('malformed rounds') >= 0, 'Malformed ROUNDS were not rejected.');
    assert(!doc.getElementById('share-result').classList.contains('open'), 'A link remained open after malformed ROUNDS.');
    ['[12', '12]', '0', '9007199254740993'].forEach(function (invalid) {
      rounds.value = invalid; rounds.dispatchEvent(new Event('input', { bubbles: true }));
      doc.getElementById('generate-link').click();
      assert(doc.getElementById('creator-error').textContent.indexOf('malformed rounds') >= 0, 'Malformed ROUNDS were accepted: ' + invalid);
      assert(!doc.getElementById('share-result').classList.contains('open'), 'A link opened for malformed ROUNDS: ' + invalid);
    });

    win = await loadCreator(); doc = win.document;
    doc.getElementById('trace-input').value = traceText({ title: 'reaction' });
    doc.getElementById('review-button').click();
    title = doc.getElementById('edit-title');
    title.focus(); title.selectionStart = 0; title.selectionEnd = 8;
    doc.getElementById('redact-button').click();
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    assert(doc.getElementById('redaction-warning').hidden, 'Structural role text was treated as redactable content.');
  });

  await test('loading the sample invalidates stale review and share state', async function () {
    var win = await loadCreator();
    var doc = win.document;
    doc.getElementById('trace-input').value = traceText();
    doc.getElementById('review-button').click();
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    doc.getElementById('load-sample').click();
    await waitFor(function () { return doc.getElementById('trace-input').value.indexOf('The Update') >= 0; });
    assert(doc.getElementById('generate-link').disabled, 'Loading a sample left Generate enabled.');
    assert(!doc.getElementById('review').classList.contains('open'), 'Loading a sample left stale review open.');
    assert(!doc.getElementById('share-result').classList.contains('open'), 'Loading a sample left a stale share link open.');
  });

  await test('legacy unit prompts become Timeline messages in the shared payload', async function () {
    var win = await loadCreator();
    var doc = win.document;
    var legacy = `TRACE\nLegacy\n2026\nTool\n\nFINAL OUTPUT:\nHello.\n\nUNIT RECORD:\n[UNIT 1]\nTEXT: Hello.\nPROMPT: Say hello.\nREACTION: Avoid "Hi".\nTYPE: prompted\nEND TRACE`;
    doc.getElementById('trace-input').value = legacy;
    doc.getElementById('review-button').click();
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    var payload = new URLSearchParams(new URL(doc.getElementById('share-url').value).hash.slice(1)).get('trace');
    var shared = win.Trace.parseTrace(await win.Trace.decompressTrace(payload));
    assert(shared.sessionMessages.length === 2, 'Legacy prompt and reaction were not converted to Timeline messages.');
    assert(shared.units[0].rounds.length === 2, 'Legacy unit does not reference its converted messages.');
    assert(shared.sessionMessages.map(function (message) { return message.role; }).join(',') === 'prompt,reaction', 'Converted legacy message roles are wrong.');
  });

  await test('deleting every message keeps session metadata out of final output', async function () {
    var win = await loadCreator();
    var doc = win.document;
    doc.getElementById('trace-input').value = traceText({ human: 'By hand.' });
    doc.getElementById('review-button').click();
    Array.from(doc.querySelectorAll('.review-message [data-delete]')).forEach(function (button) { button.click(); });
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    var payload = new URLSearchParams(new URL(doc.getElementById('share-url').value).hash.slice(1)).get('trace');
    var shared = win.Trace.parseTrace(await win.Trace.decompressTrace(payload));
    assert(shared.finalOutput === 'First sentence. Second sentence.', 'Empty session metadata leaked into final output.');
    assert(shared.sessionMessages.length === 0, 'Deleted messages returned in the shared payload.');
    assert(shared.humanAdditions[0] === 'By hand.', 'Human additions were lost from an empty session.');
  });

  await test('legacy conversion does not reuse dangling round IDs', async function () {
    var win = await loadCreator();
    var doc = win.document;
    var mixed = traceText()
      .replace('TYPE: prompted\nROUNDS: 1', 'TYPE: prompted\nROUNDS: 2')
      .replace('TEXT: Second sentence.\nTYPE: prompted\nROUNDS: 2', 'TEXT: Second sentence.\nPROMPT: Legacy second paragraph.\nTYPE: prompted');
    doc.getElementById('trace-input').value = mixed;
    doc.getElementById('review-button').click();
    doc.querySelectorAll('.review-message [data-delete]')[1].click();
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    var payload = new URLSearchParams(new URL(doc.getElementById('share-url').value).hash.slice(1)).get('trace');
    var shared = win.Trace.parseTrace(await win.Trace.decompressTrace(payload));
    assert(shared.units[0].rounds.length === 0, 'A dangling round reference attached to the converted legacy prompt.');
    var legacyUnit = shared.units[1];
    var legacyMessages = win.Trace.messagesForUnit(shared, legacyUnit);
    assert(legacyMessages.length === 1 && legacyMessages[0].message === 'Legacy second paragraph.', 'Legacy prompt was linked to the wrong paragraph.');
  });

  await test('blank messages are removed before identity-based round remapping', async function () {
    var win = await loadCreator();
    var doc = win.document;
    var duplicate = `TRACE
Blank message
2026
Tool

FINAL OUTPUT:
First sentence.

SESSION RECORD:
[1]
MESSAGE: Remove me.
ROLE: prompt

[1]
MESSAGE: Keep me.
ROLE: edit

UNIT RECORD:
[UNIT 1]
TEXT: First sentence.
TYPE: prompted
ROUNDS: 1
END TRACE`;
    doc.getElementById('trace-input').value = duplicate;
    doc.getElementById('review-button').click();
    var firstMessage = doc.querySelector('.review-message textarea');
    firstMessage.value = '';
    firstMessage.dispatchEvent(new Event('input', { bubbles: true }));
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    var payload = new URLSearchParams(new URL(doc.getElementById('share-url').value).hash.slice(1)).get('trace');
    var shared = win.Trace.parseTrace(await win.Trace.decompressTrace(payload));
    var messages = win.Trace.messagesForUnit(shared, shared.units[0]);
    assert(messages.length === 1 && messages[0].message === 'Keep me.', 'The paragraph retained a blank or wrong message reference.');
    assert(!shared.warnings.length, 'Blank message removal left a dangling round warning.');
  });

  await test('refilling an emptied message restores its identity and rounds', async function () {
    var win = await loadCreator();
    var doc = win.document;
    var single = `TRACE
Refill message
2026
Tool

FINAL OUTPUT:
First sentence.

SESSION RECORD:
[1]
MESSAGE: Original message.
ROLE: prompt

UNIT RECORD:
[UNIT 1]
TEXT: First sentence.
TYPE: prompted
ROUNDS: 1
END TRACE`;
    doc.getElementById('trace-input').value = single;
    doc.getElementById('review-button').click();
    var message = doc.querySelector('.review-message textarea');
    message.value = '';
    message.dispatchEvent(new Event('input', { bubbles: true }));
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    var payload = new URLSearchParams(new URL(doc.getElementById('share-url').value).hash.slice(1)).get('trace');
    var firstShare = win.Trace.parseTrace(await win.Trace.decompressTrace(payload));
    assert(firstShare.sessionMessages.length === 0 && firstShare.units[0].rounds.length === 0, 'The empty message was not filtered from the payload.');

    message.value = 'Restored message.';
    message.dispatchEvent(new Event('input', { bubbles: true }));
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    payload = new URLSearchParams(new URL(doc.getElementById('share-url').value).hash.slice(1)).get('trace');
    var secondShare = win.Trace.parseTrace(await win.Trace.decompressTrace(payload));
    var linked = win.Trace.messagesForUnit(secondShare, secondShare.units[0]);
    assert(linked.length === 1 && linked[0].message === 'Restored message.', 'The refilled message identity or round was lost.');
  });

  await test('blank linked messages fall back to reviewed legacy prompts', async function () {
    var win = await loadCreator();
    var doc = win.document;
    var legacyFallback = `TRACE
Legacy fallback
2026
Tool

FINAL OUTPUT:
First sentence.

SESSION RECORD:
[12]
MESSAGE: Remove me.
ROLE: prompt

UNIT RECORD:
[UNIT 1]
TEXT: First sentence.
PROMPT: Keep the legacy prompt.
TYPE: prompted
ROUNDS: 12
END TRACE`;
    doc.getElementById('trace-input').value = legacyFallback;
    doc.getElementById('review-button').click();
    var message = doc.querySelector('.review-message textarea');
    message.value = '';
    message.dispatchEvent(new Event('input', { bubbles: true }));
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    var payload = new URLSearchParams(new URL(doc.getElementById('share-url').value).hash.slice(1)).get('trace');
    var shared = win.Trace.parseTrace(await win.Trace.decompressTrace(payload));
    var linked = win.Trace.messagesForUnit(shared, shared.units[0]);
    assert(linked.length === 1 && linked[0].message === 'Keep the legacy prompt.', 'The legacy prompt was not restored to the Timeline.');
    assert(shared.sessionMessages.length === 1 && shared.units[0].rounds.length === 1, 'Legacy fallback left missing Timeline attribution.');
  });

  await test('creator preview uses the same stable message IDs as the shared payload', async function () {
    var win = await loadCreator();
    var doc = win.document;
    doc.getElementById('trace-input').value = traceText();
    doc.getElementById('review-button').click();
    doc.querySelectorAll('.review-message [data-delete]')[0].click();
    doc.getElementById('generate-link').click();
    await waitFor(function () { return doc.getElementById('share-result').classList.contains('open'); });
    var payload = new URLSearchParams(new URL(doc.getElementById('share-url').value).hash.slice(1)).get('trace');
    var shared = win.Trace.parseTrace(await win.Trace.decompressTrace(payload));
    var previewIds = Array.from(doc.querySelectorAll('#creator-preview .trace-message')).map(function (message) { return message.dataset.message; });
    assert(JSON.stringify(previewIds) === JSON.stringify(shared.sessionMessages.map(function (message) { return message.uid; })), 'Preview message IDs differ from the shared reader.');
  });

  document.getElementById('status').textContent = failures.length ? failures.length + ' browser tests failed.' : 'All browser tests passed.';
  document.body.dataset.status = failures.length ? 'failed' : 'passed';
  if (failures.length) document.body.dataset.failures = failures.join(' | ');
})();
