#!/usr/bin/env node
import './proxy.js'
import { readFileSync } from 'node:fs'
import { parseArgs, stripVTControlCharacters } from 'node:util'
import { fileURLToPath } from 'node:url'
import { source } from './sources.js'
import { trace } from './trace.js'

const help = `Who Said That? • 1.4.1
  who-said-that demo [--json]
  who-said-that trace "words to check" SOURCE... [options]

Use UTF-8 .txt or .md files, or rfc:NUMBER for a live RFC Editor request.
IDs are file stems or rfcNUMBER. Pass every source explicitly.

  --from ID          Follow references starting here
  --primary ID       Designate the primary source to check
  --claim            Search more loosely for related wording
  --require-primary  Exit 1 unless the designated source contains the quote
                     and is reachable when --from is set
  --json             Return a report or error object
  --version          Print the version
  --help             Show this guide`

function render(report) {
  const out = ['“' + report.query + '”', '']
  for (const doc of report.sources) {
    const where = doc.lines ? ' L' + [...new Set(doc.lines)].join('–') + (doc.section ? '  ·  ' + doc.section : '') : ''
    out.push(doc.id + where + '  ·  ' + doc.match + (doc.id === report.primary ? '  [primary]' : ''))
    if (doc.url) out.push('  ' + doc.url)
    if (report.from) out.push('  ' + (doc.path?.join(' → ') ?? 'No path from ' + report.from))
    if (doc.context) out.push('  ' + doc.context)
    if (doc.exactCount > 1) out.push('  First of ' + doc.exactCount + ' occurrences')
    if (doc.match === 'candidate' || doc.match === 'abridged') out.push('  Compare: ' + doc.passage)
    for (const {mark, source} of doc.marks ?? [])
      out.push('  ' + (mark === '.' ? 'The sentence goes on' + (source ? ': ' + source : ' in the next paragraph')
        : (/^\p{Lu}$/u.test(mark) ? 'The sentence begins: ' : mark + ' stands for: ') + (source || 'nothing')))
    if (doc.edits?.length) out.push('  ' + doc.edits.map(e =>
      (e.in === 'source' ? '+' : '−') + e.word + (e.flag ? ' [' + e.flag + ']' : '')).join(' '))
    else if (doc.match === 'candidate') out.push('  Same words, other punctuation')
    out.push('')
  }
  if (report.missing.length) out.push('Unavailable references: ' + report.missing.join(', '))
  if (report.primary) {
    const {match} = report.sources.find(doc => doc.id === report.primary)
    out.push('Primary (' + report.primary + '): ' + (report.primaryResult !== 'unlinked' ? match
      : match + (match === 'none' ? ', and' : ', but') + ' no path from ' + report.from))
  }
  out.push(report.caution)
  return out.join('\n')
}

function printable(value) {
  return stripVTControlCharacters(value).replace(/[\p{Cc}\p{Cf}]/gu, c => c === '\n' ? c : '�')
}

async function run() {
  const {values, positionals: [command, query, ...files]} = parseArgs({allowPositionals: true, options: {
    from: {type: 'string'}, primary: {type: 'string'}, claim: {type: 'boolean'},
    'require-primary': {type: 'boolean'}, json: {type: 'boolean'}, help: {type: 'boolean'}, version: {type: 'boolean'}
  }})
  if (values.help || process.argv.length === 2) return console.log(help)
  if (values.version) {
    const {version} = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
    return console.log(values.json ? JSON.stringify({version}) : version)
  }
  let options = {query, from: values.from, primary: values.primary, claim: values.claim}
  if (command === 'demo') {
    if (query !== undefined || Object.keys(values).some(k => k !== 'json')) throw Error('demo accepts only --json')
    options = {query: 'The bridge will reopen on Friday.', from: 'post', primary: 'minutes'}
    for (const file of ['post.md', 'article.md', 'minutes.txt'])
      files.push(fileURLToPath(new URL('../examples/' + file, import.meta.url)))
  } else if (command !== 'trace' || !query || !files.length || files.length > 16) {
    throw Error('Use trace "words to check" with 1–16 sources. See --help')
  }
  if (values['require-primary'] && (!values.primary || values.claim))
    throw Error('--require-primary needs --primary in quote mode')
  const documents = []
  for (const spec of files) documents.push(await source(spec))
  const report = trace(documents, options)
  console.log(values.json ? JSON.stringify(report, null, 2) : printable(render(report)))
  if (values['require-primary'] && report.primaryResult !== 'verbatim') process.exitCode = 1
}

run().catch(error => {
  if (process.argv.includes('--json')) console.log(JSON.stringify({schemaVersion: 1, error: error.message}))
  else console.error(printable('who-said-that: ' + error.message))
  process.exitCode = 2
}).finally(() => {
  // A proxy can keep the connection of a request that timed out for minutes, and Node.js would wait for that.
  process.stdout.write('', () => process.exit())
})
