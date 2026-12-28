import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { run } from './fetch-live-prs.mjs'

function exportEmpty(output) {
  return run(['node', 'fetch-live-prs.mjs', '--output', output], () =>
    JSON.stringify({ data: { search: { nodes: [], pageInfo: { hasNextPage: false } } } }))
}

for (const existing of [true, false]) {
  test(`a partial write ${existing ? 'preserves the previous snapshot' : 'leaves no first snapshot'}`, (t) => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-write-'))
    const output = join(dir, 'live.json')
    if (existing) fs.writeFileSync(output, 'previous snapshot')
    const write = fs.writeFileSync
    const failure = new Error('disk full')
    const stub = t.mock.method(fs, 'writeFileSync', (file, data, options) => {
      write(file, data.slice(0, 1), options)
      throw failure
    })
    syncBuiltinESMExports()
    try {
      assert.throws(() => exportEmpty(output), failure)
    } finally {
      stub.mock.restore()
      syncBuiltinESMExports()
    }
    assert.deepEqual(fs.readdirSync(dir), existing ? ['live.json'] : [])
    if (existing) assert.equal(fs.readFileSync(output, 'utf8'), 'previous snapshot')
    assert.equal(exportEmpty(output).count, 0)
    assert.equal(fs.readFileSync(output, 'utf8'), '[]\n')
  })
}

test('a failed rename leaves the old snapshot and no staging file', (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-write-'))
  const output = join(dir, 'live.json')
  fs.writeFileSync(output, 'previous snapshot')
  const stub = t.mock.method(fs, 'renameSync', (source, destination) => {
    assert.equal(destination, output)
    assert.equal(fs.readFileSync(source, 'utf8'), '[]\n')
    assert.equal(fs.readFileSync(output, 'utf8'), 'previous snapshot')
    throw new Error('rename failed')
  })
  syncBuiltinESMExports()
  try {
    assert.throws(() => exportEmpty(output), /rename failed/)
  } finally {
    stub.mock.restore()
    syncBuiltinESMExports()
  }
  assert.deepEqual(fs.readdirSync(dir), ['live.json'])
  assert.equal(fs.readFileSync(output, 'utf8'), 'previous snapshot')
})

test('a symlink still points to the updated private snapshot', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-write-'))
  const output = join(dir, 'live.json')
  const target = join(dir, 'snapshot.json')
  fs.writeFileSync(target, 'previous snapshot', { mode: 0o600 })
  fs.symlinkSync('snapshot.json', output)
  exportEmpty(output)
  assert.equal(fs.readlinkSync(output), 'snapshot.json')
  assert.equal(fs.readFileSync(target, 'utf8'), '[]\n')
  assert.equal(fs.statSync(target).mode & 0o777, 0o600)
})

test('a refresh keeps the existing snapshot mode under a stricter umask', { skip: process.platform === 'win32' }, () => {
  const output = join(fs.mkdtempSync(join(tmpdir(), 'fleet-write-')), 'live.json')
  fs.writeFileSync(output, 'previous snapshot')
  fs.chmodSync(output, 0o640)
  const mask = process.umask(0o077)
  try {
    exportEmpty(output)
  } finally {
    process.umask(mask)
  }
  assert.equal(fs.statSync(output).mode & 0o777, 0o640)
})

test('the first refresh follows relative and absolute links to a missing snapshot', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-write-'))
  const output = join(dir, 'live.json')
  const target = join(dir, 'snapshots', 'current.json')
  fs.mkdirSync(join(dir, 'snapshots'))
  fs.symlinkSync('snapshots/next.json', output)
  fs.symlinkSync(target, join(dir, 'snapshots', 'next.json'))
  assert.equal(exportEmpty(output).output, output)
  assert.equal(fs.readFileSync(target, 'utf8'), '[]\n')
  assert.equal(fs.readlinkSync(output), 'snapshots/next.json')
  assert.equal(fs.readlinkSync(join(dir, 'snapshots', 'next.json')), target)
})

test('a symlink loop fails without replacing either link', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-write-'))
  const output = join(dir, 'live.json')
  fs.symlinkSync('next.json', output)
  fs.symlinkSync('live.json', join(dir, 'next.json'))
  assert.throws(() => exportEmpty(output), /loop|too many/i)
  assert.equal(fs.readlinkSync(output), 'next.json')
  assert.equal(fs.readlinkSync(join(dir, 'next.json')), 'live.json')
})

