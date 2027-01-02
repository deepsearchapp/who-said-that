import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { source } from '../src/sources.js'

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
test('the last line of the text report says whether an unlinked source has the quote', () => {
  const primary = (...given) => {
    const {stdout} = spawnSync(process.execPath, ['src/cli.js', 'trace', ...given], {encoding:'utf8'})
    return /^Primary .*$/m.exec(stdout)[0]
  }
  assert.equal(primary(args[1], args[2], args[3], '--from', 'article', '--primary', 'post'), 'Primary (post): verbatim, but no path from article')
  assert.equal(primary('another quote', args[2], args[3], '--from', 'article', '--primary', 'post'), 'Primary (post): none, and no path from article')
  assert.equal(primary(...args.slice(1, 5), '--from', 'post', '--primary', 'minutes'), 'Primary (minutes): candidate')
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
test('a text file from Windows PowerShell works, other encodings are refused by name', () => {
  const dir = mkdtempSync(join(tmpdir(),'quote-check-'))
  try {
    const file = join(dir,'record.txt')
    const text = 'The café said “not on Friday.”'
    writeFileSync(file,'\ufeff' + text,'utf16le')
    assert.equal(run(0,'trace',text,file,'--primary','record','--require-primary').primaryResult, 'verbatim')
    writeFileSync(file,text,'latin1')
    assert.match(run(2,'trace',text,file).error, /^record is not UTF-8 text/)
  } finally { rmSync(dir,{recursive:true}) }
})
test('old RFCs with Latin-1 letters or padding can be read', async t => {
  const {fetch} = globalThis
  t.after(() => { globalThis.fetch = fetch })
  const bytes = Buffer.from('An accent becomes \xc9.\n\0\0\0\fNext page','latin1')
  globalThis.fetch = async () => new Response(bytes,{headers:{'content-type':'text/plain'}})
  assert.equal((await source('rfc:2557')).text, 'An accent becomes É.\n\fNext page')
})
test('the gate reads Markdown and refuses a quote that leaves words out', () => {
  const dir = mkdtempSync(join(tmpdir(),'quote-check-'))
  try {
    const file = join(dir,'record.md')
    writeFileSync(file,'> The bridge will **not**\n> reopen on Friday.\n')
    const gate = [file,'--primary','record','--require-primary']
    assert.equal(run(0,'trace','The bridge will not reopen on Friday.',...gate).primaryResult, 'verbatim')
    const r = run(1,'trace','The bridge will … reopen on Friday.',...gate)
    assert.equal(r.primaryResult, 'abridged')
    assert.deepEqual(r.sources[0].marks, [{mark:'…', source:'not'}])
  } finally { rmSync(dir,{recursive:true}) }
})
test('the text report says what stands in the source', () => {
  const report = query => spawnSync(process.execPath, ['src/cli.js','trace',query,args[4]], {encoding:'utf8'}).stdout
  assert.match(report('The bridge will … reopen on Friday.'), /abridged\n.*\n  Compare: The bridge will not reopen on Friday\.\n  … stands for: not\n\n/)
  assert.match(report('Inspectors will revisit the site.'), /abridged\n.*\n  Compare: Inspectors will revisit the site\n  The sentence goes on: on Monday\.\n\n/)
  assert.match(report('The bridge will not, reopen on Friday.'), /candidate\n.*\n  Compare: .*\n  Same words, other punctuation\n\n/)
  assert.match(report('Two inspectors revisit the site.'), /candidate\n.*\n  Compare: .*\n  The sentence goes on: on Monday\.\n  −Two/)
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

const needsProxySupport = !process.allowedNodeEnvironmentFlags.has('--use-env-proxy') && 'needs Node.js 22.21'
test('the proxy from the environment is used, and a blocked site is named', {skip: needsProxySupport}, async () => {
  const asked = []
  const proxy = createServer().on('connect', (request, socket) => {
    asked.push(request.url)
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  })
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
  const address = '127.0.0.1:' + proxy.address().port
  const env = {...process.env, https_proxy: address, HTTPS_PROXY: address, no_proxy: '', NO_PROXY: '', NODE_USE_ENV_PROXY: ''}
  const run = promisify(execFile)(process.execPath, ['src/cli.js', 'trace', 'any words', 'rfc:793'], {env})
  const {code, stderr} = await run.catch(error => error)
  proxy.close()
  assert.deepEqual(asked, ['www.rfc-editor.org:443'])
  assert.equal(code, 2)
  assert.match(stderr, /^who-said-that: Could not reach www\.rfc-editor\.org: .*403/)
})

const blocked = 'data:text/javascript,globalThis.fetch=async()=>new Response("",{status:403,headers:{"x-deny-reason":"host_not_allowed"}})'
test('a proxy that answers in place of the site is recognized', () => {
  const {status, stderr} = spawnSync(process.execPath, ['--import', blocked, 'src/cli.js', 'trace', 'any words', 'rfc:793'], {encoding: 'utf8'})
  assert.equal(status, 2)
  assert.match(stderr, /Could not reach www\.rfc-editor\.org: a proxy blocked the request/)
})

test('a command ends with its answer or when it is stopped, even if the proxy never answers', {skip: needsProxySupport}, async t => {
  const proxy = createServer().on('connect', (request, socket) => {
    socket.on('error', () => {})
    t.after(() => socket.destroy())
  })
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
  t.after(() => proxy.close())
  const address = '127.0.0.1:' + proxy.address().port
  const env = {...process.env, https_proxy: address, HTTPS_PROXY: address, no_proxy: '', NO_PROXY: '', NODE_USE_ENV_PROXY: ''}
  const args = ['src/cli.js', 'trace', 'any words', 'rfc:793']
  const soon = 'data:text/javascript,const{timeout}=AbortSignal;AbortSignal.timeout=()=>timeout.call(AbortSignal,500)'
  const run = promisify(execFile)(process.execPath, ['--import', soon, ...args], {env, timeout: 10000})
  const {code, stderr} = await run.catch(error => error)
  assert.equal(code, 2)
  assert.match(stderr, /due to timeout/)

  // Windows can't replace one process with another, so there the second one goes on for a while.
  if (process.platform === 'win32') return
  const child = spawn(process.execPath, args, {env})
  await once(proxy, 'connect')
  child.kill('SIGKILL')
  // The output stays open as long as any process can write to it.
  await once(child, 'close', {signal: AbortSignal.timeout(5000)})
})
