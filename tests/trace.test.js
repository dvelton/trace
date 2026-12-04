const test = require('node:test');
const assert = require('node:assert/strict');
const Trace = require('../assets/trace.js');

const base = `---
TRACE
Example
December 2026
Claude
---

FINAL OUTPUT:
First paragraph.

Second paragraph.

---

SESSION RECORD:

[1]
MESSAGE: Write this.
ROLE: prompt

[2]
MESSAGE: Remove "very exciting".
ROLE: reaction

---

UNIT RECORD:

[UNIT 1]
TEXT: First paragraph.
TYPE: prompted
ROUNDS: 1, 2

[UNIT 2]
TEXT: Second paragraph.
TYPE: human (typed)

---
END TRACE`;

test('parses current ROUNDS documents and normalizes types', () => {
  const trace = Trace.parseTrace(base);
  assert.equal(trace.title, 'Example');
  assert.deepEqual(trace.units[0].rounds, [1, 2]);
  assert.equal(trace.units[1].type, 'human');
  assert.deepEqual(Trace.messagesForUnit(trace, trace.units[0]).map(m => m.id), [1, 2]);
});

test('supports legacy PROMPT and REACTION units without a session record', () => {
  const legacy = `TRACE
Legacy
2025

FINAL OUTPUT:
Hello.

UNIT RECORD:
[UNIT 1]
TEXT: Hello.
PROMPT: Say hello.
REACTION: Not "Hi".
TYPE: prompted
END TRACE`;
  const trace = Trace.parseTrace(legacy);
  assert.equal(trace.units[0].prompt, 'Say hello.');
  assert.deepEqual(Trace.messagesForUnit(trace, trace.units[0]).map(m => m.role), ['prompt', 'reaction']);
});

test('tolerates markdown labels, bullets, fences, intro, and outro', () => {
  const wrapped = `Some introduction from the model.
\`\`\`text
---
**TRACE**
Wrapped
Today
Copilot
---
## FINAL OUTPUT:
Line one.

---

Line two after a horizontal rule.

## SESSION RECORD
### [1]
- **MESSAGE:** Keep the rule.
- **ROLE:** prompt

## UNIT RECORD
### [UNIT 1]
- **TEXT:** Line one.
- **TYPE:** prompted
- **ROUNDS:** 1
---
**END TRACE**
\`\`\`
Extra explanation after the Trace.`;
  const trace = Trace.parseTrace(wrapped);
  assert.equal(trace.title, 'Wrapped');
  assert.match(trace.finalOutput, /Line two after a horizontal rule/);
  assert.equal(trace.sessionMessages[0].message, 'Keep the rule.');
});

test('preserves indentation and field-like text inside messages where possible', () => {
  const raw = base.replace('Write this.', 'Write this:\n  indented line\nROLE: this is part of my prompt');
  const trace = Trace.parseTrace(raw);
  assert.match(trace.sessionMessages[0].message, /  indented line/);
  assert.match(trace.sessionMessages[0].message, /ROLE: this is part/);
  assert.equal(trace.sessionMessages[0].role, 'prompt');
});

test('treats None human additions as empty and ignores trailing scalar text', () => {
  const raw = base.replace('---\n\nUNIT RECORD:', '[HUMAN ADDITIONS]\nTEXT: None\n\n---\n\nUNIT RECORD:')
    .replace('ROLE: reaction', 'ROLE: reaction\nstray text')
    .replace('TYPE: prompted\nROUNDS:', 'TYPE: prompted\nstray text\nROUNDS:');
  const trace = Trace.parseTrace(raw);
  assert.deepEqual(trace.humanAdditions, []);
  assert.equal(trace.sessionMessages[1].role, 'reaction');
  assert.equal(trace.units[0].type, 'prompted');
});

test('escapes text and attributes used by the renderer', () => {
  const payload = `"><img src=x onerror=alert(1)>`;
  assert.equal(Trace.escapeHtml(payload), '&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
  assert.doesNotMatch(Trace.markdownBlocks(`[x](javascript:alert(1)) ${payload}`)[0].html, /<img|javascript:/i);
});

test('duplicate unit ids receive unique internal ids', () => {
  const raw = base.replace('[UNIT 2]', '[UNIT 1]');
  const trace = Trace.parseTrace(raw);
  assert.notEqual(trace.units[0].uid, trace.units[1].uid);
});

test('compression round trip preserves Unicode Trace text', async () => {
  const compressed = await Trace.compressTrace(base + '\nCurly: “yes”');
  const decompressed = await Trace.decompressTrace(compressed);
  assert.equal(decompressed, base + '\nCurly: “yes”');
});

test('opens legacy uncompressed hash payloads', async () => {
  const text = base + '\nLegacy ✓';
  const payload = Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(await Trace.decompressTrace('0' + payload), text);
});

test('serialization uses ROUNDS and omits copied legacy text when rounds exist', () => {
  const trace = Trace.parseTrace(base);
  trace.units[0].prompt = 'legacy copy';
  const serialized = Trace.serializeTrace(trace);
  assert.match(serialized, /ROUNDS: 1, 2/);
  assert.doesNotMatch(serialized, /legacy copy/);
});

test('section separators do not leak or multiply across round trips', () => {
  const first = Trace.parseTrace(base);
  assert.doesNotMatch(first.finalOutput, /^---$|\n---$/m);
  const second = Trace.parseTrace(Trace.serializeTrace(first));
  const third = Trace.parseTrace(Trace.serializeTrace(second));
  assert.equal(second.finalOutput, first.finalOutput);
  assert.equal(third.finalOutput, first.finalOutput);
});

test('preserves code fences inside final text and verbatim messages', () => {
  const raw = base
    .replace('First paragraph.', '```js\nconst value = 1;\n```')
    .replace('Write this.', 'Use this code:\n```js\nconst value = 1;\n```');
  const trace = Trace.parseTrace(raw);
  assert.match(trace.finalOutput, /```js/);
  assert.match(trace.sessionMessages[0].message, /```js/);
});

test('does not treat a bare number inside a message as a record marker', () => {
  const raw = base.replace('Write this.', 'Use this number:\n42\nthen continue.');
  const trace = Trace.parseTrace(raw);
  assert.match(trace.sessionMessages[0].message, /42\nthen continue/);
});

test('renders safe Markdown links without placeholder leakage', () => {
  const html = Trace.markdownBlocks('[Trace format](https://example.com/)')[0].html;
  assert.match(html, /<a href="https:\/\/example\.com\/"/);
  assert.doesNotMatch(html, /TRACE.*LINK|§§/);
});
