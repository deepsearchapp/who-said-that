import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function run(status, ...args) {
  const result = spawnSync(process.execPath, ['src/cli.js', ...args, '--json'], {encoding:'utf8'})
  assert.equal(result.status, status, result.stdout + result.stderr)
  assert.equal(result.stderr, '')
  return JSON.parse(result.stdout)
}
const args = ['trace','The bridge will reopen on Friday.', 'examples/post.md','examples/article.md','examples/minutes.txt','--from','post','--require-primary']

test('demo finds the dropped negation and emits receipts', () => {
  const r = run(0, 'demo')
  assert.equal(r.schemaVersion, 1)
  assert.deepEqual(r.sources[2].edits, [{in:'source', word:'not', flag:'qualifier'}])
  assert.deepEqual(r.sources[2].path, ['post','article','minutes'])
  for (const s of r.sources) assert.match(s.sha256, /^[a-f0-9]{64}$/)
})

test('strict mode checks only the designated document', () => {
  assert.equal(run(1,...args,'--primary','minutes').primaryResult, 'candidate')
  assert.equal(run(0,...args,'--primary','article').primaryResult, 'verbatim')
})
test('a disconnected exact quote fails the gate', () => {
  assert.equal(run(1, 'trace',args[1],args[2],args[3],'--from','article','--primary','post','--require-primary').primaryResult, 'unlinked')
})
test('invalid controls and unknown IDs fail with machine-readable errors', () => {
  for (const tail of [[], ['--primary','lost'], ['--primary','article','--claim'], ['--typo']])
    assert.ok(run(2,...args,...tail).error)
})
test('duplicate IDs and underspecified queries fail', () => {
  assert.match(run(2,'trace','two words',args[2],args[2]).error,/Duplicate/)
  assert.match(run(2,'trace','water',args[2]).error,/distinct/)
})
test('reject unsafe network specs and oversized, binary or empty sources', () => {
  for (const spec of ['rfc:1/../../2','https://example.org','rfc:0'])
    assert.ok(run(2,'trace','two words',spec).error)
  const dir = mkdtempSync(join(tmpdir(),'quote-check-'))
  try {
    const file = join(dir,'record.txt')
    for (const data of ['', 'a\0b', Buffer.from([255]), Buffer.alloc(2097153,65)]) {
      writeFileSync(file,data)
      assert.ok(run(2,'trace','two words',file).error)
    }
  } finally { rmSync(dir,{recursive:true}) }
})
test('missing command in JSON mode is an error', () => {
  assert.ok(run(2).error)
})

test('--version matches package.json', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  const result = spawnSync(process.execPath, ['src/cli.js', '--version'], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), version)
})
