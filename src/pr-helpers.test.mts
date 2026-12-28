import test from 'node:test'
import assert from 'node:assert/strict'
import {
  filters,
  snapshotAuthor,
  cardControlName,
  isPullRequest,
  parsePullRequestSnapshot,
  isMergeable,
  mergeableText,
  reviewText,
  stateTone,
  formatTime,
  commandFor,
  type PullRequest,
  type PendingAction,
} from './pr-helpers.ts'

const basePr: PullRequest = {
  number: 42,
  title: 'feat: add telemetry',
  repo: 'org/repo',
  url: 'https://github.com/org/repo/pull/42',
  author: 'dev1',
  mergeable: true,
  mergeStateStatus: 'CLEAN',
  reviewDecision: 'APPROVED',
  failingChecks: [],
  labels: ['enhancement'],
  updatedAt: '2026-11-17T12:00:00Z',
  orgAllowlisted: true,
}

test('isPullRequest rejects a url that is not a GitHub pull request', () => {
  for (const url of ['javascript:alert(1)', 'https://github.com/a/b/pull/1; rm -rf ~', 'http://github.com/a/b/pull/1']) {
    assert.equal(isPullRequest({ ...basePr, url }), false, url)
  }
})

test('isPullRequest validates valid object', () => {
  assert.equal(isPullRequest(basePr), true)
})

test('isPullRequest rejects non-objects and missing required fields', () => {
  assert.equal(isPullRequest(null), false)
  assert.equal(isPullRequest(undefined), false)
  assert.equal(isPullRequest('string'), false)
  assert.equal(isPullRequest(123), false)
  assert.equal(isPullRequest({ number: 42 }), false)
  assert.equal(isPullRequest({ ...basePr, number: 'not a number' }), false)
  assert.equal(isPullRequest({ ...basePr, title: 123 }), false)
  assert.equal(isPullRequest({ ...basePr, repo: null }), false)
  assert.equal(isPullRequest({ ...basePr, url: undefined }), false)
  assert.equal(isPullRequest({ ...basePr, failingChecks: null }), false)
  assert.equal(isPullRequest({ ...basePr, labels: 'label' }), false)
})

test('parsePullRequestSnapshot accepts arrays and envelopes, including empty lists', () => {
  for (const rows of [[], [basePr]]) {
    assert.deepEqual(parsePullRequestSnapshot(rows), rows)
    assert.deepEqual(parsePullRequestSnapshot({ prs: rows }), rows)
  }
})

test('parsePullRequestSnapshot rejects malformed snapshots rather than treating them as empty', () => {
  for (const payload of [null, 'not a list', {}, { prs: null }, { prs: {} }, { prs: [null] }, [basePr, {}]]) {
    assert.throws(() => parsePullRequestSnapshot(payload), /did not have the expected shape/)
  }
})

test('isMergeable identifies true and MERGEABLE variants', () => {
  assert.equal(isMergeable({ ...basePr, mergeable: true }), true)
  assert.equal(isMergeable({ ...basePr, mergeable: 'MERGEABLE' }), true)
  assert.equal(isMergeable({ ...basePr, mergeable: false }), false)
  assert.equal(isMergeable({ ...basePr, mergeable: 'CONFLICTING' }), false)
  assert.equal(isMergeable({ ...basePr, mergeable: 'UNKNOWN' }), false)
  assert.equal(isMergeable({ ...basePr, mergeable: null }), false)
})

test('mergeableText formats human readable statuses', () => {
  assert.equal(mergeableText({ ...basePr, mergeable: true }), 'mergeable')
  assert.equal(mergeableText({ ...basePr, mergeable: 'MERGEABLE' }), 'mergeable')
  assert.equal(mergeableText({ ...basePr, mergeable: false }), 'conflicting')
  assert.equal(mergeableText({ ...basePr, mergeable: 'CONFLICTING' }), 'conflicting')
  assert.equal(mergeableText({ ...basePr, mergeable: 'UNKNOWN' }), 'unknown')
  assert.equal(mergeableText({ ...basePr, mergeable: null }), 'unknown')
})

test('reviewText maps GitHub review decisions', () => {
  assert.equal(reviewText('APPROVED'), 'approved')
  assert.equal(reviewText('CHANGES_REQUESTED'), 'changes requested')
  assert.equal(reviewText('REVIEW_REQUIRED'), 'review required')
  assert.equal(reviewText(null), 'not reviewed')
  assert.equal(reviewText('COMMENTED'), 'not reviewed')
})

