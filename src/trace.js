import { align, dots, eastern, joined, literal, lower, marks as plain, numeral, parse, straight, unspaced, words } from './match.js'
import { clean, read, sentence, tidy } from './text.js'

const quantity = new RegExp(String.raw`[\p{N}%$£€¥+−\-]|^[数數几幾]?${numeral}+$`, 'u')
const sensitive = /^(?:not|never|no|without|cannot|must|can|may|will|only|unless|except|at|least|most|up|to|before|after|over|under|should|could|would|more|less|than|all|some|none|if|or|and|per|.*n['’]t)$/iu

// A capture can identify itself on its first line. URLs are labels only.
function sourceUrl(text) {
  const header = /^Source: (https:\/\/[^\s]+)[ \t]*$/i.exec(text.split(/\r?\n/, 1)[0])
  if (!header) return
  const url = new URL(header[1])
  if (url.username || url.password || url.search || url.hash)
    throw Error('Use a public Source URL without credentials, query or fragment')
  return url.href
}

// Only the file stem matters. Directories and link titles are skipped, never resolved. RFCs write RFC 791, RFC-791 or RFC0791.
const named = /\[@([\w-]+)\]|\]\((?!\/\/)(?:[^\s():?#]*\/)?([\w-]+)\.(?:md|txt)(?:#[^\s)]*)?(?:\s+(?:"[^"]*"|'[^']*'))?\)|\bRFC(?:\s*#\s*|-|\s*)0*([1-9]\d{0,4})\b/gi
const namesIn = text => Array.from(text.matchAll(named), ([, key, file, rfc]) => key ?? file ?? 'rfc' + rfc)

function linksIn(links, byUrl) {
  const found = []
  for (const link of links) {
    try {
      const url = new URL(link)
      if (url.username || url.password || url.search) continue
      url.hash = ''
      found.push(byUrl.get(url.href) ?? url.href)
    } catch { /* skip malformed Markdown */ }
  }
  return found
}

// A text can cite with a label such as [1] or [TCP:1] and say in a list what the label stands for.
const entry = /^[ \t]*(?:\[(\^?[^\]\n]{1,40})\]:?|(\d{1,3})[.)])[ \t]+(\S.*(?:\n(?![ \t]*(?:\n|\[|\d{1,3}[.)][ \t])).+)*)/gm
function labels(text, byUrl, docs) {
  const brackets = new Map(), numbers = new Map()
  for (const [, label, number, source] of text.replace(/\r\n?/g, '\n').matchAll(entry)) {
    // The title of a source can name another one, as in "Updates to RFC 1", RFC 2.
    const own = namesIn(source.replace(/["“][^"”]*["”]/g, ' '))
    for (const [, file] of source.matchAll(/([\w-]+)\.(?:md|txt)\b/gi)) if (docs.has(file)) own.push(file)
    // A long address in <brackets> can run over the end of a line.
    const links = source.replace(/<https:[^<>]+>/gi, link => link.replace(/\s+/g, '')).match(/https:\/\/[^\s<>()"'\]]+/gi) ?? []
    own.push(...linksIn(links.map(link => link.replace(/[.,;:!?]+$/, '')), byUrl))
    const ref = own.find(key => docs.has(key)) ?? own[0] ?? namesIn(source)[0]
    if (ref) (label ? brackets : numbers).set(label?.toLowerCase() ?? number, ref)
  }
  return new Map([...numbers, ...brackets])
}

function references(paragraph, id, byUrl, labelled) {
  const refs = new Set(namesIn(paragraph))
  for (const [, label] of paragraph.matchAll(/\[(\^?[^[\]]{1,40})\](?!\()/g))
    for (const key of [label, ...label.split(/\s*[,;]\s*/)])
      if (labelled.has(key.toLowerCase())) refs.add(labelled.get(key.toLowerCase()))
  const links = Array.from(paragraph.matchAll(/\]\((https:\/\/[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/gi), m => m[1])
  for (const ref of linksIn(links, byUrl)) refs.add(ref)
  refs.delete(id)
  return [...refs]
}

// The marks around a quote and a comma at its end belong to the text that quotes it.
// A full stop at the end is part of the quote. It says that the sentence ends there.
const quotes = `'"‘’‚“”„«»‹›「」『』｢｣＂＇`
const edges = new RegExp(String.raw`^[${quotes}\s]*(?:${dots}\s*)?(.*?)[${quotes}\s]*(?:${dots}|([.．。｡។။]))?[,，、､${quotes}\s]*$`, 'su')
const short = s => s.length > 300 ? s.slice(0, 150).trimEnd() + ' … ' + s.slice(-150).trimStart() : s
const unbroken = s => s.replaceAll('\n', '')

// A footnote such as [1] can stand before the full stop, as French, Russian or Japanese texts put it.
const note = String.raw`\[(?:[@^][\w:.-]+|(?:note |N |注釈? ?|註 ?)?\p{Nd}{1,3}(?:[,-] ?\p{Nd}{1,3})*)\]`
const upTo = marks => new RegExp(String.raw`^(?:[\s'")\]]|${note},?)*` + marks, 'u')
const [stops, asks] = [upTo('[.!?…]'), upTo('[?]')]
const question = (view, to) => asks.test(straight(view.after(to).slice(0, 40)))
// East Asian text has no space after a closing mark.
const closing = new RegExp(`^(?:(?:[,${quotes}]| [»›])+(?!\\S)|[，、]?[」』｣”’]+[，、]?(?=${eastern}))`, 'v')
const opening = new RegExp(`[「『｢]|(?<=${eastern})“`, 'v')

// Does the sentence end with this passage? A quotation that ends there is whole, as in “It opens on Friday,” she said.
function ends(view, from, to) {
  const rest = view.after(to).slice(0, 400)
  if (!rest || stops.test(straight(rest.slice(0, 40)))) return true
  const close = straight(closing.exec(rest)?.[0] ?? '')
  const double = close.includes('"')
  if (double ? straight(view.text.slice(from, to)).split('"').length % 2 === 0 : !/,'|',/.test(close)) return false
  // Another quotation in the sentence can continue this one, as in “It opens on Friday,” she said, “unless it rains.”
  const [more = ''] = rest.slice(close.length).match(sentence) ?? []
  return !opening.test(more) && !(double ? /(?<!\S)"/u : /(?<!\S)'/u).test(straight(more))
}

// 京都 stands in 東京都 and is another word, and 五人 in 二十五人 is another number. Without spaces, only
// the dictionary knows where a word begins.
const inside = new RegExp([[joined, joined], ['\\p{Nd} ?', numeral], [numeral, '\\p{Nd}']]
  .map(([before, after]) => `(?<=${before}\\n?)(?=[\\n ]?${after})`).join('|'), 'vy')
const wordsOf = view => view.words ??= words(view.text)
function splits(view, x) {
  inside.lastIndex = x
  if (!inside.test(view.text)) return false
  view.edges ??= new Set(wordsOf(view).flatMap(({from, to}) => [from, to]))
  return !view.edges.has(x)
}

function exact(doc, quote, stop) {
  let cut
  for (const view of doc.views) {
    const text = straight(view.text)
    let found, exactCount = 0
    for (const {0: hit, index} of text.matchAll(literal(quote, unspaced.test(text)))) {
      const to = index + hit.length
      // A price of 20 is not a verbatim match for 20.99.
      if (/\p{N}$/u.test(quote) && /^[.,．，]\p{N}/u.test(view.text.slice(to, to + 2))) continue
      if (/^\p{N}/u.test(quote) && /\p{N}[.,．，]$/u.test(view.text.slice(Math.max(0, index - 2), index))) continue
      if (splits(view, index) || splits(view, to)) continue
      if (stop && question(view, to)) continue
      if (stop && !ends(view, index, to)) {
        cut ??= {match: 'abridged', view, from: index, to, marks: [{mark: '.', source: short(unbroken(view.sentence(to)))}]}
        continue
      }
      exactCount++
      if (found) continue
      // Show the last mark of the sentence, and the one that closes a quotation inside the quote.
      const inside = text.slice(index, to).split('"').length % 2 ? '' : '"?'
      const [end] = new RegExp((stop ? '^\\.?' : '^') + inside, 'u').exec(text.slice(to, to + 2))
      found = {match: 'verbatim', view, from: index, to: to + end.length}
    }
    if (found) return {...found, exactCount}
  }
  return cut
}

// Say which words changed and what stands in the source at the marks of the quote.
function compare(view, quote, source, whole) {
  const {tokens, notes} = quote
  const steps = align(quote, source, whole)
  const matched = steps.filter(s => s.cost <= 30 && s.note < 0)
  const terms = new Set(matched.map(s => lower(tokens[s.token].word)))
  const needle = new Set(tokens.filter(t => t.note === undefined).map(t => lower(t.word)))
  if (!whole && (terms.size < 2 || terms.size / needle.size < 0.5)) return
  if (!whole) {
    // Show the words that stand where the first or last words of the quote were replaced.
    const first = steps.indexOf(matched[0]), last = steps.indexOf(matched.at(-1))
    const lost = part => part.filter(s => s.note < 0).length
    const lead = [], tail = []
    for (let j = steps[first].word; lead.length < lost(steps.slice(0, first)) && j && view.adjacent(source[j - 1].to, source[j].from); j--)
      lead.unshift({word: j - 1, note: -1})
    for (let j = steps[last].word; tail.length < lost(steps.slice(last + 1)) && source[j + 1] && view.adjacent(source[j].to, source[j + 1].from); j++)
      tail.push({word: j + 1, note: -1})
    steps.splice(last + 1, 0, ...tail)
    steps.splice(first, 0, ...lead)
  }
  const used = steps.filter(s => s.word !== undefined).map(s => s.word)
  const from = source[used[0]].from, to = source[used.at(-1)].to
  const edits = [], marks = []
  let gone = [], extra = []
  const flush = () => {
    // Beside a changed word or a space, the dictionary can split the same characters in another way.
    const [before, after] = [gone, extra].map(list => list.map(e => plain(e.word)).join(''))
    if (before !== after || !unspaced.test(before)) edits.push(...gone, ...extra)
    gone = []
    extra = []
  }
  // Words without a space between them are one change.
  const beside = ({word, from}, last) => unspaced.test(word) && last?.to === from && unspaced.test(last.word)
  const edit = (list, side, word, follows) => {
    const flag = quantity.test(plain(word)) ? 'quantity-or-symbol' : sensitive.test(word) ? 'qualifier' : null
    if (!follows || !list.length) list.push({in: side, word: unbroken(word), flag})
    else {
      list.at(-1).word += unbroken(word)
      list.at(-1).flag ??= flag
    }
  }
  const stands = notes.map(() => [])
  for (const step of steps) {
    const token = tokens[step.token], word = source[step.word]
    if (step.note >= 0) { if (word) stands[step.note].push(step); continue }
    if (token?.pattern && step.cost === 0) marks.push({mark: token.word, source: unbroken(word.word), at: step.token})
    if (step.cost === 0) { flush(); continue }
    if (token) edit(gone, 'query', token.word, token.follows)
    if (word) edit(extra, 'source', word.word, beside(word, source[step.word - 1]))
  }
  flush()
  let passage = '', shown = from
  for (const [k, {mark, at}] of notes.entries()) {
    const size = tokens.filter(t => t.note === k).length
    if (size && stands[k].filter(s => s.cost === 0).length === size && stands[k].length === size) continue
    let text = ''
    if (stands[k].length) {
      const start = source[stands[k][0].word].from, end = source[stands[k].at(-1).word].to
      text = view.text.slice(start, end)
      passage += view.text.slice(shown, start) + short(text)
      shown = end
    } else if (at === 0) text = view.sentence(from, true)
    else if (at + size === tokens.length) text = view.sentence(to)
    marks.push({mark, source: short(unbroken(text)), at})
  }
  // Marks that close a quotation, a bracket or the sentence belong to the last word.
  passage += view.text.slice(shown, to) + /^['"‘’“”«»」』｣)）\]]*[.!?。｡！？។။]?['"‘’“”«»」』｣)）\]]*/u.exec(view.text.slice(to, to + 9))[0]
  marks.sort((a, b) => a.at - b.at)
  return {match: 'candidate', view, from, to, passage: unbroken(passage), edits, marks: marks.map(({mark, source}) => ({mark, source}))}
}

// The passage in the whole document that is closest to the quote.
function closest(doc, quote, stop) {
  const [view] = doc.views
  const parsed = parse(quote)
  const source = wordsOf(view)
  if (!source.length) return
  const found = compare(view, parsed, source)
  if (!found) return
  const same = !found.edits.length && found.marks.length && !(stop && question(view, found.to))
  // A capital letter and a full stop say that the quote is a whole sentence. Show what it left out at either end.
  const before = view.sentence(found.from, true), first = parsed.tokens[0].word
  if (/^\p{Lu}/u.test(quote) && before && !view.text.startsWith(first, found.from) && !/(?:[.!?:]['")\]]*|['"]\s?)$/u.test(straight(before)))
    found.marks.unshift({mark: quote[0], source: short(unbroken(before))})
  if (stop && !ends(view, found.from, found.to)) found.marks.push({mark: '.', source: short(unbroken(view.sentence(found.to)))})
  return same ? {...found, match: 'abridged'} : found
}

// The sentence that shares the most words with a claim.
function related(doc, quote) {
  const [view] = doc.views
  const parsed = parse(quote)
  const needle = new Set(parsed.tokens.map(t => lower(t.word)))
  // Small overlapping windows keep long or unpunctuated inputs bounded.
  const width = Math.max(36, parsed.tokens.length * 2)
  let best
  for (const {from, to} of view.sentences()) {
    const source = words(view.text.slice(from, to)).map(w => ({word: w.word, from: from + w.from, to: from + w.to}))
    for (let i = 0; i < source.length; i += width / 2) {
      const part = source.slice(i, i + width)
      const terms = new Set(part.map(w => lower(w.word)))
      let shared = 0
      for (const term of terms) if (needle.has(term)) shared++
      const score = 2 * shared / (needle.size + terms.size)
      if (shared >= 2 && shared / needle.size >= 0.3 && score > (best?.score ?? 0)) best = {score, part}
      if (i + width >= source.length) break
    }
  }
  return best && compare(view, parsed, best.part, true)
}

function locate({text, id, markdown}, {quote, stop}, claim, byUrl, docs) {
  const doc = read(text, {markdown, rfc: /^rfc\d+$/i.test(id), skip: sourceUrl(text) ? 1 : 0})
  const found = exact(doc, quote, stop) ?? (claim ? related(doc, quote) : closest(doc, quote, stop))
  if (!found) return {match: 'none', references: []}
  const {match, view, from, to, exactCount = 0, edits = [], marks = []} = found
  const {lines, section, context, paragraphs} = doc.place(view.toFile(from), view.toFile(to - 1) + 1)
  const labelled = labels(text, byUrl, docs)
  return {match, exactCount, lines, section, passage: found.passage ?? unbroken(view.text.slice(from, to)), context, edits, marks,
    references: [...new Set(paragraphs.flatMap(p => references(p, id, byUrl, labelled)))]}
}

const size = 'Use 2–80 words, or up to 160 in a language without spaces between words, with two distinct terms and up to 500 characters'
export function trace(documents, {query, claim = false, from, primary}) {
  query = clean(query)
  if (query.length > 500) throw Error(size)
  const [, quote, stop] = edges.exec(tidy(query).replace(/［/gu, '[').replace(/］/gu, ']').replace(/ ?\[sic\]/giu, ''))
  const terms = words(quote).map(w => lower(w.word))
  if (terms.length > (unspaced.test(quote) ? 160 : 80) || new Set(terms).size < 2) throw Error(size)
  const docs = new Map()
  const byUrl = new Map()
  const indexed = documents.map(doc => {
    const url = doc.url ?? sourceUrl(doc.text)
    if (url && byUrl.has(url)) throw Error('Duplicate source URL')
    if (url) byUrl.set(url, doc.id)
    return {...doc, url}
  })
  for (const {id, url, sha256} of indexed) {
    if (docs.has(id)) throw Error('Duplicate source ID ' + id)
    docs.set(id, {id, url, sha256})
  }
  for (const doc of indexed) Object.assign(docs.get(doc.id), locate(doc, {quote, stop}, claim, byUrl, docs))
  for (const key of [from, primary])
    if (key !== undefined && !docs.has(key)) throw Error('Unknown source ID ' + key)
  const missing = new Set()
  for (const doc of docs.values())
    for (const key of doc.references) if (!docs.has(key)) missing.add(key)

  // Only follow references in a located paragraph. No recursive I/O.
  const paths = new Map()
  if (from) paths.set(from, [from])
  for (const [id, path] of paths) {
    for (const next of docs.get(id).references)
      if (docs.has(next) && !paths.has(next)) paths.set(next, [...path, next])
  }
  const sources = [...docs.values()].map(doc => ({...doc, path: paths.get(doc.id) ?? null}))
  const original = docs.get(primary)
  const primaryResult = !original ? 'unspecified' :
    from && !paths.has(primary) ? 'unlinked' : original.match
  return {schemaVersion: 1, mode: claim ? 'claim' : 'quote', query,
    from: from ?? null, primary: primary ?? null, primaryResult,
    missing: [...missing], sources,
    caution: 'Review context and attribution. A text match cannot prove truth, authorship or first use.'}
}
