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

test('prefers canonical section boundaries over headings in final prose', () => {
  const raw = `---
TRACE
Heading prose
2026
Tool
---
FINAL OUTPUT:
Opening paragraph.

## Session Record
This heading is part of the published piece.

SESSION RECORD:
[1]
MESSAGE: Keep the heading.
ROLE: prompt

UNIT RECORD:
[UNIT 1]
TEXT: Opening paragraph.
TYPE: prompted
ROUNDS: 1
END TRACE`;
  const trace = Trace.parseTrace(raw);
  assert.match(trace.finalOutput, /## Session Record\nThis heading is part/);
  assert.equal(trace.sessionMessages[0].message, 'Keep the heading.');
});

test('preserves Markdown in message values and keeps required None text', () => {
  const raw = base
    .replace('MESSAGE: Write this.', 'MESSAGE: **Keep the greeting**')
    .replace('MESSAGE: Remove "very exciting".', 'MESSAGE: None')
    .replace('TEXT: Second paragraph.', 'TEXT: None');
  const trace = Trace.parseTrace(raw);
  assert.equal(trace.sessionMessages[0].message, '**Keep the greeting**');
  assert.equal(trace.sessionMessages[1].message, 'None');
  assert.equal(trace.units[1].text, 'None');
});

test('strips emphasis only from bold field labels', () => {
  const raw = base.replace('MESSAGE: Write this.', '**MESSAGE**: **Write this**');
  assert.equal(Trace.parseTrace(raw).sessionMessages[0].message, '**Write this**');
});

test('uses the first structurally supported relaxed section boundaries', () => {
  const raw = `TRACE
Relaxed
2026
Tool

FINAL OUTPUT:
Opening.

## Session Record
[1]
MESSAGE: Keep this literal label in the prompt:\nSESSION RECORD:
ROLE: prompt

## Unit Record
[UNIT 1]
TEXT: Opening.
TYPE: prompted
ROUNDS: 1
END TRACE`;
  const trace = Trace.parseTrace(raw);
  assert.equal(trace.sessionMessages.length, 1);
  assert.match(trace.sessionMessages[0].message, /SESSION RECORD:/);
  assert.equal(trace.units.length, 1);
});

test('recognizes canonical empty session records', () => {
  const raw = `TRACE
Empty session
2026
Tool

FINAL OUTPUT:
Hello.

SESSION RECORD:
[HUMAN ADDITIONS]
TEXT: Added by hand.

UNIT RECORD:
[UNIT 1]
TEXT: Hello.
TYPE: human
END TRACE`;
  const trace = Trace.parseTrace(raw);
  assert.equal(trace.finalOutput, 'Hello.');
  assert.equal(trace.sessionMessages.length, 0);
  assert.deepEqual(trace.humanAdditions, ['Added by hand.']);
});

test('ignores record-shaped section examples inside final-text code fences', () => {
  const raw = base.replace('First paragraph.', 'Before.\n\n```text\n## SESSION RECORD\n[9]\nMESSAGE: Example only.\nROLE: prompt\n```\n\nAfter.');
  const trace = Trace.parseTrace(raw);
  assert.match(trace.finalOutput, /Example only/);
  assert.deepEqual(trace.sessionMessages.map(message => message.id), [1, 2]);
});

test('assigns every sentence-level unit that overlaps one paragraph block', () => {
  const trace = Trace.parseTrace(base.replace('First paragraph.', 'First sentence. Second sentence.')
    .replace('TEXT: First paragraph.', 'TEXT: First sentence.')
    .replace('[UNIT 2]\nTEXT: Second paragraph.', '[UNIT 2]\nTEXT: Second sentence.'));
  const assignments = Trace.assignUnits(trace, Trace.markdownBlocks(trace.finalOutput));
  assert.deepEqual(assignments[0].units.map(unit => unit.id), [1, 2]);
});

test('pushback spotlight ignores contractions and preserves quote characters', () => {
  const html = Trace.spotlightPushback(`That's fine. Remove 'bad phrase', 'don't say this', “worse phrase”, and ‘we’re done’.`);
  assert.match(html, /That&#39;s fine/);
  assert.match(html, /&#39;<span class="trace-rejected"><del>bad phrase<\/del><\/span>&#39;/);
  assert.match(html, /<del>don&#39;t say this<\/del>/);
  assert.match(html, /“<span class="trace-rejected"><del>worse phrase<\/del><\/span>”/);
  assert.match(html, /‘<span class="trace-rejected"><del>we’re done<\/del><\/span>’/);
  assert.equal((html.match(/trace-rejected/g) || []).length, 4);
});

test('restores Markdown links containing replacement tokens literally', () => {
  const html = Trace.markdownBlocks('[query](https://example.com/?q=$&)')[0].html;
  assert.match(html, /href="https:\/\/example\.com\/\?q=\$&amp;"/);
  assert.doesNotMatch(html, /§§TRACE/);
});

test('Markdown export indents raw prompt text as literal content', () => {
  const trace = Trace.parseTrace(base.replace('Write this.', '<script>alert(1)</script> **bold**'));
  const markdown = Trace.markdownExport(trace);
  assert.match(markdown, /    <script>alert\(1\)<\/script> \*\*bold\*\*/);
  assert.doesNotMatch(markdown, /\n<script>/);
});

test('standalone HTML wraps prose blocks in paragraph elements', () => {
  const html = Trace.standaloneHtml(Trace.parseTrace(base));
  assert.match(html, /<article class="text"><p>First paragraph\.<\/p><p>Second paragraph\.<\/p><\/article>/);
});
