import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { filters, parsePullRequestSnapshot, snapshotAuthor } from '../src/pr-helpers.ts'
import { PAGE_SIZE, collectPulls, failedChecks, mapPull, orgAllowlist, parsePageSize, readOption, rollupFailingChecks, run } from './fetch-live-prs.mjs'

function page(nodes, hasNextPage, endCursor) {
  return JSON.stringify({
    data: {
      search: {
        pageInfo: { hasNextPage, endCursor },
        nodes,
      },
    },
  })
}

function pr(n, repo = 'example/project') {
  return {
    number: n,
    title: `PR ${n}`,
    url: `https://github.com/${repo}/pull/${n}`,
    author: { login: 'mangeshraut712' },
    repository: { nameWithOwner: repo, owner: { login: repo.split('/')[0] } },
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    reviewDecision: 'REVIEW_REQUIRED',
    labels: { pageInfo: { hasNextPage: false }, nodes: [] },
    updatedAt: '2026-11-10T00:00:00Z',
    statusCheckRollup: { contexts: { nodes: [] } },
  }
}

test('the export does not attribute a missing author to the search filter', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-author-')), 'prs.json')
  const known = { ...pr(1), author: { login: 'octocat' } }
  for (const author of [null, {}, { login: null }]) {
    const unknown = { ...pr(2), author }
    run(['node', 'script', '--author', 'octocat', '--output', output],
      () => page([known, unknown], false, null))
    const rows = parsePullRequestSnapshot(JSON.parse(readFileSync(output, 'utf8')))
    assert.equal(rows.length, 2)
    assert.equal(snapshotAuthor(rows.slice(0, 1)), 'octocat')
    assert.equal(snapshotAuthor(rows), null)
  }
})

test('collectPulls walks every GraphQL search page past the 100-item cap', () => {
  const first = Array.from({ length: 100 }, (_, i) => pr(i + 1))
  const second = Array.from({ length: 54 }, (_, i) => pr(i + 101))
  const cursors = []
  const runGraphql = (cursor) => {
    cursors.push(cursor)
    if (!cursor) return page(first, true, 'cursor-page-2')
    if (cursor === 'cursor-page-2') return page(second, false, null)
    throw new Error(`unexpected cursor ${cursor}`)
  }

  const prs = collectPulls(runGraphql, 'mangeshraut712')
  assert.deepEqual(cursors, [undefined, 'cursor-page-2'])
  assert.equal(prs.length, 154)
  assert.equal(prs[0].number, 1)
  assert.equal(prs[99].number, 100)
  assert.equal(prs[100].number, 101)
  assert.equal(prs[153].number, 154)
  assert.equal(prs[0].repo, 'example/project')
})

test('run writes every page to the fixture file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-desk-'))
  const output = join(dir, 'live-prs.json')
  const first = [pr(1), pr(2)]
  const second = [pr(3)]
  const runGraphql = (cursor) => (cursor ? page(second, false, null) : page(first, true, 'c2'))
  const result = run(['node', 'fetch-live-prs.mjs', '--output', output], runGraphql)
  assert.equal(result.count, 3)
  const written = JSON.parse(readFileSync(output, 'utf8'))
  assert.deepEqual(written.map((item) => item.number), [1, 2, 3])
})

test('run preserves the existing snapshot when a next page has no cursor', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-desk-')), 'live-prs.json')
  const previous = JSON.stringify([{ number: 99 }])
  writeFileSync(output, previous)

  assert.throws(
    () => run(['node', 'fetch-live-prs.mjs', '--output', output], () => page([pr(1)], true, null)),
    /missing next-page cursor/,
  )
  assert.equal(readFileSync(output, 'utf8'), previous)
})

test('run preserves the existing snapshot when GitHub returns partial data with errors', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-desk-')), 'live-prs.json')
  const previous = JSON.stringify([{ number: 99 }])
  writeFileSync(output, previous)
  const second = JSON.parse(page([pr(2), null], false, null))
  second.errors = [{ message: 'GitHub could not resolve all results.' }]
  const runGraphql = (cursor) => (cursor ? JSON.stringify(second) : page([pr(1)], true, 'c2'))

  assert.throws(
    () => run(['node', 'fetch-live-prs.mjs', '--output', output], runGraphql),
    /GitHub could not resolve all results\./,
  )
  assert.equal(readFileSync(output, 'utf8'), previous)
})

