import test from 'node:test'
import assert from 'node:assert/strict'
import { trace } from '../src/trace.js'

function check(texts, options = {}) {
  return trace(Object.entries(texts).map(([id, text]) => ({id, text})), {
    query: 'Water is safe', from: 'news', primary: 'record', ...options
  })
}

test('loops terminate and missing references are reported', () => {
  const r = check({news:'Water is safe [@wire]', wire:'Water is safe [@news] [@lost] [copy](record.txt)', record:'Water is safe'})
  assert.equal(r.primaryResult, 'verbatim')
  assert.deepEqual(r.sources.at(-1).path, ['news', 'wire', 'record'])
  assert.deepEqual(r.missing, ['lost'])
})

test('a mention in another paragraph cannot connect the quote', () => {
  const r = check({news:'Water is safe\n\nOther topic [@record]', record:'Water is safe'})
  assert.equal(r.primaryResult, 'unlinked')
  assert.equal(r.sources[1].match, 'verbatim')
})

test('identical words inside a denial retain context', () => {
  const r = check({news:'Water is safe [@record]', record:'We reject the claim “Water is safe”.'})
  assert.match(r.sources[1].context, /reject/)
})

test('the first occurrence owns the path and repeat count', () => {
  const r = check({news:'Water is safe.\n\nWater is safe [@record]', record:'Water is safe.'})
  assert.equal(r.sources[0].exactCount, 2)
  assert.equal(r.primaryResult, 'unlinked')
})

test('a wrapped literal beats an earlier near match and respects CRLF', () => {
  const r = check({news:'Water is safe [@record]', record:'Water is unsafe.\r\n\r\nDetails\r\n Water   is\r\n safe.'})
  assert.deepEqual(r.sources[1].lines, [4,5])
  assert.equal(r.primaryResult, 'verbatim')
})

test('HTTPS citations resolve against supplied captions without fetching', () => {
  const r = check({news:'Water is safe [report](https://example.org/test#water)', record:'Source: https://example.org/test\nWater is safe.'})
  assert.equal(r.primaryResult, 'verbatim')
  assert.deepEqual(r.sources[1].lines, [2,2])
  assert.deepEqual(r.missing, [])
})

test('file links count with a directory or a title', () => {
  for (const link of ['../records/record.txt', '/srv/record.md#vote', 'record.txt "The record"', "./a/record.txt 'x'"]) {
    const r = check({news:'Water is safe [report](' + link + ')', record:'Water is safe.'})
    assert.equal(r.primaryResult, 'verbatim', link)
    assert.deepEqual(r.missing, [])
  }
  const lost = check({news:'Water is safe [report](../records/lost.txt "Lost")', record:'Water is safe.'})
  assert.equal(lost.primaryResult, 'unlinked')
  assert.deepEqual(lost.missing, ['lost'])
})

test('a web address is not a link to a local file', () => {
  for (const link of ['http://example.org/record.txt', '//example.org/record.txt', 'https://example.org/record.txt', 'page?file=a/record.txt'])
    assert.equal(check({news:'Water is safe [report](' + link + ')', record:'Water is safe.'}).primaryResult, 'unlinked', link)
  const r = check({news:'Water is safe [report](https://example.org/test "Report")', record:'Source: https://example.org/test\nWater is safe.'})
  assert.equal(r.primaryResult, 'verbatim')
})

test('reject ambiguous captures and credentialed labels', () => {
  const text = 'Source: https://example.org/\nWater is safe.'
  assert.throws(() => check({news:text, record:text}), /Duplicate/)
  assert.throws(() => check({news:text.replace('example','someone@example'), record:text}), /credentials/)
})

test('no match does not become an attribution', () => {
  const r = check({news:'Water is safe [@record]', record:'The air is cold.'})
  assert.equal(r.primaryResult, 'none')
})

test('a partial number is not a quote', () => {
  const r = check({news:'Fees are $20 [@record]', record:'Fees are $20.99.'}, {query:'Fees are $20'})
  assert.equal(r.primaryResult, 'candidate')
  assert.deepEqual(r.sources[1].edits.map(e => e.word), ['20','20.99'])
  assert.ok(r.sources[1].edits.every(e => e.flag === 'quantity-or-symbol'))
})

