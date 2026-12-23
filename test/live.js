import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

function trace(...args) {
  return JSON.parse(execFileSync(process.execPath, ['src/cli.js','trace', ...args,'--json']))
}
const wording = trace('be conservative in what you send, and liberal in what you accept',
  'rfc:9413','rfc:793','--primary','rfc793')
assert.equal(wording.sources[0].match, 'verbatim')
assert.equal(wording.primaryResult, 'candidate')
assert.match(wording.sources[1].passage, /what you do/)
const path = trace('in this document are to be interpreted as described in RFC 2119',
  'rfc:8174','rfc:2119','--from','rfc8174','--primary','rfc2119','--require-primary')
assert.deepEqual(path.sources[1].path, ['rfc8174','rfc2119'])
console.log('Passed live wording and citation checks across four RFCs.')