test('collectPulls rejects a repeated cursor without fetching it again', () => {
  const cursors = []
  const runGraphql = (cursor) => {
    cursors.push(cursor)
    if (cursors.length > 2) throw new Error('fetched a repeated cursor')
    return page([pr(cursors.length)], true, 'c2')
  }

  assert.throws(() => collectPulls(runGraphql, 'mangeshraut712'), /repeated next-page cursor/)
  assert.deepEqual(cursors, [undefined, 'c2'])
})

test('collectPulls drops a collaborator-blocked OpenAI CreatePR and a pyrefly vanity stub', () => {
  const blocked = pr(7, 'openai/codex')
  blocked.title = 'CreatePR: add a collaborator-only workflow'
  blocked.labels = { pageInfo: { hasNextPage: false }, nodes: [{ name: 'collaborator-blocked' }] }
  const vanity = pr(8, 'facebook/pyrefly')
  vanity.title = 'add a fixture-stub for the vanity demo'
  const kept = pr(9, 'microsoft/vscode')
  const prs = collectPulls(() => page([blocked, vanity, kept], false, null), 'mangeshraut712')
  assert.deepEqual(prs.map((item) => item.number), [9])
})

test('mapPull shares organization allowlist with src/config.ts', () => {
  for (const repo of [
    'google/adk-go',
    'google-gemini/cookbook',
    'salesforce/zana',
    'intel/dokimi',
    'ibm/javacore-analyser',
    'carbon-design-system/carbon',
    'awslabs/stickler',
  ]) {
    const mapped = mapPull(pr(42, repo), 'mangeshraut712')
    assert.equal(mapped.orgAllowlisted, true, `${repo} should be allowlisted`)
  }
  assert.equal(mapPull(pr(43, 'unaffiliated/example'), 'mangeshraut712').orgAllowlisted, false)
  assert.equal(orgAllowlist.has('google'), true)
  assert.equal(orgAllowlist.has('salesforce'), true)
})

test('failedChecks extracts failing CheckRun and StatusContext entries without duplicates', () => {
  const contexts = [
    { __typename: 'CheckRun', name: 'unit-tests', conclusion: 'FAILURE' },
    { __typename: 'CheckRun', name: 'unit-tests', conclusion: 'TIMED_OUT' },
    { __typename: 'CheckRun', name: 'lint', conclusion: 'SUCCESS' },
    { __typename: 'StatusContext', context: 'cla/google', state: 'FAILURE' },
    { __typename: 'StatusContext', context: 'codecov', state: 'SUCCESS' },
  ]
  assert.deepEqual(failedChecks(contexts), ['unit-tests', 'cla/google'])
})

test('parsePageSize defaults to PAGE_SIZE and rejects out-of-range values', () => {
  assert.equal(parsePageSize(undefined), PAGE_SIZE)
  assert.equal(parsePageSize(''), PAGE_SIZE)
  assert.equal(parsePageSize('50'), 50)
  assert.throws(() => parsePageSize('0'), /Invalid --page-size/)
  assert.throws(() => parsePageSize('101'), /Invalid --page-size/)
  assert.throws(() => parsePageSize('12.5'), /Invalid --page-size/)
  assert.throws(() => parsePageSize('abc'), /Invalid --page-size/)
})

test('readOption supports inline --flag=value and rejects missing option values', () => {
  assert.equal(readOption(['node', 'script', '--author=octocat'], '--author', 'default'), 'octocat')
  assert.equal(readOption(['node', 'script', '--page-size=15'], '--page-size', undefined), '15')
  assert.equal(readOption(['node', 'script'], '--author', 'default'), 'default')
  assert.throws(() => readOption(['node', 'script', '--output'], '--output', 'out.json'), /Missing value for --output/)
  assert.throws(
    () => readOption(['node', 'script', '--output', '--author', 'octocat'], '--output', 'out.json'),
    /Missing value for --output/,
  )
  assert.throws(() => readOption(['node', 'script', '--author='], '--author', 'default'), /Missing value for --author/)
})

test('ambiguous refresh options stop before fetching or replacing a snapshot', () => {
  let calls = 0
  for (const args of [
    ['--ouput', 'report.json'],
    ['--auther=octocat'],
    ['--output', 'two', 'words.json'],
    ['--output', 'one.json', '--output=two.json'],
    ['--author=one', '--author', 'two'],
    ['--page-size=10', '--page-size=20'],
  ]) {
    assert.throws(() => run(['node', 'script', ...args], () => {
      calls++
      throw new Error('Unexpected fetch')
    }), /Unknown refresh option|Repeated refresh option|Unexpected positional argument/)
  }
  assert.equal(calls, 0)
})