test('literal punctuation, Unicode boundaries and case', () => {
  const r = check({news:'(Café + tea) [@record]', record:'Café + teapot. café + tea.'}, {query:'Café + tea'})
  assert.equal(r.sources[0].match, 'verbatim')
  assert.equal(r.primaryResult, 'candidate')
})

test('straight and curly quotes are the same text', () => {
  const r = check({news:'They said "we can\'t open it" [@record]', record:'They said “we can’t\nopen it” today.'},
    {query:'They said "we can\'t open it"'})
  assert.equal(r.primaryResult, 'verbatim')
  assert.equal(r.sources[1].passage, 'They said “we can’t open it”')
  assert.deepEqual(r.sources[1].lines, [1,2])
})

test('a curly apostrophe is not an edit', () => {
  const r = check({news:'We don\'t expect the old bridge to open [@record]', record:'We don’t expect the bridge to open.'},
    {query:'We don\'t expect the old bridge to open'})
  assert.equal(r.primaryResult, 'candidate')
  assert.deepEqual(r.sources[1].edits, [{in: 'query', word: 'old', flag: null}])
})

test('claim mode admits lower overlap', () => {
  const docs = {news:'Local trains run less often [@record]', record:'Local trains depart hourly.'}
  const query = 'Local trains run less often'
  assert.equal(check(docs,{query}).primaryResult, 'none')
  assert.equal(check(docs,{query,claim:true}).primaryResult, 'candidate')
})

test('prefer shorter paths, independent of input order', () => {
  const r = check({record:'Water is safe', wire:'Water is safe [@record]', news:'Water is safe [@wire] [@record]'})
  assert.deepEqual(r.sources[0].path, ['news','record'])
})
test('unknown HTTPS links are leads only, and cannot grant a path', () => {
  const r = check({news:'Water is safe [link](https://example.org/report#x)', record:'Water is safe'})
  assert.equal(r.primaryResult, 'unlinked')
  assert.deepEqual(r.missing, ['https://example.org/report'])
})

function find(text, query, options) {
  const [source] = trace([{id: 'record', text, ...options}], {query}).sources
  return {...source, changes: source.edits?.map(e => (e.in === 'source' ? '+' : '-') + e.word).join(' ')}
}
const markdown = {markdown: true}

test('Markdown syntax is not part of the words', () => {
  const same = {
    'The chair said:\n\n> The bridge will not\n> reopen on Friday.': 'The bridge will not reopen on Friday.',
    'The bridge will **not** reopen on *Friday*.': 'The bridge will not reopen on Friday.',
    'The [old bridge](https://example.org/bridge "Map") stays `closed`.': 'The old bridge stays closed.',
    'The [old bridge][map] stays closed[^1].\n\n[map]: https://example.org/': 'The old bridge stays closed.',
    'Lifts &amp; stairs cost 5 \\* 3 dollars.': 'Lifts & stairs cost 5 * 3 dollars.',
    '- The library opens late.\n- The pool stays closed.': 'The library opens late. The pool stays closed.'
  }
  for (const [text, query] of Object.entries(same)) assert.equal(find(text, query, markdown).match, 'verbatim', text)
  const found = find('Notes\n\n> The bridge will **not**\n> reopen on Friday.', 'will not reopen on Friday', markdown)
  assert.deepEqual([found.lines, found.passage], [[3, 4], 'will not reopen on Friday'])
  assert.match(found.context, /\*\*not\*\*/)
  assert.equal(find('The result is 2*x plus 3*y.', 'The result is 2x plus 3y.').match, 'candidate')
  const names = 'Please rename some_file_name in the folder.'
  assert.equal(find(names, names, markdown).match, 'verbatim')
  assert.equal(find(names, names.replaceAll('_', ''), markdown).match, 'candidate')
})

test('a quote can cross a page and a line that ends in a hyphen', () => {
  const page = (n, text) => `City Council\n\n${n}\n\n${text}\n\n\nMeeting record                [Page ${n}]\n\f`
  const text = page(1, 'The council met.') + page(2, 'The bridge will not re-\nopen before the well-\nknown inspec-') +
    page(3, 'tors return on Monday.\n4).') + page(4, 'The end.')
  const found = find(text, 'The bridge will not reopen before the well-known inspectors return on Monday.')
  assert.equal(found.match, 'verbatim')
  assert.deepEqual(found.lines, [13, 23])
  assert.equal(find(text, 'return on Monday. 4). The end.').match, 'verbatim')
})

