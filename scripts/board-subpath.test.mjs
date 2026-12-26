import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'vite'

test('the production board loads its entry script and styles at either mount point', async (t) => {
  const { output } = await build({ logLevel: 'error', build: { write: false } })
  const html = output.find((file) => file.fileName === 'index.html').source
  const urls = Array.from(html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g), (match) => match[1])
  const entry = output.find((file) => file.type === 'chunk' && file.isEntry)
  const styles = output.filter((file) => file.fileName.endsWith('.css'))
  assert.ok(entry && styles.length)

  for (const mount of ['/', '/fleet-desk/']) {
    await t.test(mount, () => {
      const base = new URL(mount, 'https://example.test')
      const resolved = urls.map((url) => new URL(url, base).href)
      for (const file of [entry, ...styles]) {
        const expected = new URL(file.fileName, base).href
        assert.ok(resolved.includes(expected), `Missing asset at ${expected}`)
      }
    })
  }
})
