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

test('a label such as [1] leads to what a list in the same file says it stands for', () => {
  const record = 'Source: https://example.org/test\nWater is safe.'
  for (const news of [
    'Water is safe [1].\n\n[1] City report, https://example.org/test.',
    'Water is safe [1].\r\n\r\nSources\r\n\r\n1. Talk, 2 May\r\n\r\n1. [Report](https://example.org/test), 2 May',
    'Water is safe [2, 1][3].\n\n1) record.txt\n2) Interview\n3) Notes, lost in 2020',
    'Water is safe.[^1]\n\n[^1]: The [report](record.txt) of the city',
    'Water is safe [as tested][r].\n\n[r]: <https://example.org/\n    test> "Report"',
    'The city says [1]:\n\n> Water is safe.\n\n[1] [@record]'
  ]) {
    const r = check({news, record})
    assert.deepEqual([r.primaryResult, r.missing], ['verbatim', []], news)
  }
  const apart = check({news:'Water is safe.\n\nTaps reopen [1].\n\n[1] record.txt', record})
  assert.deepEqual([apart.primaryResult, apart.sources[0].references], ['unlinked', []])
})

test('RFC numbers count in every spelling, and the title of a source is not its number', () => {
  for (const news of ['Water is safe (RFC 7).', 'Water is safe (RFC-7).', 'Water is safe [RFC0007].', 'Water is safe, see RFC #7.',
    'Water is safe [W:1].\n\n   [W:1]  A. Lee, "Comments on RFC 6", RFC-7,\n          May 1970.'])
    assert.deepEqual(check({news, rfc7:'Water is safe.'}, {primary: 'rfc7'}).sources[0].references, ['rfc7'], news)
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

test('a page number can stand right below the text or above it', () => {
  const parts = ['The council met.\nThe bridge will not re-', 'open before the inspec-', 'tors return in the year', '2031. We thank\nyou.']
  const quote = 'The bridge will not reopen before the inspectors return in the year 2031. We thank you.'
  for (const page of [(n, text) => `${text}\n- ${n} -\n\f`, (n, text) => `Page ${n}\n${text}\n\f`]) {
    const found = find(parts.map((text, k) => page(k + 9, text)).join(''), quote)
    assert.equal(found.match, 'verbatim')
    assert.match(found.context, /council met/)
  }
  // Other numbers at the end of a page belong to the text.
  const years = 'The bridge was built in\n1931\n\fand rebuilt in\n1987\n\fafter the flood.'
  assert.equal(find(years, 'The bridge was built in 1931 and rebuilt in 1987 after the flood.').match, 'verbatim')
  assert.equal(find(years, 'The bridge was built in and rebuilt in').match, 'candidate')
})

test('a quote can run over paragraphs and keeps their citations', () => {
  const r = check({news:'Water is safe [@wire].\n\nThe taps reopen today [@record].', wire:'Rain', record:'Water is safe.\n\nThe taps reopen today.'},
    {query: 'Water is safe. The taps reopen today.'})
  assert.equal(r.primaryResult, 'verbatim')
  assert.deepEqual(r.sources[0].references, ['wire', 'record'])
  assert.deepEqual(r.sources[2].lines, [1, 3])
})

test('a passage in an RFC or a Markdown file names its section', () => {
  const rfc = `RFC 7          Water

Abstract

   Tap water.

Table of Contents

   1.  Rules ................................................. 2
     1.1.  Taps

1.  Rules

   Use taps.

   1.1  Taps

      Open the tap.

Lee                                                            [Page 1]
\f
RFC 7                            Water                          May 1970

      1. Turn it.

      1.1.1  Cold
         taps

         Water is safe.

Appendix A. Notes

   Water is wet.

Acknowledgments

   Thanks to Ann.
`
  const section = query => check({rfc7: rfc}, {query, from: undefined, primary: 'rfc7'}).sources[0].section
  assert.deepEqual(['Tap water', 'Use taps', 'Open the tap', 'Turn it', 'Water is safe', 'Water is wet', 'Thanks to Ann'].map(section),
    ['Abstract', '1. Rules', '1.1 Taps', '1.1 Taps', '1.1.1 Cold', 'Appendix A. Notes', 'Acknowledgments'])
  assert.equal(find(rfc, 'Water is safe').section, null)
  const text = 'Water is wet.\n\n# Report #\n\n```\n# Water is code\n```\n\n## The **taps**\n\nWater is safe.'
  assert.equal(find(text, 'Water is safe', markdown).section, 'The **taps**')
  assert.equal(find(text, 'Water is code', markdown).section, 'Report')
  assert.equal(find(text, 'Water is wet', markdown).section, null)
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

test('a footnote before the full stop does not make the sentence go on', () => {
  for (const note of ['[1]', '[1][2]', '[1],[2]', ' [12]', '[1, 2]', '[3-5]', '[^a]', '[@record]', '[note 1]', '[N 2]'])
    assert.equal(find(`Le pont ne rouvrira pas${note}. Il pleut.`, 'Le pont ne rouvrira pas.').match, 'verbatim', note)
  assert.equal(find('Le pont va-t-il rouvrir[1] ?', 'Le pont va-t-il rouvrir.').match, 'candidate')
  assert.deepEqual(find('The bridge will open [in 2030]. It rains.', 'The bridge will open.').marks, [{mark: '.', source: '[in 2030].'}])
  assert.deepEqual(find('The bridge will open[1] on Friday.', 'The bridge will open.').marks, [{mark: '.', source: '[1] on Friday.'}])
  assert.deepEqual(find('She says that they open[s].', 'She says that they open.').marks, [{mark: '.', source: '[s].'}])
})

test('footnotes that count up are not part of a sentence', () => {
  const text = 'The bridge[1] opened in 1931,[2][3] and its towers[note 1] are of stone.[a] It closed[4],[5] in May.'
  for (const query of ['The bridge opened in 1931, and its towers are of stone. It closed in May.', text])
    assert.equal(find(text, query).match, 'verbatim', query)
  assert.equal(find('پل[۱] باز نمی‌شود.[۲] باران[۳] می‌آید.', 'پل باز نمی‌شود. باران می‌آید.').match, 'verbatim')
  const linked = 'The bridge[[1]](#note-1) opened in 1931,[\\[2\\]](https://example.org/bridge#note-2),[[3]](#note-3) and [1931](https://example.org/1931) was cold.'
  assert.equal(find(linked, 'The bridge opened in 1931, and 1931 was cold.', markdown).match, 'verbatim')
  // The place in a list is a part of the text, and so are the letters that an editor adds.
  for (const [source, query] of [['Set x[1] first, then x[2] and x[3].', 'Set x first, then x and x.'], ['Use a[0], b[1] and c[2].', 'Use a, b and c.'],
    ['They open[s] it.[1] It rains.[2] It snows.[3]', 'They open it.'], ['As shown in [1] and [2], it opens.[3]', 'As shown in and, it opens.']])
    assert.notEqual(find(source, query).match, 'verbatim', source)
})

test('a quotation that ends with the quote is whole, even if the sentence goes on', () => {
  for (const [text, query] of [['“It opens on Friday,” she said.', 'It opens on Friday.'], ["'It opens on Friday', she said.", 'It opens on Friday.'],
    ['„Es öffnet am Freitag“, sagte sie.', '„Es öffnet am Freitag.“'], ['« Il ouvre vendredi », a-t-elle dit.', 'Il ouvre vendredi.']])
    assert.equal(find(text, query).match, 'verbatim', text)
  const more = (text, query) => find(text, query).marks
  assert.deepEqual(more('“It opens on Friday,” she said, “unless it rains.”', 'It opens on Friday.'), [{mark: '.', source: 'she said, “unless it rains.”'}])
  assert.deepEqual(more('He called it “a success,” but it failed.', 'He called it "a success."'), [{mark: '.', source: 'but it failed.'}])
  assert.deepEqual(more("They met the workers' new boss.", 'They met the workers.'), [{mark: '.', source: 'new boss.'}])
})

test('quotation marks are the same text in every language', () => {
  for (const text of ['Arndt sagt: „Das Bad öffnet.“ Alle klatschen.', 'Arndt sagt: »Das Bad öffnet.« Alle klatschen.', 'Arndt sagt: « Das Bad öffnet. » Alle klatschen.'])
    for (const query of ['Arndt sagt: "Das Bad öffnet." Alle klatschen', text, text.replace(/[„“«»] ?| ?»/gu, '’'), '„Das Bad öffnet.“', '« Das Bad öffnet. »'])
      assert.equal(find(text, query).match, 'verbatim', text + ' ' + query)
  assert.equal(find('Le pont va-t-il rouvrir ?', 'Le pont va-t-il rouvrir.').match, 'candidate')
})

test('a changed sentence shows what the quote left out at either end', () => {
  const text = 'She explained: “If the filters pass, we can reopen the pool on 2 May, and prices stay the same until fall.” Then she left.'
  const found = find(text, 'We reopen the pool on 2 May, and prices stay the same.')
  assert.deepEqual([found.match, found.marks], ['candidate', [{mark: 'W', source: '“If the filters pass,'}, {mark: '.', source: 'until fall.”'}]])
  assert.deepEqual(find(text, 'reopen the old pool on 2 May').marks, [])
  assert.deepEqual(find(text, 'If the filters fail, we can reopen the pool on 2 May').marks, [])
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

// Minutes in Japanese, Chinese and Thai. Lines end in the middle of a word, and ２０１６ has digits of double width.
const japanese = '議事録\n\n東京都の知事は「橋は金曜日に再\n開しない」と述べた。検査は月曜日に\n行われる。10万人が利用する橋は２０１６年に\nできた[1]。OpenAIは橋の模型を作った。'
const chinese = '市长说：“桥不会在周五重新开放。”检查将于周一进行。'
const thai = 'สะพานจะไม่เปิดอีกครั้งในวันศุกร์ ผู้ตรวจสอบจะกลับมาในวันจันทร์'

test('a quote can be in a language without spaces between words', () => {
  for (const [text, ...queries] of [
    [japanese, '橋は金曜日に再開しない', '「橋は金曜日に再開しない。」', '東京都の知事は', '検査は月曜日に行われる。', '10万人が利用する橋は2016年にできた。', '利用する橋は 2016 年に'],
    [chinese, '桥不会在周五重新开放', '「桥不会在周五重新开放。」', '检查将于周一进行。'],
    [thai, 'สะพานจะไม่เปิดอีกครั้งในวันศุกร์', 'สะพาน จะไม่เปิดอีกครั้ง ในวันศุกร์'],
    ['ຂົວຈະບໍ່ເປີດໃນວັນສຸກ', 'ຂົວຈະບໍ່ເປີດ'], ['ស្ពាននឹងមិនបើកនៅថ្ងៃសុក្រ', 'ស្ពាននឹងមិនបើក'], ['တံတားကို သောကြာနေ့တွင် ပြန်မဖွင့်ပါ', 'တံတားကို သောကြာနေ့တွင်']
  ]) for (const query of queries) assert.equal(find(text, query).match, 'verbatim', query)
  const found = find(japanese, '橋は金曜日に再開しない')
  assert.deepEqual([found.lines, found.passage], [[3, 4], '橋は金曜日に再開しない'])
  assert.match(found.context, /「橋は金曜日に再開しない」と述べた。/)
})

test('changed words in a language without spaces are shown whole', () => {
  for (const [text, query, changes] of [
    [japanese, '橋は金曜日に再開する', '-する +しない'], [japanese, '検査は火曜日に行われる。', '-火曜日 +月曜日'], [japanese, '20万人が利用する橋は', '-20万 +10万'],
    [chinese, '桥将在周五重新开放', '-将 +不会'], [thai, 'สะพานจะเปิดอีกครั้งในวันศุกร์', '+ไม่']
  ]) assert.deepEqual([find(text, query).match, find(text, query).changes], ['candidate', changes], query)
  const marks = query => [find(japanese, query).match, ...find(japanese, query).marks.map(m => m.mark + ' = ' + m.source)]
  for (const mark of ['…', '（中略）', '［…］']) assert.deepEqual(marks(`橋は${mark}再開しない`), ['abridged', '… = 金曜日に'])
  assert.deepEqual(marks('橋は金曜日に。'), ['abridged', '. = 再開しない」と述べた。'])
})

test('a part of a longer word is not a quote, with or without spaces', () => {
  // 京都 is Kyoto and 東京都 is Tokyo.
  for (const query of ['京都の知事は', 'AIは橋の模型を作った', '0万人が利用する橋は']) assert.equal(find(japanese, query).match, 'candidate', query)
  assert.equal(find(japanese, '東京都の知事').match, 'verbatim')
  // Dictionaries don't know every number. They take 五人 (five people) out of 二十五人 (25 people).
  for (const [text, query, changes] of [['二十五人が死亡した。', '五人が死亡した', '-五 +二十五'], ['数十人が死亡した。', '十人が死亡した', '-十 +数十'],
    ['10万5千人が死亡した。', '5千人が死亡した', '-5千 +10万5千'], ['约 10 万人参加了活动。', '万人参加了活动', '-万 +10 万'], ['四国の計画は中止された。', '国の計画は中止された', '-国 +四国']]) {
    const found = find(text, query)
    assert.deepEqual([found.match, found.changes], ['candidate', changes])
    assert.equal(found.edits.every(e => e.flag === 'quantity-or-symbol'), !changes.includes('国'))
    assert.equal(find(text, text).match, 'verbatim')
  }
  assert.equal(find('她是唯一一个反对的人。', '一个反对的人').match, 'verbatim')
})

test('a quote without spaces can have 160 words', () => {
  const text = '橋は金曜日に再開しない。'.repeat(30)
  assert.equal(find(text, '橋は金曜日に再開しない。'.repeat(20)).match, 'verbatim')
  assert.throws(() => find(text, '橋は金曜日に再開しない。'.repeat(30)), /up to 160/)
  assert.throws(() => find('The bridge stays closed.', 'The bridge stays closed. '.repeat(21)), /Use 2–80 words/)
})
