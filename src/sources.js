import { open } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'

const limit = 2 * 1024 * 1024
export async function source(spec) {
  const rfc = /^rfc:([1-9]\d{0,4})$/.exec(spec)
  let bytes, id, url
  if (rfc) {
    id = 'rfc' + rfc[1]
    url = 'https://www.rfc-editor.org/rfc/' + id + '.txt'
    const res = await fetch(url, {redirect: 'error', signal: AbortSignal.timeout(15000)}).catch(error => {
      // Node.js only says "fetch failed". The reason is behind it, such as a proxy that blocks the site.
      while (error.cause) error = error.cause
      throw Error('Could not reach www.rfc-editor.org: ' + (error.message || error.code))
    })
    if (!res.ok || !res.headers.get('content-type')?.startsWith('text/plain')) {
      await res.body?.cancel()
      throw Error(id + ' expected text, HTTP ' + res.status)
    }
    const chunks = []
    let size = 0
    for await (const chunk of res.body) {
      size += chunk.length
      if (size > limit) throw Error(id + ' exceeds 2 MiB')
      chunks.push(chunk)
    }
    bytes = Buffer.concat(chunks)
  } else {
    id = basename(spec, extname(spec))
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id) || !/\.(md|txt)$/i.test(spec))
      throw Error('Use file-name.md, file-name.txt or rfc:NUMBER')
    const file = await open(spec)
    try {
      if (!(await file.stat()).isFile()) throw Error('Expected a regular file')
      const buffer = Buffer.alloc(limit + 1)
      let size = 0
      while (size < buffer.length) {
        const { bytesRead } = await file.read(buffer, size, buffer.length - size)
        if (!bytesRead) break
        size += bytesRead
      }
      if (size > limit) throw Error(id + ' exceeds 2 MiB')
      bytes = buffer.subarray(0, size)
    } finally { await file.close() }
  }
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe
  const encoding = utf16 ? 'utf-16le' : isUtf8(bytes) ? 'utf-8' : rfc && 'latin1'
  if (!encoding) throw Error(id + ' is not UTF-8 text. Save it again as UTF-8.')
  let text = new TextDecoder(encoding).decode(bytes)
  if (rfc) text = text.replaceAll('\0', '')
  if (!text.trim() || text.includes('\0')) throw Error(id + ' needs nonempty UTF-8 text')
  return {id, url, text, markdown: /\.md$/i.test(spec), sha256: createHash('sha256').update(bytes).digest('hex')}
}
