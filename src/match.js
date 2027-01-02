// Chinese, Japanese, Thai, Lao, Khmer and Burmese have no spaces between words. A dictionary that
// comes with Node.js finds them.
const letter = String.raw`[\p{L}\p{M}\p{N}]`
const scripts = `[${['Han', 'Hiragana', 'Katakana', 'Thai', 'Lao', 'Khmer', 'Myanmar'].map(name => String.raw`\p{Script_Extensions=${name}}`).join('')}]`
export const joined = `[${letter}&&${scripts}]`
const spaced = `[${letter}--${scripts}]`
const dictionary = new Intl.Segmenter('en', {granularity: 'word'})
export const unspaced = new RegExp(joined, 'v')
// A number is one word, as in 二十五, 数十 or 10万5千. The dictionary would take 五人 out of 二十五人.
export const numeral = '[〇零一二三四五六七八九十百千万萬億亿兆两兩]'
const written = String.raw`(?:(?<!唯)${numeral}\n?${numeral}|[数數几幾]\n?[十百千万萬億亿])`
const number = String.raw`(?:${written}|\p{Nd}(?:[.,．，]?\p{Nd}){0,20}(?:${numeral}| [万萬億亿兆]))(?:(?<=\p{Nd})[.,．，]\p{Nd}|\n?${numeral}|\p{Nd})*`
const isNumber = new RegExp(`^${number}$`, 'v')
// So 五人 is 五 and 人, while 四国 stays whole.
const counted = new RegExp(`^(${numeral})([人名個个件本枚台匹頭羽冊杯軒社校回次度倍位点票割条項章号期代階分秒時时日月年歳岁才円元])$`, 'v')

// Published text curls quotes and sets dashes that people type straight. Each language has its own quotation marks,
// and East Asian text has letters, digits and punctuation of double width.
// One character replaces one character, so positions stay valid.
const wide = {'⋯': '…', '￥': '¥', '￡': '£', '〜': '~', '･': '・', '·': '・', '•': '・', '‧': '・'}
export const marks = s => s.replace(/[‘’‚‹›]/gu, "'").replace(/[“”„«»「」『』｢｣]/gu, '"').replace(/[‐‑]/gu, '-')
  .replace(/[\uFF01-\uFF5E]/gu, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/[⋯￥￡〜･·•‧]/gu, c => wide[c])
export const straight = s => marks(s).replace(/[–—―−─]/gu, '-').replace(/[。｡។။]/gu, '.').replace(/[、､]/gu, ',')
const wordPattern = new RegExp([
  // A quoted source can have its own changes, as in [t]he or affect[s].
  String.raw`(?:${spaced}+|\[${spaced}+\]${spaced}+)(?:\[${spaced}*\]${spaced}*)+|\[${spaced}+\]${spaced}+`,
  number,
  // A line can end anywhere in a Chinese or Japanese word.
  String.raw`${joined}(?:\n?(?!${written})${joined})*`,
  String.raw`${spaced}+(?:(?:[’'.．]|[\-‐‑－]\n?|(?<=\p{N})–(?=\p{N}))${spaced}+)*`,
  String.raw`[%$£€¥+％＄￡￥＋]|[−－\-](?=\p{N})`
].join('|'), 'gv')

// The words of a text and their places.
export function words(s) {
  const found = []
  for (const {0: word, index} of s.matchAll(wordPattern)) {
    if (!unspaced.test(word) || isNumber.test(word)) { found.push({word, from: index, to: index + word.length}); continue }
    let at = index
    const segments = Array.from(dictionary.segment(word.replaceAll('\n', '')), ({segment}) => segment)
    for (const part of segments.flatMap(segment => counted.exec(segment)?.slice(1) ?? segment)) {
      if (s[at] === '\n') at++
      const from = at
      for (let left = part.length; left; at++) if (s[at] !== '\n') left--
      found.push({word: part, from, to: at})
    }
  }
  return found
}
export const lower = s => marks(s).toLowerCase()

export const dots = '(?:…+|\\.(?: ?\\.){2,5})'
export const eastern = `[${joined}[\\u3001-\\u303F\\u30FB\\uFF01-\\uFF65]]`
const loose = new RegExp(`(?<=${eastern}) ?(?=.)|(?<=\\S) ?(?=${eastern})`, 'gsv')

