import { parseWinningPullUrl } from './pull-url.ts'

export type MergeState = 'BEHIND' | 'BLOCKED' | 'CLEAN' | 'UNSTABLE' | 'DIRTY' | 'UNKNOWN' | 'HAS_HOOKS'
export type Mergeable = boolean | 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN' | null
export type PullRequest = {
  number: number
  title: string
  repo: string
  url: string
  author: string
  mergeable: Mergeable
  mergeStateStatus: MergeState
  reviewDecision: string | null
  checksPending?: boolean
  failingChecks: string[]
  labels: string[]
  updatedAt: string
  orgAllowlisted: boolean
}
export type SourceMode = 'fixture' | 'live'
export type FilterId = 'behind' | 'ci-red' | 'dirty' | 'review-blocked' | 'ready'
export type ActionKind = 'update-branch' | 'close-as-dupe'
export type PendingAction = { kind: ActionKind; pr: PullRequest; stage: 'review' | 'confirm' }
export type LogEntry = { id: number; message: string; timestamp: string; kind: 'dry-run' | 'handoff' }

export const filters: Array<{ id: FilterId; label: string; matches: (pr: PullRequest) => boolean }> = [
  { id: 'behind', label: 'BEHIND', matches: (pr) => pr.mergeStateStatus === 'BEHIND' },
  { id: 'ci-red', label: 'CI-red', matches: (pr) => pr.failingChecks.length > 0 },
  { id: 'dirty', label: 'CONFLICTING / DIRTY', matches: (pr) => pr.mergeStateStatus === 'DIRTY' || pr.mergeable === false || pr.mergeable === 'CONFLICTING' },
  { id: 'review-blocked', label: 'review-BLOCKED', matches: (pr) => pr.reviewDecision === 'CHANGES_REQUESTED' || pr.reviewDecision === 'REVIEW_REQUIRED' },
  { id: 'ready', label: 'CLEAN / APPROVED', matches: (pr) => pr.mergeStateStatus === 'CLEAN' && pr.reviewDecision === 'APPROVED' && isMergeable(pr) && !pr.checksPending && pr.failingChecks.length === 0 },
]

export function isPullRequest(value: unknown): value is PullRequest {
  if (!value || typeof value !== 'object') return false
  const pr = value as Record<string, unknown>
  // Cards display repo and number, but links and action commands use the URL.
  const target = typeof pr.url === 'string' ? parseWinningPullUrl(pr.url) : null
  return (
    target !== null &&
    pr.number === target.number &&
    typeof pr.title === 'string' &&
    typeof pr.repo === 'string' &&
    pr.repo.toLowerCase() === target.repo.toLowerCase() &&
    // The cards call mergeStateStatus.toLowerCase(), so a row without it
    // would pass here and then crash the render.
    typeof pr.mergeStateStatus === 'string' &&
    (typeof pr.reviewDecision === 'string' || pr.reviewDecision === null) &&
    typeof pr.updatedAt === 'string' &&
    (pr.checksPending === undefined || typeof pr.checksPending === 'boolean') &&
    Array.isArray(pr.failingChecks) && pr.failingChecks.every((check) => typeof check === 'string') &&
    Array.isArray(pr.labels) && pr.labels.every((label) => typeof label === 'string')
  )
}

export function parsePullRequestSnapshot(value: unknown): PullRequest[] {
  const rows: unknown = value && typeof value === 'object' && 'prs' in value ? value.prs : value
  if (!Array.isArray(rows) || !rows.every(isPullRequest)) {
    throw new Error('The PR data did not have the expected shape.')
  }
  const seen = new Set<string>()
  for (const pr of rows) {
    const key = pr.repo.toLowerCase() + '#' + pr.number
    if (seen.has(key)) {
      throw new Error('The PR data contains a duplicate pull request (' + key + ').')
    }
    seen.add(key)
  }
  return rows
}

export function cardControlName(pr: PullRequest, label: string): string {
  return `${label.trim() || 'Pull request'} — ${pr.repo}#${pr.number}`
}

export function snapshotAuthor(rows: ReadonlyArray<{ author?: unknown }>): string | null {
  const first = rows[0]?.author
  if (typeof first !== 'string' || !first.trim()) return null
  const login = first.trim().toLowerCase()
  return rows.every(({ author }) => typeof author === 'string' && author.trim().toLowerCase() === login)
    ? first.trim()
    : null
}

export function isMergeable(pr: PullRequest): boolean {
  return pr.mergeable === true || pr.mergeable === 'MERGEABLE'
}

export function mergeableText(pr: PullRequest): string {
  return isMergeable(pr)
    ? 'mergeable'
    : pr.mergeable === false || pr.mergeable === 'CONFLICTING'
    ? 'conflicting'
    : 'unknown'
}

export function reviewText(value: string | null): string {
  return value === 'APPROVED'
    ? 'approved'
    : value === 'CHANGES_REQUESTED'
    ? 'changes requested'
    : value === 'REVIEW_REQUIRED'
    ? 'review required'
    : 'not reviewed'
}

export function stateTone(state: MergeState): 'good' | 'warn' | 'bad' {
  return state === 'CLEAN' ? 'good' : state === 'BEHIND' || state === 'UNSTABLE' || state === 'UNKNOWN' ? 'warn' : 'bad'
}

export function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(date)
}

export function commandFor(action: PendingAction, winningUrl: string, execute = false): string {
  // isPullRequest accepts URLs with a query or fragment, which must not reach the copied shell command.
  const target = parseWinningPullUrl(action.pr.url)?.url ?? action.pr.url
  const canonicalWinner = parseWinningPullUrl(winningUrl)?.url ?? winningUrl.trim()
  const base =
    action.kind === 'update-branch'
      ? `npm run pr:action -- update-branch ${target}`
      : `npm run pr:action -- close-as-dupe ${target} ${canonicalWinner}`
  return execute ? `${base} --execute` : base
}