test('a quoted output path can contain spaces and equals signs', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-path-')), 'two words=v1.json')
  run(['node', 'script', '--author=octocat', '--output=' + output, '--page-size', '25'],
    () => page([], false, null))
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), [])
})

test('collectPulls surfaces GraphQL errors when data.search is absent', () => {
  assert.throws(
    () => collectPulls(() => JSON.stringify({ errors: [{ message: 'API rate limit exceeded' }] }), 'mangeshraut712'),
    /API rate limit exceeded/,
  )
  assert.throws(
    () => collectPulls(() => JSON.stringify({ data: {} }), 'mangeshraut712'),
    /did not include data\.search/,
  )
})

test('unfinished checks stay out of ready without becoming failed checks', () => {
  const ready = filters.find((filter) => filter.id === 'ready')
  const red = filters.find((filter) => filter.id === 'ci-red')
  const pull = { ...pr(1), reviewDecision: 'APPROVED' }
  const pending = { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: null, name: 'lint' }
  const failed = { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE', name: 'unit' }
  for (const rollup of [
    { state: 'PENDING' },
    { state: 'EXPECTED' },
    { contexts: { nodes: [pending] } },
    { contexts: { nodes: [{ __typename: 'StatusContext', state: 'PENDING' }] } },
  ]) {
    const rows = collectPulls(() => page([{ ...pull, statusCheckRollup: rollup }], false, null))
    const [row] = parsePullRequestSnapshot(JSON.parse(JSON.stringify(rows)))
    assert.equal(ready.matches(row), false)
    assert.equal(red.matches(row), false)
    assert.equal(row.checksPending, true)
  }
  const mixed = mapPull({ ...pull, statusCheckRollup: { state: 'FAILURE', contexts: { nodes: [pending, failed] } } })
  assert.equal(mixed.checksPending, true)
  assert.deepEqual(mixed.failingChecks, ['unit'])
  assert.equal(red.matches(mixed), true)
  for (const rollup of [null, { state: 'SUCCESS' }, { contexts: { nodes: [{ ...pending, status: 'COMPLETED', conclusion: 'SKIPPED' }] } }]) {
    assert.equal(ready.matches(mapPull({ ...pull, statusCheckRollup: rollup })), true)
  }
})

test('a status change during pagination is a conflicting duplicate', () => {
  const pull = { ...pr(1), reviewDecision: 'APPROVED' }
  const runner = (cursor) => cursor
    ? page([{ ...pull, statusCheckRollup: { state: 'PENDING' } }], false, null)
    : page([{ ...pull, statusCheckRollup: { state: 'SUCCESS' } }], true, 'second')
  assert.throws(() => collectPulls(runner), /Conflicting duplicate/)
})

test('rollupFailingChecks flags a failed rollup whose failing check is past the first 100 contexts', () => {
  const passing = Array.from({ length: 100 }, (_, i) => ({ __typename: 'CheckRun', name: `job-${i}`, status: 'COMPLETED', conclusion: 'SUCCESS' }))
  const rollup = { state: 'FAILURE', contexts: { totalCount: 140, pageInfo: { hasNextPage: true }, nodes: passing } }
  assert.deepEqual(rollupFailingChecks(rollup), ['check rollup FAILURE (read 100 of 140 checks)'])
})

test('rollupFailingChecks keeps named failures and does not invent one when every check was read', () => {
  const failing = { __typename: 'CheckRun', name: 'unit-tests', status: 'COMPLETED', conclusion: 'FAILURE' }
  assert.deepEqual(
    rollupFailingChecks({ state: 'FAILURE', contexts: { totalCount: 140, pageInfo: { hasNextPage: true }, nodes: [failing] } }),
    ['unit-tests'],
  )
  assert.deepEqual(
    rollupFailingChecks({ state: 'FAILURE', contexts: { totalCount: 0, pageInfo: { hasNextPage: false }, nodes: [] } }),
    [],
  )
  assert.deepEqual(rollupFailingChecks({ state: 'SUCCESS', contexts: { totalCount: 140, pageInfo: { hasNextPage: true }, nodes: [] } }), [])
  assert.deepEqual(rollupFailingChecks(null), [])
})

test('explicit failures without a name stay visible under any aggregate state', () => {
  const blank = { __typename: 'CheckRun', name: '  ', conclusion: 'FAILURE' }
  const missing = { __typename: 'StatusContext', state: 'ERROR' }
  for (const state of ['SUCCESS', 'PENDING', undefined]) {
    for (const nodes of [[blank], [missing], [blank, missing]]) {
      const rollup = { state, contexts: { nodes } }
      assert.deepEqual(rollupFailingChecks(rollup), ['Unnamed failing check'])
    }
    const named = { ...blank, name: 'build' }
    assert.deepEqual(rollupFailingChecks({ state, contexts: { nodes: [blank, named] } }), ['build'])
    assert.deepEqual(rollupFailingChecks({ state, contexts: { nodes: [{ ...blank, conclusion: 'SUCCESS' }] } }), [])
  }
})

test('a failed rollup with missing details cannot produce a ready card', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-desk-')), 'live-prs.json')
  const incomplete = [
    null,
    { totalCount: 1, nodes: [] },
    { totalCount: 1, nodes: [null] },
    { nodes: [{ __typename: 'StatusContext', state: 'ERROR' }] },
    { nodes: [{ __typename: 'CheckRun', conclusion: 'FAILURE', name: '  ' }] },
  ]
  const pulls = incomplete.map((contexts, i) => ({
    ...pr(i + 1),
    reviewDecision: 'APPROVED',
    statusCheckRollup: { state: i % 2 ? 'ERROR' : 'FAILURE', contexts },
  }))
  run(['node', 'fetch-live-prs.mjs', '--output', output], () => page(pulls, false, null))
  const cards = parsePullRequestSnapshot(JSON.parse(readFileSync(output, 'utf8')))
  const matching = (id) => cards.filter(filters.find((filter) => filter.id === id).matches)
  assert.equal(matching('ready').length, 0)
  assert.equal(matching('ci-red').length, pulls.length)
  for (const card of cards) assert.match(card.failingChecks[0], /^check rollup (ERROR|FAILURE)/)
})