for (const [code, mode, refresh] of [
  ['EPERM', 0o600, true],
  ['EPERM', 0o664, true],
  ['EPERM', 0o644, true],
  ['ENOTSUP', 0o640, true],
  ['EIO', 0o640, false],
  ['EPERM', 0o200, false],
]) {
  test(`mode restore ${code} on ${mode.toString(8)} ${refresh ? 'allows a private refresh' : 'keeps the original'}`,
    { skip: process.platform === 'win32' }, (t) => {
      const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-write-'))
      const output = join(dir, 'live.json')
      fs.writeFileSync(output, 'previous snapshot')
      fs.chmodSync(output, mode)
      const warnings = []
      t.mock.method(console, 'warn', message => warnings.push(message))
      const stub = t.mock.method(fs, 'fchmodSync', () => {
        throw Object.assign(new Error('mode restore failed'), { code })
      })
      syncBuiltinESMExports()
      try {
        if (refresh) exportEmpty(output)
        else assert.throws(() => exportEmpty(output), { code })
      } finally {
        stub.mock.restore()
        syncBuiltinESMExports()
      }
      assert.deepEqual(fs.readdirSync(dir), ['live.json'])
      if (refresh && mode !== 0o600) {
        assert.equal(warnings.length, 1)
        assert.match(warnings[0], /group or other access/)
      } else {
        assert.deepEqual(warnings, [])
      }
      assert.equal(fs.statSync(output).mode & 0o777, refresh ? 0o600 : mode)
      fs.chmodSync(output, 0o600)
      assert.equal(fs.readFileSync(output, 'utf8'), refresh ? '[]\n' : 'previous snapshot')
    })
}

for (const existing of [true, false]) {
  test(`a slow refresh preserves a snapshot ${existing ? 'replaced' : 'created'} while fetching`, () => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-overlap-'))
    const output = join(dir, 'live.json')
    if (existing) fs.writeFileSync(output, '[]\n')
    const newer = JSON.stringify([{ title: 'newer result' }])
    assert.throws(() => run(['node', 'script', '--output', output], () => {
      const next = join(dir, 'new.json')
      fs.writeFileSync(next, newer)
      fs.renameSync(next, output)
      return JSON.stringify({ data: { search: { nodes: [], pageInfo: { hasNextPage: false } } } })
    }), /snapshot changed/i)
    assert.equal(fs.readFileSync(output, 'utf8'), newer)
    assert.deepEqual(fs.readdirSync(dir), ['live.json'])
    assert.equal(exportEmpty(output).count, 0)
  })
}

test('another exporter cannot publish between the version check and rename', (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-overlap-'))
  const output = join(dir, 'live.json')
  const other = join(dir, 'other.json')
  fs.writeFileSync(output, 'previous')
  const rename = fs.renameSync
  const stub = t.mock.method(fs, 'renameSync', (from, to) => {
    stub.mock.restore()
    syncBuiltinESMExports()
    assert.equal(exportEmpty(other).count, 0)
    assert.throws(() => exportEmpty(output), /another refresh/i)
    rename(from, to)
  })
  syncBuiltinESMExports()
  try {
    assert.equal(exportEmpty(output).count, 0)
  } finally {
    stub.mock.restore()
    syncBuiltinESMExports()
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['live.json', 'other.json'])
  assert.equal(exportEmpty(output).count, 0)
})

test('a busy destination leaves the existing lock and snapshot untouched', () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-overlap-'))
  const output = join(dir, 'live.json')
  fs.writeFileSync(output, 'previous')
  fs.mkdirSync(`${output}.fleet-lock`)
  assert.throws(() => exportEmpty(output), /another refresh/i)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['live.json', 'live.json.fleet-lock'])
  assert.equal(fs.readFileSync(output, 'utf8'), 'previous')
})

test('a long valid destination name still accepts refreshes', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'fleet-overlap-'))
  const output = join(dir, 'x'.repeat(250))
  assert.equal(exportEmpty(output).count, 0)
  assert.equal(fs.readFileSync(output, 'utf8'), '[]\n')
})