test('a quote can run over paragraphs and keeps their citations', () => {
  const r = check({news:'Water is safe [@wire].\n\nThe taps reopen today [@record].', wire:'Rain', record:'Water is safe.\n\nThe taps reopen today.'},
    {query: 'Water is safe. The taps reopen today.'})
  assert.equal(r.primaryResult, 'verbatim')
  assert.deepEqual(r.sources[0].references, ['wire', 'record'])
  assert.deepEqual(r.sources[2].lines, [1, 3])
})

test('a changed word does not hide a long quote', () => {
  const text = 'We inspected the bridge in March. The deck is sound. Two cables must be replaced. ' +
    'The work will take six weeks. Buses will use the northern crossing until then.'
  const found = find(text, text.replace('six', 'ten'))
  assert.deepEqual([found.match, found.changes], ['candidate', '-ten +six'])
})

test('only words inside the quoted passage are changes', () => {
  const text = 'After a long debate on Tuesday the council agreed that the old bridge must stay closed until the cables are replaced.'
  const found = find(text, 'the old bridge will stay closed until the cables are replaced')
  assert.deepEqual([found.passage, found.changes], ['the old bridge must stay closed until the cables are replaced.', '-will +must'])
  assert.equal(find(text, 'the old bridge must stay open').changes, '-open +closed')
})

test('the marks around a quote belong to the text that quotes it', () => {
  const text = 'He said: “We call it the ‘sleeping giant’ — it never opens.” She agreed.'
  for (const query of ['“We call it the ‘sleeping giant’ — it never opens,”', "We call it the 'sleeping giant' - it never opens.",
    '"We call it the "sleeping giant" -- it never opens".'])
    assert.equal(find(text, query).match, 'verbatim', query)
  assert.equal(find('Is the bridge open? No.', 'The bridge is open.').match, 'candidate')
  assert.equal(find('Will the bridge open?', 'Will the bridge open.').match, 'candidate')
})

test('a full stop cannot hide the rest of the sentence', () => {
  const found = find('The bridge will reopen on Friday, unless it rains. Buses run.', 'The bridge will reopen on Friday.')
  assert.deepEqual([found.match, found.marks], ['abridged', [{mark: '.', source: 'unless it rains.'}]])
  assert.equal(find('The bridge will reopen on Friday, unless it rains.', 'The bridge will reopen on Friday').match, 'verbatim')
})

test('dots and brackets show what the source says there', () => {
  const text = 'The bridge will not reopen on Friday. It needs new cables. Buses use the northern crossing.'
  const marks = (query, source = text) => {
    const found = find(source, query)
    return [found.match, ...found.marks.map(m => m.mark + ' = ' + m.source)]
  }
  assert.deepEqual(marks('The bridge will … reopen on Friday.'), ['abridged', '… = not'])
  assert.deepEqual(marks('[The crossing] will not reopen on Friday. . . . Buses use the [other] crossing.'),
    ['abridged', '[The crossing] = The bridge', '… = It needs new cables', '[other] = northern'])
  assert.deepEqual(marks('It need[ed] new cables.'), ['abridged', 'need[ed] = needs'])
  assert.deepEqual(marks('[t]he bridge will not reopen [sic] on Friday'), ['verbatim'])
  assert.deepEqual(marks('The bridge will … open on Friday.'), ['candidate', '… = not'])
  assert.deepEqual(marks('as defined in [RFC2119] and [RFC8174]', 'Read as defined in [RFC2119] and [RFC8174].'), ['verbatim'])
})

test('a footnote number is not a word, but a changed number is a change', () => {
  assert.equal(find('The bridge stays closed.12 Buses run.[13] Trams stop.', 'The bridge stays closed. Buses run. Trams stop.').match, 'verbatim')
  assert.equal(find('The rules in Art.6 of the treaty apply.', 'The rules in Art.5 of the treaty apply.').changes, '-Art.5 +Art.6')
})
