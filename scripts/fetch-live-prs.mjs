#!/usr/bin/env node

/**
 * Read the authenticated user's view of mangeshraut712's open pull requests
 * and create the file consumed by Fleet Desk's Live mode. This script only
 * calls GitHub's read-only GraphQL API.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  accessSync, closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readlinkSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { fleetDeskConfig, isAllowlistedRepo } from '../src/config.ts'
import { parsePullRequestSnapshot } from '../src/pr-helpers.ts'
import { shouldSkipPullRequest } from '../src/skip-pr.js'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const defaultOutput = resolve(scriptDirectory, '../public/fixtures/live-prs.json')

export const PAGE_SIZE = 25

export const orgAllowlist = new Set(
  fleetDeskConfig.organizationAllowlist.flatMap(({ slugs }) => slugs),
)

const labelFields = `totalCount pageInfo { hasNextPage endCursor } nodes { name }`

const labelQuery = `
  query FleetDeskLabels($id: ID!, $cursor: String!) {
    node(id: $id) {
      id
      ... on PullRequest {
        labels(first: 100, after: $cursor) { ${labelFields} }
      }
    }
  }
`

export const query = `
  query FleetDesk($searchQuery: String!, $cursor: String, $pageSize: Int = 25) {
    search(query: $searchQuery, type: ISSUE, first: $pageSize, after: $cursor) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          id
          number
          title
          url
          author { login }
          repository { nameWithOwner owner { login } }
          mergeable
          mergeStateStatus
          reviewDecision
          labels(first: 30) { ${labelFields} }
          updatedAt
          statusCheckRollup {
            state
            contexts(first: 100) {
              totalCount
              pageInfo { hasNextPage }
              nodes {
                __typename
                ... on CheckRun { name status conclusion }
                ... on StatusContext { context state }
              }
            }
          }
        }
      }
    }
  }
`

export function readOption(argv, name, fallback) {
  const prefix = `${name}=`
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg.startsWith(prefix)) {
      const inlineValue = arg.slice(prefix.length)
      if (!inlineValue) throw new Error(`Missing value for ${name}.`)
      return inlineValue
    }
    if (arg === name) {
      const next = argv[i + 1]
      if (next === undefined || next === '' || next.startsWith('--')) {
        throw new Error(`Missing value for ${name}.`)
      }
      return next
    }
  }
  return fallback
}

export function failedChecks(contexts = [], unnamedLabel = 'Unnamed failing check') {
  let unnamed = false
  const failed = new Set()
  const failedConclusions = new Set([
    'ACTION_REQUIRED',
    'CANCELLED',
    'FAILURE',
    'STALE',
    'STARTUP_FAILURE',
    'TIMED_OUT',
  ])

  for (const check of contexts ?? []) {
    if (!check || typeof check !== 'object') continue
    let name
    if (check.__typename === 'CheckRun' && failedConclusions.has(check.conclusion)) {
      name = check.name
    } else if (check.__typename === 'StatusContext' && ['ERROR', 'FAILURE'].includes(check.state)) {
      name = check.context
    } else {
      continue
    }
    if (typeof name === 'string' && name.trim()) failed.add(name)
    else unnamed = true
  }
  if (unnamed && failed.size === 0) failed.add(unnamedLabel)
  return [...failed]
}

// A failed rollup may have no usable failure name, even on the last
// page. Keep the aggregate signal without inventing a specific job.
export function rollupFailingChecks(rollup) {
  const contexts = rollup?.contexts
  const nodes = contexts?.nodes ?? []
  if (!['ERROR', 'FAILURE'].includes(rollup?.state)) return failedChecks(nodes)

  const summary = `check rollup ${rollup.state}`
  const failures = failedChecks(nodes, `${summary} (failure details unavailable)`)
  if (failures.length) return failures
  if (contexts?.pageInfo?.hasNextPage || nodes.length < contexts?.totalCount) {
    return [`${summary} (read ${nodes.length} of ${contexts.totalCount ?? 'more'} checks)`]
  }
  if (contexts?.totalCount === 0 && nodes.length === 0) return []
  return [`${summary} (failure details unavailable)`]
}

function hasPendingChecks(rollup) {
  if (['PENDING', 'EXPECTED'].includes(rollup?.state)) return true
  // One job can already have failed while another is still running.
  return (rollup?.contexts?.nodes ?? []).some((check) =>
    (check?.__typename === 'StatusContext' && ['PENDING', 'EXPECTED'].includes(check.state)) ||
    (check?.__typename === 'CheckRun' &&
      ['REQUESTED', 'WAITING', 'PENDING', 'QUEUED', 'IN_PROGRESS'].includes(check.status)),
  )
}

export function mapPull(pr) {
  return {
    number: pr.number,
    title: pr.title,
    repo: pr.repository.nameWithOwner,
    url: pr.url,
    author: typeof pr.author?.login === 'string' ? pr.author.login : '',
    mergeable: pr.mergeable ?? 'UNKNOWN',
    mergeStateStatus: pr.mergeStateStatus ?? 'UNKNOWN',
    reviewDecision: pr.reviewDecision ?? 'PENDING',
    checksPending: hasPendingChecks(pr.statusCheckRollup),
    failingChecks: rollupFailingChecks(pr.statusCheckRollup),
    labels: (pr.labels?.nodes ?? [])
      .filter((label) => typeof label?.name === 'string')
      .map((label) => label.name),
    updatedAt: pr.updatedAt,
    orgAllowlisted: isAllowlistedRepo(pr.repository.nameWithOwner),
  }
}

// Labels are a separate connection per PR. An exclusion can depend on a
// label beyond the first page, so finish reading it before filtering.
function withAllLabels(pr, runGraphql, requireTotal) {
  if (pr.labels == null && !requireTotal) return pr
  const counted = requireTotal || (pr.labels != null && Object.hasOwn(pr.labels, 'totalCount'))
  const expected = pr.labels?.totalCount
  const names = new Set()
  let labels = pr.labels
  const nodes = []
  const seen = new Set()
  for (;;) {
    if (!Array.isArray(labels?.nodes) || typeof labels.pageInfo?.hasNextPage !== 'boolean') {
      throw new Error('GitHub returned an incomplete label page.')
    }
    // A complete PR search can still contain a truncated label connection.
    if (counted || Object.hasOwn(labels, 'totalCount')) {
      if (!Number.isSafeInteger(expected) || expected < 0 || labels.totalCount !== expected) {
        throw new Error('Missing or inconsistent GitHub label total.')
      }
      for (const label of labels.nodes) {
        if (typeof label?.name !== 'string' || !label.name.trim() || names.has(label.name)) {
          throw new Error('GitHub returned a missing or repeated label.')
        }
        names.add(label.name)
      }
    }
    nodes.push(...labels.nodes)
    if (!labels.pageInfo.hasNextPage) {
      if (counted && names.size !== expected) throw new Error('GitHub returned an incomplete label list.')
      return { ...pr, labels: { nodes } }
    }

    const cursor = labels.pageInfo.endCursor
    if (typeof pr.id !== 'string' || !pr.id || typeof cursor !== 'string' || !cursor || seen.has(cursor)) {
      throw new Error('Cannot continue label pagination without a PR ID and a fresh cursor.')
    }
    seen.add(cursor)
    const result = JSON.parse(runGraphql(cursor, pr.id))
    if (result?.errors?.length || result?.data?.node?.id !== pr.id) {
      throw new Error('GitHub did not return labels for the requested pull request.')
    }
    labels = result.data.node.labels
  }
}

/**
 * Walk every search page. GitHub caps each page at 100; a single request
 * silently drops any open PRs after that.
 */