// Words, case and punctuation must be the same. Line breaks, the kind of dash, the form of
// quotation marks and the spaces that French puts inside them belong to the publisher, and so
// do all spaces beside a script that has none between words.
export function literal(quote, mixed) {
  const parts = straight(quote.replace(/(?<=«) | (?=»)/gu, '').replace(loose, '\n')).match(/ ?--+ ?| - |…+|\.(?: ?\.){2,5}|(?<!\p{N})['"](?: ?['"])*|\[\p{L}|[\p{L}\p{M}\p{N}]+|./gsu)
  const pattern = parts.map(part => {
    if (/^ ?--| - /u.test(part)) return ' ?-+[ \\n]?'
    if (/^(?:…|\.\.|\. \.)/u.test(part)) return dots
    if (/^['"]/u.test(part)) return ` ?['"](?: ?['"]){0,${Math.max(2, part.replaceAll(' ', '').length - 1)}} ?`
    if (/^\[\p{L}/u.test(part)) return `\\[?[${part[1].toLowerCase()}${part[1].toUpperCase()}]`
    if (/^[[\]]/u.test(part)) return `\\${part}?`
    if (part === '-') return '-\\n?'
    if (part === ' ') return '[ \\n]'
    if (part === '\n') return '[ \\n]?'
    if (/^[\p{L}\p{M}\p{N}]/u.test(part)) return [...part].join('(?:-\\n)?')
    return part.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&')
  }).join('')
  // Any letter can stand beside a word of such a script.
  const [first, last] = [/^./u, /.$/u].map(end => unspaced.test(end.exec(quote)))
  const other = `(?:${mixed ? spaced : letter}|_)`
  return new RegExp((first ? '' : `(?<!${other})`) + pattern + (last ? '' : `(?!${other})`), 'gv')
}

// Split a quote into words. Dots and square brackets mark changes that its writer admits.
export function parse(quote) {
  // Japanese and Korean writers mark what they leave out with (中略) or (중략).
  const mark = `(?:[\\[\\(（]? ?(?:${dots}|\\*(?: ?\\*){2}) ?[\\]\\)）]?|[\\(（](?:中略|중략)[\\)）])`
  const pattern = new RegExp(`${mark}(?: ?${mark})*|${spaced}*(?:\\[${spaced}*\\]${spaced}*)+|\\[[^\\[\\]]*\\]|` + wordPattern.source, 'gv')
  const tokens = [], notes = []
  for (const [part] of quote.matchAll(pattern)) {
    const outside = part.replace(/\[[^\[\]]*\]/gu, '')
    if (part.includes('[') && /[\p{L}\p{N}]/u.test(outside)) {
      const inside = /\[([^\]]*)\]/u.exec(part)[1]
      if (/^\[\p{L}\]\p{L}/u.test(part)) tokens.push({word: inside + outside, anyCase: true})
      else {
        const body = part.split(/\[[^\]]*\]/u).map(s => lower(s).replace(/[.]/gu, '\\.')).join(letter + '*')
        tokens.push({word: part, pattern: new RegExp('^' + body + '$', 'u')})
      }
    } else if (/^[[(（]? ?(?:…|\.|\*)|^[[(（]/u.test(part)) {
      const mark = /^\[/u.test(part) && !/^\[ ?(?:…|\.|\*)/u.test(part) ? part : '…'
      notes.push({mark, at: tokens.length})
      if (mark !== '…') for (const {word} of words(part)) tokens.push({word, anyCase: true, note: notes.length - 1})
    } else if (unspaced.test(part)) tokens.push(...words(part).map(({word}, k) => ({word, follows: k > 0})))
    else tokens.push({word: part})
  }
  return {tokens, notes}
}

// Find the passage that needs the fewest changes to become the quote. A lost or replaced word
// costs 100, an extra one 50 and other letter case 30. At a mark, extra words are almost free.
export function align({tokens, notes}, source, whole) {
  const n = tokens.length, width = source.length + 1
  const ids = new Map(), places = new Map()
  const at = Int32Array.from(source, ({word}) => {
    if (!ids.has(word)) {
      ids.set(word, ids.size)
      for (const reading of new Set([word.replace(/[\n[\]]/gu, ''), word.replace(/[-‐‑]\n|[[\]]/gu, '')]))
        places.set(lower(reading), [...places.get(lower(reading)) ?? [], [ids.get(word), marks(reading)]])
    }
    return ids.get(word)
  })
  const extra = new Uint8Array(n + 1).fill(50), owner = new Int32Array(n + 1).fill(-1)
  for (const [k, note] of notes.entries())
    for (let i = note.at; i <= n && (i === note.at || tokens[i - 1].note === k); i++) { extra[i] = 2; owner[i] = k }
  const step = new Uint8Array((n + 1) * width).fill(3), costs = [undefined]
  let above = new Int32Array(width), row = new Int32Array(width)
  if (whole) for (let j = 1; j < width; j++) above[j] = j * 50
  for (let i = 1; i <= n; i++) {
    const {word, note, anyCase, pattern} = tokens[i - 1]
    const lost = note === undefined ? 100 : 2
    const cost = costs[i] = new Uint8Array(ids.size).fill(note === undefined ? 100 : 4)
    if (pattern) for (const [key, list] of places) { if (pattern.test(key)) for (const [id] of list) cost[id] = 0 }
    else for (const [id, reading] of places.get(lower(word)) ?? [])
      cost[id] = Math.min(cost[id], anyCase || reading === marks(word) ? 0 : 30)
    row[0] = above[0] + lost
    step[i * width] = 2
    for (let j = 1; j < width; j++) {
      const a = above[j - 1] + cost[at[j - 1]], b = above[j] + lost, c = row[j - 1] + extra[i]
      row[j] = a < b ? a <= c ? a : c : b <= c ? b : c
      step[i * width + j] = a < b ? a <= c ? 1 : 3 : b <= c ? 2 : 3
    }
    [above, row] = [row, above]
  }
  let i = n, j = width - 1
  if (!whole) for (let k = j; k >= 0; k--) if (above[k] <= above[j]) j = k
  const steps = []
  while (i || (whole && j)) {
    const move = step[i * width + j]
    if (move !== 2) j--
    steps.push({token: move === 3 ? undefined : i - 1, word: move === 2 ? undefined : j,
      cost: move === 1 ? costs[i][at[j]] : undefined, note: move === 3 ? owner[i] : tokens[i - 1].note ?? -1})
    if (move !== 3) i--
  }
  return steps.reverse()
}