test('stateTone maps tones for clean, warning, and bad states', () => {
  assert.equal(stateTone('CLEAN'), 'good')
  assert.equal(stateTone('BEHIND'), 'warn')
  assert.equal(stateTone('UNSTABLE'), 'warn')
  assert.equal(stateTone('UNKNOWN'), 'warn')
  assert.equal(stateTone('BLOCKED'), 'bad')
  assert.equal(stateTone('DIRTY'), 'bad')
  assert.equal(stateTone('HAS_HOOKS'), 'bad')
})

test('formatTime parses valid date strings and handles invalid fallbacks', () => {
  const formatted = formatTime('2026-11-17T12:00:00Z')
  assert.ok(typeof formatted === 'string' && formatted.length > 0)
  assert.equal(formatTime('invalid-date'), 'invalid-date')
})

test('card timestamps distinguish updates a year apart at the same local time', () => {
  assert.notEqual(formatTime('2024-01-15T12:00:00Z'), formatTime('2025-01-15T12:00:00Z'))
})

test('commandFor formats update-branch and close-as-dupe commands', () => {
  const updateAction: PendingAction = { kind: 'update-branch', pr: basePr, stage: 'review' }
  const dupeAction: PendingAction = { kind: 'close-as-dupe', pr: basePr, stage: 'review' }
  const winnerUrl = 'https://github.com/org/repo/pull/10'

  assert.equal(
    commandFor(updateAction, winnerUrl, false),
    'npm run pr:action -- update-branch https://github.com/org/repo/pull/42'
  )
  assert.equal(
    commandFor(updateAction, winnerUrl, true),
    'npm run pr:action -- update-branch https://github.com/org/repo/pull/42 --execute'
  )
  assert.equal(
    commandFor(dupeAction, winnerUrl, false),
    'npm run pr:action -- close-as-dupe https://github.com/org/repo/pull/42 https://github.com/org/repo/pull/10'
  )
  assert.equal(
    commandFor(dupeAction, winnerUrl, true),
    'npm run pr:action -- close-as-dupe https://github.com/org/repo/pull/42 https://github.com/org/repo/pull/10 --execute'
  )
  assert.equal(
    commandFor(dupeAction, 'https://www.github.com/org/repo/pull/010/files?tab=files', false),
    'npm run pr:action -- close-as-dupe https://github.com/org/repo/pull/42 https://github.com/org/repo/pull/10'
  )
})

test('commandFor drops query and fragment from the target PR URL', () => {
  const pr = { ...basePr, url: 'https://github.com/org/repo/pull/42?x=$(id)#`whoami`' }
  assert.equal(isPullRequest(pr), true)
  assert.equal(
    commandFor({ kind: 'update-branch', pr, stage: 'review' }, '', false),
    'npm run pr:action -- update-branch https://github.com/org/repo/pull/42'
  )
})