export function collectPulls(runGraphql, { requireTotal = false } = {}) {
  const prs = []
  let cursor
  let expectedTotal
  const seen = new Map()
  const seenCursors = new Set()

  for (;;) {
    const raw = runGraphql(cursor)
    const parsed = JSON.parse(raw)
    const search = parsed?.data?.search
    const errors = Array.isArray(parsed?.errors) ? parsed.errors : []
    if (errors.length > 0 || !search) {
      const detail = errors.length > 0
        ? errors.map((err) => err?.message || String(err)).join('; ')
        : 'GraphQL response did not include data.search.'
      throw new Error(detail)
    }
    if (!Array.isArray(search.nodes) || typeof search.pageInfo?.hasNextPage !== 'boolean') {
      throw new Error('GitHub returned an incomplete search page. Expected nodes and pageInfo.hasNextPage.')
    }
    // Older injected responses have no count. The live query requests it on every page.
    if (requireTotal || 'issueCount' in search || expectedTotal !== undefined) {
      const total = search.issueCount
      if (!Number.isSafeInteger(total) || total < 0) {
        throw new Error('GitHub returned an invalid search total.')
      }
      if (cursor && total !== expectedTotal) {
        throw new Error('The GitHub search total changed during pagination. Retry the refresh.')
      }
      expectedTotal = total
    }
    for (const pr of search.nodes) {
      // GitHub's search union serializes non-PullRequest matches as empty objects {}.
      if (pr === null || (typeof pr === 'object' && !Array.isArray(pr) && Object.keys(pr).length === 0)) continue
      // A populated result is part of this snapshot. Dropping it would make
      // an incomplete refresh look like a smaller (or empty) queue.
      const repo = pr.repository?.nameWithOwner
      if (typeof repo !== 'string' || !repo.trim() || !Number.isSafeInteger(pr.number) || pr.number < 1) {
        throw new Error('GitHub returned an incomplete pull request. Expected a repository and PR number.')
      }
      // Search pages can overlap. Compare complete cards before exclusions so
      // a later failure or blocking label cannot disappear behind a stale copy.
      const mapped = mapPull(withAllLabels(pr, runGraphql, requireTotal))
      const key = `${mapped.repo.toLowerCase()}#${mapped.number}`
      const previous = seen.get(key)
      if (previous) {
        if (!isDeepStrictEqual(previous, mapped)) {
          throw new Error(`Conflicting duplicate pull request (${key}). Refresh the snapshot again.`)
        }
        continue
      }
      seen.set(key, mapped)
      if (shouldSkipPullRequest(mapped)) continue
      prs.push(mapped)
    }
    if (!search.pageInfo.hasNextPage) break
    const next = search.pageInfo.endCursor
    if (typeof next !== 'string' || next.length === 0) {
      throw new Error('GitHub search returned a missing next-page cursor.')
    }
    if (seenCursors.has(next)) {
      throw new Error('GitHub search returned a repeated next-page cursor.')
    }
    seenCursors.add(next)
    cursor = next
  }

  // Count unique matches before exclusions. A final cursor can also mean the search cap.
  if (expectedTotal !== undefined && seen.size !== expectedTotal) {
    throw new Error(`GitHub search total was ${expectedTotal}, but ${seen.size} distinct PRs were read.`)
  }
  return prs
}

