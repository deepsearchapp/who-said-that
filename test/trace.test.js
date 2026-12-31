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
