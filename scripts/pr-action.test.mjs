import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const script = new URL('./pr-action.mjs', import.meta.url)
// Even a regressed --execute guard must never reach an installed GitHub CLI.
const run = (...args) => spawnSync(process.execPath, [script.pathname, ...args], {
  encoding: 'utf8', env: { ...process.env, PATH: '' },
})

for (const winner of [
  'https://github.com/example/project/pull/12',
  'https://github.com/EXAMPLE/PROJECT/pull/12',
  'https://github.com/example/project/pull/012?tab=files#discussion',
]) {
  test(`rejects self-duplicate alias ${winner}`, () => {
    const result = run('close-as-dupe', 'https://github.com/example/project/pull/12', winner)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /cannot be its own duplicate/i)
    assert.equal(result.stdout, '')
  })
}

test('keeps a distinct winning PR as a dry run', () => {
  const result = run('close-as-dupe', 'https://github.com/example/project/pull/12', 'https://github.com/example/project/pull/13')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr close 12/)
  assert.match(result.stdout, /duplicate of https:\/\/github.com\/example\/project\/pull\/13/)
})

test('allows equal PR numbers in different repositories', () => {
  const result = run('close-as-dupe', 'https://github.com/example/project/pull/12', 'https://github.com/example/other/pull/12')
  assert.equal(result.status, 0)
})

test('preserves update-branch dry runs', () => {
  const result = run('update-branch', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /gh pr update-branch 12 --repo example\/project/)
})

test('preserves view pull request dry runs', () => {
  const result = run('view', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr view 12 --repo example\/project/)
})

test('preserves browse pull request dry runs', () => {
  const result = run('browse', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr view 12 --repo example\/project --web/)
})

test('preserves web pull request alias dry runs', () => {
  const result = run('web', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr view 12 --repo example\/project --web/)
})

test('preserves files pull request dry runs', () => {
  const result = run('files', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr diff 12 --repo example\/project --name-only/)
})

test('preserves review pull request dry runs', () => {
  const result = run('review', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr view 12 --repo example\/project --json reviews,latestReviews/)
})

test('preserves status pull request dry runs', () => {
  const result = run('status', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr view 12 --repo example\/project --json state,reviewDecision,mergeable,mergeStateStatus/)
})

test('preserves diff pull request dry runs', () => {
  const result = run('diff', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr diff 12 --repo example\/project/)
})

test('preserves checks pull request dry runs', () => {
  const result = run('checks', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr checks 12 --repo example\/project/)
})

test('preserves checkout pull request dry runs', () => {
  const result = run('checkout', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr checkout 12 --repo example\/project/)
})

test('preserves ready pull request dry runs', () => {
  const result = run('ready', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr ready 12 --repo example\/project/)
})

test('preserves close pull request dry runs', () => {
  const result = run('close', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr close 12 --repo example\/project/)
})

test('preserves reopen pull request dry runs', () => {
  const result = run('reopen', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr reopen 12 --repo example\/project/)
})

test('preserves merge pull request dry runs', () => {
  const result = run('merge', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr merge 12 --repo example\/project/)
})

test('preserves lock pull request dry runs', () => {
  const result = run('lock', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr lock 12 --repo example\/project/)
})

test('preserves unlock pull request dry runs', () => {
  const result = run('unlock', 'https://github.com/example/project/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr unlock 12 --repo example\/project/)
})

test('preserves comment pull request dry runs', () => {
  const result = run('comment', 'https://github.com/example/project/pull/12', 'LGTM! Great work.')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /gh pr comment 12 --repo example\/project --body 'LGTM! Great work\.'/)
})

test('rejects self-duplicate before execution with gh unavailable', () => {
  const result = run('close-as-dupe', 'https://github.com/example/project/pull/12',
    'https://github.com/EXAMPLE/PROJECT/pull/12', '--execute')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /cannot be its own duplicate/i)
  assert.equal(result.stdout, '')
})

for (const encodedUrl of [
  'https://github.com/%65xample/project/pull/12',
  'https://github.com/example/%70roject/pull/12',
  'https://github.com/example/pro%6Aect/pull/12',
  'https://github.com/example/%2570roject/pull/12',
]) {
  for (const mode of [[], ['--execute']]) {
    for (const [label, args] of [
      ['duplicate', ['close-as-dupe', encodedUrl, 'https://github.com/example/project/pull/12']],
      ['winner', ['close-as-dupe', 'https://github.com/example/project/pull/12', encodedUrl]],
      ['update', ['update-branch', encodedUrl]],
      ['checkout', ['checkout', encodedUrl]],
      ['ready', ['ready', encodedUrl]],
    ]) {
      test(`rejects encoded ${label} URL ${encodedUrl} in ${mode.length ? 'execute' : 'dry-run'} mode`, () => {
        const result = run(...args, ...mode)
        assert.equal(result.status, 1)
        assert.match(result.stderr, /Expected https:\/\/github.com\//)
        assert.equal(result.stdout, '')
      })
    }
  }
}

test('preserves normal owner and repository punctuation', () => {
  const result = run('update-branch', 'https://github.com/example-org/project.name_2/pull/12')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /gh pr update-branch 12 --repo example-org\/project\.name_2/)
})

test('treats a non-trailing --execute as comment text, not a switch', () => {
  const result = run('comment', 'https://github.com/example/project/pull/12', 'please', '--execute', 'the', 'review')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.doesNotMatch(result.stdout, /Executing/)
  assert.match(result.stdout, /--body 'please --execute the review'/)
})

test('treats -h and --help inside a comment body as text, not a help request', () => {
  const result = run('comment', 'https://github.com/example/project/pull/12', 'try', '--help', 'or', '-h')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /DRY RUN/)
  assert.match(result.stdout, /--body 'try --help or -h'/)
})

test('single-quotes dry-run arguments so a copied command cannot expand them', () => {
  const result = run('comment', 'https://github.com/example/project/pull/12', "it's $(id) `whoami`")
  assert.equal(result.status, 0)
  assert.ok(result.stdout.includes("--body 'it'\\''s $(id) `whoami`'"), result.stdout)
})

for (const url of ['https://github.com/$(id)/project/pull/12', 'https://github.com/example/pro;ject/pull/12']) {
  test(`rejects shell characters in owner or repository: ${url}`, () => {
    const result = run('view', url)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
  })
}

test('lists both browser actions in help', () => {
  const result = run('--help')
  assert.match(result.stderr, /-- browse <pr-url>/)
  assert.match(result.stderr, /-- web <pr-url>/)
})

for (const action of ['browse', 'web']) {
  test(`executes ${action} via a local gh fixture`, { skip: process.platform === 'win32' }, t => {
    const dir = mkdtempSync(join(tmpdir(), 'pr-action-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(join(dir, 'gh'), '#!/bin/sh\nprintf "fixture:%s\\n" "$@"\n', { mode: 0o700 })
    const result = spawnSync(process.execPath, [
      script.pathname, action, 'https://github.com/example/project/pull/12', '--execute',
    ], { encoding: 'utf8', env: { PATH: dir } })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.stdout.split('\n').filter(line => line.startsWith('fixture:')), [
      'fixture:pr', 'fixture:view', 'fixture:12', 'fixture:--repo', 'fixture:example/project', 'fixture:--web',
    ])
  })
}

test('keeps indentation in Markdown code blocks', () => {
  const result = run('comment', 'https://github.com/example/project/pull/12', '    code')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /--body '    code'/)
})

test('rejects a whitespace-only comment', () => {
  const result = run('comment', 'https://github.com/example/project/pull/12', '    ')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /must not be empty/)
})