test('filters correctly match corresponding pull requests', () => {
  const behindFilter = filters.find((f) => f.id === 'behind')!
  const ciRedFilter = filters.find((f) => f.id === 'ci-red')!
  const dirtyFilter = filters.find((f) => f.id === 'dirty')!
  const reviewBlockedFilter = filters.find((f) => f.id === 'review-blocked')!
  const readyFilter = filters.find((f) => f.id === 'ready')!

  // behind
  assert.equal(behindFilter.matches({ ...basePr, mergeStateStatus: 'BEHIND' }), true)
  assert.equal(behindFilter.matches({ ...basePr, mergeStateStatus: 'CLEAN' }), false)

  // ci-red
  assert.equal(ciRedFilter.matches({ ...basePr, failingChecks: ['ci/test'] }), true)
  assert.equal(ciRedFilter.matches({ ...basePr, failingChecks: [] }), false)

  // dirty
  assert.equal(dirtyFilter.matches({ ...basePr, mergeStateStatus: 'DIRTY' }), true)
  assert.equal(dirtyFilter.matches({ ...basePr, mergeable: false }), true)
  assert.equal(dirtyFilter.matches({ ...basePr, mergeable: 'CONFLICTING' }), true)
  assert.equal(dirtyFilter.matches({ ...basePr, mergeStateStatus: 'CLEAN', mergeable: true }), false)

  // review-blocked
  assert.equal(reviewBlockedFilter.matches({ ...basePr, reviewDecision: 'CHANGES_REQUESTED' }), true)
  assert.equal(reviewBlockedFilter.matches({ ...basePr, mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }), true)
  assert.equal(reviewBlockedFilter.matches({ ...basePr, mergeStateStatus: 'BLOCKED', reviewDecision: null }), false)
  assert.equal(reviewBlockedFilter.matches({ ...basePr, reviewDecision: 'APPROVED' }), false)

  // ready
  assert.equal(readyFilter.matches({ ...basePr, mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED' }), true)
  assert.equal(readyFilter.matches({ ...basePr, mergeStateStatus: 'BEHIND', reviewDecision: 'APPROVED' }), false)
  assert.equal(readyFilter.matches({ ...basePr, mergeStateStatus: 'CLEAN', reviewDecision: null }), false)
})

test('ready filter excludes approved rows with observed blockers', () => {
  const ready = filters.find((filter) => filter.id === 'ready')!
  assert.equal(ready.matches({ ...basePr, failingChecks: ['preview'] }), false, 'failed check')
  assert.equal(ready.matches({ ...basePr, mergeable: 'CONFLICTING' }), false, 'conflict')
  assert.equal(ready.matches({ ...basePr, mergeable: 'UNKNOWN' }), false, 'unknown mergeability')
  assert.equal(ready.matches({ ...basePr, mergeable: 'MERGEABLE' }), true, 'GraphQL mergeable')
})

test('isPullRequest rejects rows the cards cannot render', () => {
  const { mergeStateStatus: _state, ...withoutState } = basePr
  assert.equal(isPullRequest(withoutState), false)
  assert.equal(isPullRequest({ ...basePr, mergeStateStatus: 7 }), false)
  const { reviewDecision: _review, ...withoutReview } = basePr
  assert.equal(isPullRequest(withoutReview), false)
  assert.equal(isPullRequest({ ...basePr, reviewDecision: null }), true)
})

test('snapshots reject invalid card metadata without rejecting empty text lists', () => {
  for (const malformed of [
    { updatedAt: { value: basePr.updatedAt } },
    { updatedAt: null },
    { labels: ['valid', { name: 'enhancement' }] },
    { failingChecks: [{ name: 'ci' }] },
  ]) {
    assert.throws(() => parsePullRequestSnapshot({ prs: [{ ...basePr, ...malformed }] }), /expected shape/)
  }
  const valid = { ...basePr, labels: [], failingChecks: [] }
  assert.deepEqual(parsePullRequestSnapshot({ prs: [valid] }), [valid])
})

test('snapshots reject a card whose link targets a different pull request', () => {
  for (const url of ['https://github.com/org/other/pull/42', 'https://github.com/org/repo/pull/43']) {
    assert.throws(() => parsePullRequestSnapshot([{ ...basePr, url }]), /expected shape/, url)
  }
})

test('snapshots accept equivalent repository casing and canonical PR numbers', () => {
  const row = { ...basePr, url: 'https://github.com/Org/Repo/pull/042/files?tab=files' }
  assert.deepEqual(parsePullRequestSnapshot({ prs: [row] }), [row])
})

test('duplicate pull requests cannot inflate counts or show conflicting states', () => {
  const updated = { ...basePr, repo: 'ORG/Repo', url: basePr.url + '#review', failingChecks: ['CI'] }
  assert.throws(() => parsePullRequestSnapshot([basePr, basePr]), /duplicate/i)
  assert.throws(() => parsePullRequestSnapshot({ prs: [basePr, updated] }), /duplicate/i)

  const other = { ...basePr, repo: 'org/other', url: 'https://github.com/org/other/pull/42' }
  assert.deepEqual(parsePullRequestSnapshot([basePr, other]), [basePr, other])
})

test('the board only attributes a snapshot to a single known author', () => {
  assert.equal(snapshotAuthor([basePr, { ...basePr, author: 'DEV1' }]), 'dev1')
  assert.equal(snapshotAuthor([{ ...basePr, author: ' octocat ' }]), 'octocat')
  assert.equal(snapshotAuthor([]), null)
  for (const author of ['dev2', '  ', null, undefined, 1]) {
    assert.equal(snapshotAuthor([basePr, { ...basePr, author }]), null)
  }
})

test('pending check flags are optional for legacy snapshots and must be boolean when present', () => {
  assert.equal(isPullRequest(basePr), true)
  assert.equal(isPullRequest({ ...basePr, checksPending: false }), true)
  assert.equal(isPullRequest({ ...basePr, checksPending: 'false' }), false)
})

test('card controls distinguish matching titles and numbers across repositories', () => {
  const other = { ...basePr, repo: 'other/repo' }
  for (const label of [basePr.title, 'Update branch', 'Close as dupe']) {
    assert.equal(cardControlName(basePr, label), `${label} — org/repo#42`)
    assert.equal(cardControlName(other, label), `${label} — other/repo#42`)
  }
  assert.equal(cardControlName(basePr, '  '), 'Pull request — org/repo#42')
})