export function defaultGraphqlRunner(author, pageSize = PAGE_SIZE) {
  return (cursor, pullId) => {
    const args = ['api', 'graphql']
    if (pullId) {
      args.push('-f', `query=${labelQuery}`, '-f', `id=${pullId}`)
    } else {
      args.push(
        '-f', `query=${query}`,
        '-f', `searchQuery=is:pr is:open author:${author} archived:false`,
        '-F', `pageSize=${pageSize}`,
      )
    }
    if (cursor) {
      args.push('-f', `cursor=${cursor}`)
    }
    return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
  }
}

export function parsePageSize(raw, fallback = PAGE_SIZE) {
  if (raw === undefined || raw === null || raw === '') return fallback
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new Error(`Invalid --page-size "${raw}". Expected an integer between 1 and 100.`)
  }
  return parsed
}

function restoreSnapshotMode(fd, mode) {
  try {
    fchmodSync(fd, mode)
    return mode
  } catch (error) {
    // Some writable mounts expose fixed modes. Accept their default only
    // when the owner can still read and update it and access never widens.
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(error.code)) throw error
    const actual = fstatSync(fd).mode & 0o777
    if ((actual & 0o600) !== 0o600 || (actual & ~mode) !== 0) throw error
    return actual
  }
}

// Compare the destination itself, including through a symlink. Atomic
// replacement changes the file identity even for equal-sized snapshots.
function snapshotVersion(output) {
  const file = statSync(output, { bigint: true, throwIfNoEntry: false })
  if (!file) return null
  return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs]
}