test('collectPulls skips non-PullRequest search nodes and tolerates null label or check entries', () => {
  const valid = pr(12, 'microsoft/vscode')
  valid.labels = { pageInfo: { hasNextPage: false }, nodes: [null, { name: 'bug' }, {}] }
  valid.statusCheckRollup = {
    state: 'FAILURE',
    contexts: {
      totalCount: 3,
      pageInfo: { hasNextPage: false },
      nodes: [null, { __typename: 'CheckRun', name: 'build', conclusion: 'FAILURE' }, { __typename: 'StatusContext', state: 'ERROR' }],
    },
  }
  const missingLabels = pr(13, 'facebook/react')
  missingLabels.labels = null

  const prs = collectPulls(() => page([null, {}, valid, missingLabels], false, null), 'mangeshraut712')
  assert.deepEqual(prs.map((item) => item.number), [12, 13])
  assert.deepEqual(prs[0].labels, ['bug'])
  assert.deepEqual(prs[0].failingChecks, ['build'])
  assert.deepEqual(prs[1].labels, [])
})

test('run preserves the previous snapshot on an incomplete search page', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-desk-')), 'live-prs.json')
  const previous = JSON.stringify([mapPull(pr(99), 'dev')])
  writeFileSync(output, previous)
  for (const search of [
    { nodes: [pr(2)] },
    { nodes: [], pageInfo: { hasNextPage: null } },
    { nodes: null, pageInfo: { hasNextPage: false } },
    { pageInfo: { hasNextPage: false } },
  ]) {
    const runner = (cursor) => cursor ? JSON.stringify({ data: { search } }) : page([pr(1)], true, 'c2')
    assert.throws(() => run(['node', 'fetch-live-prs.mjs', '--output', output], runner), /incomplete search page/i)
    assert.equal(readFileSync(output, 'utf8'), previous)
  }
})

