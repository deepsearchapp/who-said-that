// Read a document the way a person does, without line breaks, page headers or Markdown syntax.
// Every character keeps its place in the file, so a result can name the lines.
const punctuation = /[\p{P}\p{S}]/u
const entities = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”'}

export const clean = s => s.trim().replace(/\s+/gu, ' ')
// Accents can be stored in two ways, and copied text can hide invisible characters in words.
export const tidy = s => s.normalize('NFC').replace(/[\u00AD\u200B\u2060\uFEFF]/gu, '')

// Find running headers, footers and page numbers. They interrupt a sentence that crosses a page.
function furniture(lines) {
  const pages = [[]]
  let block
  for (const [i, line] of lines.entries()) {
    if (/^\s*\f/u.test(line)) { pages.push([]); block = undefined }
    if (!line.trim()) block = undefined
    else if (block) block.push(i)
    else pages.at(-1).push(block = [i])
    if (/\S\s*\f\s*$/u.test(line)) { pages.push([]); block = undefined }
  }
  const found = new Set()
  if (pages.length < 2) return found
  const keys = lines.map(line => clean(line).replace(/\d+/gu, '#'))
  const number = i => /^\W*(?:page )?(?:#|[ivxlc]+)\W*$/iu.test(keys[i])
  const pageNumber = i => number(i) ? +/\d+/u.exec(lines[i]) || NaN : NaN
  for (const inward of [page => page, page => page.toReversed().map(b => b.toReversed())]) {
    const edges = pages.map(page => inward(page).slice(0, 8)), counts = new Map()
    // A page number can stand right below the text or above it. It counts up from page to page.
    const outer = edges.map(([block]) => block?.[0]), value = outer.map(pageNumber)
    const counted = new Set(outer.filter((_, p) => value[p] === value[p - 1] + 1 || value[p] === value[p + 1] - 1))
    for (const edge of edges)
      for (const key of new Set(edge.flatMap(b => b.slice(0, 3)).map(i => keys[i]))) counts.set(key, (counts.get(key) ?? 0) + 1)
    const repeats = i => !number(i) && counts.get(keys[i]) >= Math.max(2, pages.length / 5) || /\[page [ivxlc]+\]$/iu.test(keys[i])
    const hits = edges.map(edge => {
      const blocks = []
      for (const b of edge) {
        const whole = b.length === 1 && number(b[0]) || !blocks.length && b.length < 4 && b.some(repeats)
        const body = whole ? b.length : b.findIndex(i => !repeats(i) && !counted.has(i))
        if (body) blocks.push(body < 0 ? b : b.slice(0, body))
        if (!whole && body >= 0) break
      }
      return blocks
    })
    // Text can repeat at an edge too. No page has a deeper header than most others.
    const usual = hits.map(blocks => blocks.length).sort((a, b) => a - b)[Math.floor(hits.length * 0.75)]
    for (const blocks of hits) for (const i of blocks.slice(0, usual).flat()) found.add(i)
  }
  return found
}

// Find the Markdown syntax in a paragraph. This follows CommonMark closely enough for prose.
const syntax = new RegExp([
  /(?<!`)(?=(`+))\1.{1,2000}?(?<!`)\1(?!`)/,                       // code
  /\\[!-/:-@[-`{-~]/,                                              // escaped character
  /\[[@^][^[\]\s]+\]/,                                             // citation or footnote
  /!?\[/,
  /\](?:\((?:<[^<>]*>|(?:[^()\s]|\([^()\s]*\))*)(?: "[^"]*"| '[^']*')?\)|\[[^\]]*\])?/, // end of a link or an image
  /<!--(?:(?!<!--).){0,2000}?-->|<\/?[a-z][a-z\d-]*(?:\s[^<>]*)?\/?>/,                 // HTML
  /<(?=(?:[a-z][a-z\d+.-]*:[^<>\s]*|[^<>\s@]+@[^<>\s@]+)>)/,         // address
  /&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z]+);/,
  /\*+|_+/
].map(r => r.source).join('|'), 'giu')

function inline(text, labels, hide) {
  const links = [], open = []
  for (const {0: found, 1: ticks, index} of text.matchAll(syntax)) {
    const end = index + found.length
    if (ticks) {
      hide(index, index + ticks.length)
      hide(end - ticks.length, end)
    } else if (found[0] === '\\') hide(index, index + 1)
    else if (found === '[' || found === '![') links.push({from: index, to: end})
    else if (found[0] === ']') {
      const start = links.pop()
      if (!start || found === ']' && (index - start.to > 999 || !labels.has(text.slice(start.to, index).toLowerCase()))) continue
      // A footnote such as [[1]](#note-1) goes like an image, and so does a comma between two of them.
      const note = /^\\?\[(?:[\p{L}~]{1,12}\.? ?)?\p{Nd}{1,3}\\?\]$/u.test(text.slice(start.to, index))
      hide(start.from, text[start.from] === '!' || note ? end : start.to)
      hide(index, end + (note && /^,\[\\?\[/u.test(text.slice(end, end + 4))))
    } else if (found === '<') {
      const close = text.indexOf('>', end)
      hide(index, end)
      hide(close, close + 1)
    } else if (found[0] === '&') {
      const [, hex, digits] = /^&#(x?)([\da-f]+);/iu.exec(found) ?? []
      const code = parseInt(digits, hex ? 16 : 10)
      const char = digits ? code <= 0x10FFFF && String.fromCodePoint(code) : entities[found.slice(1, -1)]
      if (char) hide(index, end, char)
    } else if (found[0] === '*' || found[0] === '_') {
      const before = text[index - 1] ?? ' ', after = text[end] ?? ' '
      const left = after !== ' ' && (!punctuation.test(after) || before === ' ' || punctuation.test(before))
      const right = before !== ' ' && (!punctuation.test(before) || after === ' ' || punctuation.test(after))
      const inWord = found[0] === '_' && left && right
      let from = index
      if (right && (!inWord || punctuation.test(after)))
        for (let i = open.length - 1; i >= 0 && i > open.length - 100 && from < end; i--) {
          const other = open[i]
          if (other.char !== found[0]) continue
          const size = Math.min(other.to - other.from, end - from)
          hide(other.to -= size, other.to + size)
          hide(from, from += size)
          open.length = other.to > other.from ? i + 1 : i
        }
      if (from < end && left && (!inWord || punctuation.test(before))) open.push({char: found[0], from, to: end})
    } else hide(index, end)
  }
}

// A footnote number follows the mark at the end of a phrase without a space. Art.5 is not one.
const footnote = new RegExp([
  /(?<=\p{L}{4}\.|\p{L}[.)]?[,;:!?'"’”“«»])\d{1,3}(?=\s|$)/,
  /(?<=\p{L}\.)\d{1,3}(?= ["“„«»‘'(]?\p{Lu})/,
  /(?<=\p{L}[.)]?[.,;:!?'"’”“«»])(?:[⁰¹²³⁴-⁹]+|(?:\[\d{1,3}\])+)/
].map(r => r.source).join('|'), 'gu')
// Where [1], [2] and [3] count up, they are footnotes even inside a sentence, and so are [note 1] and ,[a] in the same text.
// The places in a list, such as x[1] and x[2], stand behind the same word.
const anyNote = new RegExp(footnote.source + String.raw`|(?<=\S)(?:(?:(?<=\]),)?\[(?:[\p{L}~]{1,12}\.? ?)?\p{Nd}{1,3}\])+|(?<=[.,;:!?…)'"’”»])(?:\[\p{Ll}\])+`, 'gu')
// The digits of a script stand in a row, so ۳ has three others before it.
const digit = c => { let n = 0; while (/\p{Nd}/u.test(String.fromCodePoint(c.codePointAt() - n - 1))) n++; return n }
function countsUp(text) {
  const numbers = new Set(), before = new Set()
  let places = 0, steps = 0
  for (const {0: notes, index} of text.matchAll(/(?<=\S)(?:\[\p{Nd}{1,3}\])+/gu)) {
    places++
    before.add(/[\p{L}\p{M}\p{N}_]*.?$/u.exec(text.slice(Math.max(0, index - 30), index))[0])
    for (const found of notes.match(/\p{Nd}+/gu)) {
      const number = +found.replace(/\p{Nd}/gu, digit)
      if (!numbers.has(number) && numbers.has(number - 1)) steps++
      numbers.add(number)
    }
  }
  return steps > 1 && steps >= numbers.size / 2 && before.size >= places / 2 && !numbers.has(0)
}
// A full stop such as 。 needs no space behind it.
export const sentence = /\S.*?(?:(?<=[.!?:]['"‘’“”«»)\]]{0,4})(?=\s)|(?<=[。｡！？។៕။]['"’”」』｣)）]{0,4})(?![。｡！？'"’”」』｣)）])|$)/gsu

// The last place in a rising list that is not above x.
function last(list, x) {
  let low = 0, high = list.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (list[middle] <= x) low = middle + 1
    else high = middle
  }
  return Math.max(0, low - 1)
}

// The text without its hidden parts, and the way back from a position in it.
function view(shown, paragraphs, hidden) {
  const parts = [], here = [], there = []
  let size = 0, next = 0, space = true
  const add = (part, from) => {
    if (space && part[0] === ' ') { part = part.slice(1); from++ }
    if (!part) return
    here.push(size)
    there.push(from)
    parts.push(part)
    size += part.length
    space = /\s$/u.test(part)
  }
  for (const [from, to, char] of hidden.sort((a, b) => a[0] - b[0])) {
    if (from > next) add(shown.slice(next, from), next)
    if (char && from >= next) add(char, from)
    next = Math.max(next, to)
  }
  add(shown.slice(next), next)
  const text = parts.join('')
  const toFile = x => { const i = last(here, x); return Math.min(there[i] + x - here[i], shown.length) }
  const fromFile = x => { const i = last(there, x); return Math.min(here[i] + Math.max(0, x - there[i]), here[i + 1] ?? size) }
  const first = paragraphs.map(p => p.from)
  const paragraph = x => paragraphs[last(first, toFile(x))]
  const after = x => text.slice(x, fromFile(paragraph(x - 1).to))
  return {
    text, toFile, after,
    // What is left of the sentence before or after a position.
    sentence(x, before) {
      if (!before) return after(x).replace(/^[‘“«]?[\s,;:、，；：'"’”»」』｣)）\]]*/u, '').match(sentence)?.[0] ?? ''
      const start = text.slice(fromFile(paragraph(x).from), x)
      return start.match(sentence)?.at(-1).trim() ?? ''
    },
    adjacent: (a, b) => paragraph(a - 1) === paragraph(b) && !/[.!?:;]['"‘’“”«»)\]]*\s|[。｡！？：；។៕။]/u.test(text.slice(a, b)),
    *sentences() {
      for (const p of paragraphs) {
        const from = fromFile(p.from)
        for (const {0: part, index} of text.slice(from, fromFile(p.to)).matchAll(sentence))
          yield {from: from + index, to: from + index + part.length}
      }
    }
  }
}

// A heading in an RFC follows an empty line. It stands at the start of its line, or its number follows the last one.
const sectionNumber = /^(\s*)((?:Appendix|APPENDIX) [A-Z]|[A-Z](?:\.\d{1,3})+|[A-Z](?=\.)|\d{1,2}(?:\.\d{1,3})*)(?:[.:]|(?=\s))\s*\S/u
const contents = /(?:\. ?){3,}\s*\w+\s*$|\s{3,}\w{1,4}\s*$/u
function headings(lines) {
  const found = new Map()
  let last = []
  for (const [i, line] of lines.entries()) {
    if (lines[i - 1]?.trim() || contents.test(line)) continue
    const [, indent, number] = sectionNumber.exec(line) ?? []
    const parts = number?.split('.') ?? []
    const at = parts.findIndex((part, k) => part !== last[k])
    const next = at > 0 && at === parts.length - 1 && +parts[at] === (+last[at] || 0) + 1
    if (number ? indent && !next : lines[i + 1]?.trim() || !/^[A-Z][\p{L}'’&/ -]{2,44}\s*$/u.test(line)) continue
    found.set(i, clean(line))
    last = parts
  }
  return found
}

const han = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー\\u3001-\\u303F\\uFF01-\\uFF65]'
const wrapped = new RegExp(`(?<=${han})\\n(?=${han})`, 'gu')

export function read(text, {markdown = false, rfc = false, skip = 0} = {}) {
  const lines = tidy(text).split(/\r\n?|\n/u)
  const edges = furniture(lines)
  const titles = rfc ? headings(lines) : new Map()
  const notes = !rfc && countsUp(text) ? anyNote : footnote
  const quoted = i => /^\s*>/u.test(lines[i] ?? '')
  const starts = [], numbers = [], paragraphs = [], hidden = [], sections = []
  const parts = []
  let size = 0, paragraph, fence, numbered
  for (const [i, line] of lines.entries()) {
    const part = i < skip ? '' : clean(line)
    if (!part) { paragraph = undefined; continue }
    const at = size, end = at + part.length
    // A word can go on in the next line after a hyphen, and in Chinese or Japanese without one.
    const next = clean(lines[i + 1] ?? '').replace(/^(?:> ?)+/u, '')
    parts.push(part, /[\p{L}\p{M}\p{N}][-‐‑]$/u.test(part) || (part.slice(-2) + '\n' + next).match(wrapped) ? '\n' : ' ')
    size = end + 1
    starts.push(at)
    numbers.push(i + 1)
    if (titles.has(i)) sections.push({at, title: titles.get(i)})
    if (!paragraph) { paragraphs.push(paragraph = {from: at, code: Boolean(fence)}); numbered = false }
    paragraph.to = end
    if (edges.has(i)) hidden.push([at, end])
    for (const {0: note, index} of part.matchAll(notes)) hidden.push([at + index, at + index + note.length])
    if (!markdown) {
      if (quoted(i) && (quoted(i - 1) || quoted(i + 1))) hidden.push([at, at + /^(?:> ?)+/u.exec(part)[0].length])
    } else {
      const mark = /^(?:`{3,}|~{3,})/u.exec(part)?.[0]
      if (fence ? mark === part && mark.startsWith(fence) : mark) {
        hidden.push([at, end])
        fence = fence ? undefined : mark
        paragraph = undefined
      } else if (!fence) {
        const [, title] = /^#{1,6} (.+?)(?: #+)?$/u.exec(part) ?? []
        if (title) sections.push({at, title})
        const [prefix, number] = /^(?:> ?|[-*+] |#{1,6} |\[[ x]\] |(\d{1,9})[.)] )+/iu.exec(part) ?? []
        if (prefix && (!number || number === '1' || numbered || at === paragraph.from)) {
          hidden.push([at, at + prefix.length])
          numbered ||= Boolean(number)
        } else if (/^(?:=+|(?:[-*_] ?){2,}|[|:-][|: -]*)$/u.test(part)) hidden.push([at, end])
      }
    }
  }
  const shown = parts.slice(0, -1).join('')
  if (markdown) {
    const labels = new Set(lines.map(line => /^ {0,3}\[([^\]]+)\]:/u.exec(line)?.[1].toLowerCase()))
    for (const {from, to, code} of paragraphs)
      if (!code) inline(shown.slice(from, to).replaceAll('\n', ' '), labels, (a, b, char) => hidden.push([from + a, from + b, char]))
  }
  const views = [view(shown, paragraphs, hidden)]
  if (hidden.length) views.push(view(shown, paragraphs, []))
  return {
    views,
    place(from, to) {
      const line = x => numbers[last(starts, x)]
      const touched = paragraphs.filter(p => p.from < to && p.to > from)
      const start = touched[0].from, end = touched.at(-1).to
      const left = Math.max(start, from - 140), right = Math.min(end, to + 140)
      // A paragraph that ends with a colon introduces the next one, so its citations belong to both.
      const intro = paragraphs[paragraphs.indexOf(touched[0]) - 1]
      const cited = intro && shown[intro.to - 1] === ':' ? [intro, ...touched] : touched
      return {lines: [line(from), line(to - 1)], section: sections.findLast(s => s.at <= from)?.title ?? null,
        paragraphs: cited.map(p => shown.slice(p.from, p.to)),
        context: (left > start ? '…' : '') + shown.slice(left, right).replace(wrapped, '').replaceAll('\n', ' ') + (right < end ? '…' : '')}
    }
  }
}