function writeSnapshot(output, contents, initialVersion) {
  mkdirSync(dirname(output), { recursive: true })
  // Stage beside the actual target so a rename cannot cross filesystems or
  // replace a user-supplied symlink with a regular file.
  let target = output
  let previous = lstatSync(target, { throwIfNoEntry: false })
  // A snapshot may not exist yet. Follow the links themselves and let
  // the filesystem resolve parent components (including symlink/..).
  for (let depth = 0; previous?.isSymbolicLink(); depth++) {
    if (depth >= 40) throw new Error('Too many symbolic links in the snapshot path.')
    const link = readlinkSync(target)
    target = isAbsolute(link) ? link : `${dirname(target)}${sep}${link}`
    previous = lstatSync(target, { throwIfNoEntry: false })
  }
  if (previous) {
    if (!previous.isFile()) throw new Error('The snapshot output must be a regular file.')
    accessSync(target, constants.W_OK)
  }
  const staging = `${dirname(target)}${sep}.fleet-${randomUUID()}.tmp`
  let lostSharedAccess = false
  const fd = openSync(staging, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, contents, 'utf8')
      if (previous && process.platform !== 'win32') {
        const mode = previous.mode & 0o777
        const restored = restoreSnapshotMode(fd, mode)
        lostSharedAccess = (mode & ~restored & 0o077) !== 0
      }
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    // Serialize only the final check and replacement, including for writers
    // reaching the same destination via a symlink.
    // Leave room for the suffix even on a full-length filename.
    const lock = Buffer.byteLength(basename(target)) > 244
      ? `${dirname(target)}${sep}.long-name.fleet-lock`
      : `${target}.fleet-lock`
    try {
      mkdirSync(lock, { mode: 0o700 })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      throw new Error('Another refresh may be publishing. Check the .fleet-lock directory before retrying.')
    }
    try {
      if (!isDeepStrictEqual(snapshotVersion(output), initialVersion)) {
        throw new Error('The snapshot changed during refresh. Retry after other exports finish.')
      }
      renameSync(staging, target)
    } finally {
      try {
        rmdirSync(lock)
      } catch {
        console.warn('Could not release the .fleet-lock directory. Check it before retrying.')
      }
    }
  } catch (error) {
    unlinkSync(staging)
    throw error
  }
  if (lostSharedAccess) {
    console.warn('Snapshot refreshed with reduced group or other access. Check that the board can still read it.')
  }
}

// A typo in --output must not silently select the default live snapshot.
function validateRefreshOptions(argv) {
  const seen = new Set()
  const start = argv[0]?.startsWith('-') ? 0 : argv[1]?.startsWith('-') ? 1 : 2
  for (let i = start; i < argv.length; i++) {
    const arg = argv[i]
    const [name] = arg.split('=', 1)
    if (!arg.startsWith('-')) throw new Error('Unexpected positional argument. Quote paths containing spaces.')
    if (!['--author', '--output', '--page-size'].includes(name)) {
      throw new Error('Unknown refresh option. Use --author, --output or --page-size.')
    }
    if (seen.has(name)) throw new Error(`Repeated refresh option: ${name}.`)
    seen.add(name)
    if (arg === name) i++ // readOption validates the separate value below.
  }
}

export function run(argv = process.argv, runGraphql) {
  validateRefreshOptions(argv)
  const author = readOption(argv, '--author', 'mangeshraut712')
  const output = resolve(readOption(argv, '--output', defaultOutput))
  const initialVersion = snapshotVersion(output)
  const pageSize = parsePageSize(readOption(argv, '--page-size', undefined))
  const prs = collectPulls(runGraphql ?? defaultGraphqlRunner(author, pageSize), {
    requireTotal: runGraphql == null,
  })
  parsePullRequestSnapshot(prs)
  writeSnapshot(output, `${JSON.stringify(prs, null, 2)}\n`, initialVersion)
  return { output, count: prs.length }
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isCli) {
  try {
    const result = run()
    process.stderr.write(`Wrote ${result.count} live PRs to ${result.output}\n`)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    process.stderr.write(
      `Unable to fetch live PRs. Install GitHub CLI and authenticate with gh auth login (or set GITHUB_TOKEN).\n${detail}\n`,
    )
    process.exitCode = 1
  }
}