test('a partial pull request cannot erase a snapshot or silently truncate a later page', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-desk-')), 'live-prs.json')
  const previous = JSON.stringify([mapPull(pr(99))])
  writeFileSync(output, previous)
  for (const row of [
    { ...pr(2), repository: null },
    { ...pr(2), repository: { nameWithOwner: '' } },
    { ...pr(2), number: null },
    { ...pr(2), number: '2' },
    { ...pr(2), number: 0 },
    { ...pr(2), number: Number.MAX_SAFE_INTEGER + 1 },
    { ...pr(2), repository: { nameWithOwner: '   ' } },
    { id: 'partial' },
  ]) {
    for (const laterPage of [false, true]) {
      const runner = (cursor) => laterPage && !cursor ? page([pr(1)], true, 'c2') : page([row], false, null)
      assert.throws(() => run(['node', 'script', '--output', output], runner), /incomplete pull request/i)
      assert.equal(readFileSync(output, 'utf8'), previous)
    }
  }
})

test('an explicitly empty final page is a valid refresh', () => {
  assert.deepEqual(collectPulls(() => page([], false, null), 'dev'), [])
})

test('run does not replace a usable snapshot with a row the board rejects', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-desk-')), 'live-prs.json')
  const previous = JSON.stringify([mapPull(pr(99), 'dev')])
  writeFileSync(output, previous)
  const mismatched = { ...pr(1), url: pr(2).url }
  assert.throws(
    () => run(['node', 'fetch-live-prs.mjs', '--output', output], () => page([mismatched], false, null)),
    /expected shape/,
  )
  assert.equal(readFileSync(output, 'utf8'), previous)
})

function manyLabels(number, repo) {
  const pull = pr(number, repo)
  pull.id = 'pull-' + number
  pull.labels = {
    nodes: Array.from({ length: 30 }, (_, i) => ({ name: 'topic-' + i })),
    pageInfo: { hasNextPage: true, endCursor: 'labels-2' },
  }
  return pull
}

function labelPage(id, names, next = null) {
  const labels = {
    nodes: names.map((name) => ({ name })),
    pageInfo: { hasNextPage: next !== null, endCursor: next },
  }
  return JSON.stringify({ data: { node: { id, labels } } })
}

test('run applies exclusions after reading later labels and keeps the search cursor separate', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-desk-')), 'live-prs.json')
  const blocked = manyLabels(1, 'openai/example')
  blocked.title = 'Create PR for tools'
  const vanity = manyLabels(2, 'example/pyrefly')
  vanity.labels.nodes[0].name = 'fixture-stub'
  const kept = manyLabels(3, 'example/project')
  const runner = (cursor, id) => {
    if (!cursor) return page([blocked, vanity, kept], true, 'search-2')
    if (cursor === 'search-2') return page([pr(4)], false, null)
    if (cursor === 'labels-3') return labelPage(id, ['ready'])
    assert.equal(cursor, 'labels-2')
    if (id === blocked.id) return labelPage(id, ['collaborator-blocked'])
    if (id === vanity.id) return labelPage(id, ['vanity'])
    assert.equal(id, kept.id)
    return labelPage(id, ['triage'], 'labels-3')
  }
  run(['node', 'fetch-live-prs.mjs', '--output', output], runner)
  const rows = JSON.parse(readFileSync(output, 'utf8'))
  assert.deepEqual(rows.map((row) => row.number), [3, 4])
  assert.deepEqual(rows[0].labels.slice(30), ['triage', 'ready'])
})

test('a complete search cannot hide incomplete labels for a single PR', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-labels-')), 'live-prs.json')
  const previous = JSON.stringify([mapPull(pr(9))])
  const pull = manyLabels(1, 'openai/example')
  pull.title = 'Create PR for tools'
  pull.labels.totalCount = 31
  const first = JSON.parse(page([pull], false, null))
  first.data.search.issueCount = 1
  const refresh = (names, totalCount) => {
    const last = JSON.parse(labelPage(pull.id, names))
    last.data.node.labels.totalCount = totalCount
    return run(['node', 'script', '--output', output], cursor => JSON.stringify(cursor ? last : first))
  }
  for (const [names, total] of [
    [[], 31],
    [['topic-0'], 31],
    [['new', 'another'], 32],
    [['new'], undefined],
    [['new'], -1],
  ]) {
    writeFileSync(output, previous)
    assert.throws(() => refresh(names, total), /label/i)
    assert.equal(readFileSync(output, 'utf8'), previous)
  }
  assert.equal(refresh(['collaborator-blocked'], 31).count, 0)
  assert.equal(refresh(['new'], 31).count, 1)
  assert.equal(JSON.parse(readFileSync(output, 'utf8'))[0].labels.length, 31)
})

