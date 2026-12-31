// Search within a paragraph. Preserve original spelling and line numbers for review.
const clean = s => s.trim().replace(/\s+/gu, ' ')
const words = s => s.match(/[\p{L}\p{M}\p{N}]+(?:[’'.-][\p{L}\p{M}\p{N}]+)*|[%$£€¥+−-]/gu) ?? []
// Published text curls the quotes and apostrophes that people type straight.
// One character replaces one character, so positions stay valid.
const straight = s => s.replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"')
const fold = s => straight(s.normalize('NFC')).toLowerCase()
const sensitive = /^(?:not|never|no|without|cannot|must|can|may|will|only|unless|except|at|least|most|up|to|before|after|over|under|should|could|would|more|less|than|all|some|none|if|or|and|per|.*n['’]t)$/iu

// A minimum insertion/deletion script over the displayed words.
function compare(before, after) {
  const [a, b] = [before, after].map(list => list.map(s => straight(s.normalize('NFC'))))
  const dp = Array.from({length: a.length + 1}, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? 1 + dp[i+1][j+1] : Math.max(dp[i+1][j], dp[i][j+1])
  const edits = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    const drop = j === b.length || (i < a.length && dp[i+1][j] >= dp[i][j+1])
    const word = drop ? before[i++] : after[j++]
    edits.push({in: drop ? 'query' : 'source', word,
      flag: /[\p{N}%$£€¥+−-]/u.test(word) ? 'quantity-or-symbol' :
        sensitive.test(word) ? 'qualifier' : null})
  }
  return edits
}

function* paragraphs(text) {
  let start = 1, lines = []
  for (const line of text.split(/\r\n?|\n/u)) {
    if (line.trim()) {
      lines.push(line)
    } else {
      if (lines.length) yield {start, lines}
      start += lines.length + 1
      lines = []
    }
  }
  if (lines.length) yield {start, lines}
}

// A capture can identify itself on its first line. URLs are labels only.
function sourceUrl(text) {
  const header = /^Source: (https:\/\/[^\s]+)[ \t]*$/i.exec(text.split(/\r?\n/, 1)[0])
  if (!header) return
  const url = new URL(header[1])
  if (url.username || url.password || url.search || url.hash)
    throw Error('Use a public Source URL without credentials, query or fragment')
  return url.href
}

function references(paragraph, id, byUrl) {
  const refs = new Set()
  // Only the file stem matters. Directories and link titles are skipped, never resolved.
  const pattern = /\[@([\w-]+)\]|\]\((?!\/\/)(?:[^\s():?#]*\/)?([\w-]+)\.(?:md|txt)(?:#[^\s)]*)?(?:\s+(?:"[^"]*"|'[^']*'))?\)|\bRFC\s*([1-9]\d{0,4})\b/gi
  for (const [, key, file, rfc] of paragraph.matchAll(pattern)) {
    const ref = key ?? file ?? 'rfc' + rfc
    if (ref !== id) refs.add(ref)
  }
  for (const [, link] of paragraph.matchAll(/\]\((https:\/\/[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/gi)) {
    try {
      const url = new URL(link)
      if (url.username || url.password || url.search) continue
      url.hash = ''
      const target = byUrl.get(url.href)
      if (target && target !== id) refs.add(target)
      else if (!target) refs.add(url.href)
    } catch { /* skip malformed Markdown */ }
  }
  return [...refs]
}

function locate({text, id}, query, tokens, claim, byUrl) {
  const needle = new Set(tokens.map(fold))
  let best, exactCount = 0
  const escaped = straight(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const literal = new RegExp('(?<![\\p{L}\\p{M}\\p{N}_])' + escaped + '(?![\\p{L}\\p{M}\\p{N}_])', 'gu')
  for (let {start, lines} of paragraphs(text)) {
    if (start === 1 && sourceUrl(lines[0])) {
      lines.shift()
      start++
      if (!lines.length) continue
    }
    const paragraph = clean(lines.join(' '))
    let hit
    for (const {index} of straight(paragraph).matchAll(literal)) {
      // A price of 20 is not a verbatim match for 20.99.
      const end = index + query.length
      if (/\d$/.test(query) && /^[.,]\d/.test(paragraph.slice(end, end + 2))) continue
      if (/^\d/.test(query) && /\d[.,]$/.test(paragraph.slice(Math.max(0, index - 2), index))) continue
      exactCount++
      hit ??= index
    }
    if (best?.literal) continue
    if (hit !== undefined) {
      best = {literal: true, paragraph, start, lines, index: hit, passage: paragraph.slice(hit, hit + query.length)}
      continue
    }
    // Small overlapping windows keep long or unpunctuated inputs bounded.
    for (const sentence of paragraph.split(/(?<=[.!?:])\s+/u)) {
      const parts = sentence.split(' ')
      const width = Math.max(36, tokens.length * 2)
      for (let pos = 0; pos < parts.length; pos += width / 2) {
        const chunk = parts.slice(pos, pos + width)
        const passage = chunk.join(' ')
        if (passage.length > 2000) continue
        const terms = new Set(words(passage).map(fold))
        let shared = 0
        for (const term of terms) if (needle.has(term)) shared++
        const score = 2 * shared / (needle.size + terms.size)
        if (shared >= 2 && shared / needle.size >= (claim ? 0.3 : 0.5) &&
            score > (best?.score ?? 0)) {
          best = {literal: false, score, passage, paragraph, start, lines, index: paragraph.indexOf(passage)}
        }
        if (pos + width >= parts.length) break
      }
    }
  }
  if (!best) return {match: 'none', references: []}
  const {paragraph, passage, index, start, lines} = best
  let first = start, last = start, offset = 0
  for (const line of lines) {
    offset += clean(line).length
    if (offset <= index) first++
    if (offset >= index + passage.length) break
    offset++
    last++
  }
  const left = Math.max(0, index - 140), right = index + passage.length + 140
  return {
    match: best.literal ? 'verbatim' : 'candidate',
    exactCount, lines: [first, last], passage,
    context: (left ? '…' : '') + paragraph.slice(left, right) + (right < paragraph.length ? '…' : ''),
    edits: best.literal ? [] : compare(tokens, words(passage)),
    references: references(paragraph, id, byUrl)
  }
}

export function trace(documents, {query, claim = false, from, primary}) {
  query = clean(query)
  const tokens = words(query)
  if (query.length > 500 || tokens.length > 80 || new Set(tokens.map(fold)).size < 2)
    throw Error('Use 2–80 words with two distinct terms, up to 500 characters')
  const docs = new Map()
  const byUrl = new Map()
  const indexed = documents.map(doc => {
    const url = doc.url ?? sourceUrl(doc.text)
    if (url && byUrl.has(url)) throw Error('Duplicate source URL')
    if (url) byUrl.set(url, doc.id)
    return {...doc, url}
  })
  for (const {id, url, sha256, text} of indexed) {
    if (docs.has(id)) throw Error('Duplicate source ID ' + id)
    docs.set(id, {id, url, sha256, ...locate({id, text}, query, tokens, claim, byUrl)})
  }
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