test('a broken label continuation never replaces a usable snapshot', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-desk-')), 'live-prs.json')
  const previous = JSON.stringify([mapPull(pr(9), 'example')])
  writeFileSync(output, previous)
  const pull = manyLabels(1, 'example/project')
  for (const response of [
    labelPage(pull.id, [], 'labels-2'),
    labelPage('other-pr', ['wrong']),
    JSON.stringify({ data: { node: null } }),
    JSON.stringify({ data: { node: { id: pull.id, labels: null } } }),
    JSON.stringify({ data: { node: { id: pull.id, labels: { nodes: [] } } } }),
    JSON.stringify({ ...JSON.parse(labelPage(pull.id, [])), errors: [{ message: 'partial' }] }),
  ]) {
    const runner = (cursor) => cursor ? response : page([pull], false, null)
    assert.throws(() => run(['node', 'fetch-live-prs.mjs', '--output', output], runner), /label/i)
    assert.equal(readFileSync(output, 'utf8'), previous)
  }
})

test('conflicting copies across search pages preserve the previous snapshot', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-desk-')), 'live-prs.json')
  const previous = JSON.stringify([mapPull(pr(99))])
  const first = { ...pr(1), reviewDecision: 'APPROVED' }
  const changed = {
    ...first,
    statusCheckRollup: {
      state: 'FAILURE',
      contexts: { nodes: [{ __typename: 'CheckRun', name: 'build', conclusion: 'FAILURE' }] },
    },
  }
  for (const [a, b] of [[first, changed], [changed, first]]) {
    writeFileSync(output, previous)
    const runner = (cursor) => cursor ? page([b], false, null) : page([a], true, 'next')
    assert.throws(() => run(['node', 'fetch-live-prs.mjs', '--output', output], runner), /conflicting/i)
    assert.equal(readFileSync(output, 'utf8'), previous)
  }
})

test('later label pages on a repeated PR cannot silently change its exclusion', () => {
  const first = { ...pr(4, 'openai/example'), title: 'Create PR for tools' }
  const second = { ...manyLabels(4, 'openai/example'), title: first.title }
  const runner = (cursor, id) => {
    if (id) return labelPage(id, ['collaborator-blocked'])
    return cursor ? page([second], false, null) : page([first], true, 'next')
  }
  assert.throws(() => collectPulls(runner), /conflicting/i)
})

test('identical repeated results still produce a single card', () => {
  const runner = (cursor) => cursor ? page([pr(1), pr(2)], false, null) : page([pr(1)], true, 'next')
  assert.deepEqual(collectPulls(runner).map((row) => row.number), [1, 2])
})

function countedPage(issueCount, nodes, next = null) {
  const response = JSON.parse(page(nodes, next !== null, next))
  response.data.search.issueCount = issueCount
  return JSON.stringify(response)
}

test('a short final page cannot replace the last snapshot when GitHub reports more matches', () => {
  const output = join(mkdtempSync(join(tmpdir(), 'fleet-count-')), 'live.json')
  const previous = JSON.stringify([mapPull(pr(99))])
  for (const pages of [
    [countedPage(1, [])],
    [countedPage(3, [pr(1), pr(2)], 'next'), countedPage(3, [pr(2)])],
    [countedPage(2, [pr(1)], 'next'), countedPage(1, [pr(1)])],
    [countedPage(0, [pr(1)])],
    [countedPage(null, [])],
    [countedPage(1, [pr(1)], 'next'), page([], false, null)],
  ]) {
    writeFileSync(output, previous)
    const runner = (cursor) => pages[cursor ? 1 : 0]
    assert.throws(() => run(['node', 'script', '--output', output], runner), /search total/i)
    assert.equal(readFileSync(output, 'utf8'), previous)
  }
})

test('count unique results before filtering out deliberate exclusions', () => {
  const excluded = { ...pr(2, 'example/pyrefly'), title: 'fixture-stub vanity' }
  const runner = (cursor) => cursor
    ? countedPage(2, [pr(1), excluded])
    : countedPage(2, [pr(1)], 'next')
  assert.deepEqual(collectPulls(runner).map((row) => row.number), [1])
  assert.deepEqual(collectPulls(() => countedPage(0, [])), [])
})

test('live search pages must report their total', () => {
  assert.throws(() => collectPulls(() => page([], false, null), { requireTotal: true }), /search total/i)
})
