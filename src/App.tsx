import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { isAllowlistedRepo, shouldSkipPullRequest } from './config.ts'
import { isWinningPullUrl, isWinningPullUrlForTarget } from './pull-url.ts'
import {
  filters,
  snapshotAuthor,
  cardControlName,
  parsePullRequestSnapshot,
  isMergeable,
  mergeableText,
  reviewText,
  stateTone,
  formatTime,
  commandFor,
  type PullRequest,
  type SourceMode,
  type FilterId,
  type ActionKind,
  type PendingAction,
  type LogEntry,
} from './pr-helpers.ts'

// Keep short commands out of the tab order, including after a resize.
function focusWhenScrollable(element: HTMLElement | null) {
  if (!element) return
  const update = () => {
    if (element.scrollWidth > element.clientWidth) element.tabIndex = 0
    else element.removeAttribute('tabindex')
  }
  const observer = new ResizeObserver(update)
  observer.observe(element)
  // Text spacing can change the command width without resizing its scroll area.
  for (const child of element.children) observer.observe(child)
  update()
  return () => observer.disconnect()
}

function App() {
  const [mode, setMode] = useState<SourceMode>('fixture')
  const [prs, setPrs] = useState<PullRequest[]>([])
  const [activeFilters, setActiveFilters] = useState<FilterId[]>([])
  const queueHeading = useRef<HTMLHeadingElement>(null)
  const firstFilter = useRef<HTMLButtonElement>(null)
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [loadedAt, setLoadedAt] = useState<string | null>(null)
  const [dryRun, setDryRun] = useState(true)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [winningUrl, setWinningUrl] = useState('')
  const [logs, setLogs] = useState<LogEntry[]>([])
  // Identical messages from separate confirmations need fresh display timers.
  const [toast, setToast] = useState<{ message: string } | null>(null)
  const notice = useRef<HTMLDivElement>(null)
  const logHeading = useRef<HTMLParagraphElement>(null)
  const actionDialog = useRef<HTMLDialogElement>(null)
  const actionTrigger = useRef<HTMLButtonElement>(null)
  const latestConfirmation = useRef(0)
  const copyingDialog = useRef<HTMLDialogElement | null>(null)
  const [copying, setCopying] = useState(false)
  const hasPending = pending !== null

  useLayoutEffect(() => {
    const dialog = actionDialog.current
    if (hasPending && dialog && !dialog.open) dialog.showModal()
    // React reuses the focused button when the command preview changes the dialog height.
    dialog?.querySelector('.modal-actions button:focus-visible')?.scrollIntoView({ block: 'nearest' })
  }, [hasPending, pending?.stage])

  useEffect(() => {
    const controller = new AbortController()
    const file = mode === 'fixture' ? 'prs.json' : 'live-prs.json'
    const path = `${import.meta.env.BASE_URL}fixtures/${file}`
    async function load() {
      setLoading(true); setError(null)
      try {
        const response = await fetch(path, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`)
        const rows = parsePullRequestSnapshot(await response.json())
        if (controller.signal.aborted) return
        // Saved snapshots can predate changes to the board's organization list.
        setPrs(rows
          .filter((pr) => !shouldSkipPullRequest(pr))
          .map((pr) => ({ ...pr, orgAllowlisted: isAllowlistedRepo(pr.repo) })))
        setLoadedAt(new Date().toISOString())
      } catch (reason) {
        if (controller.signal.aborted) return
        setPrs([])
        setError(mode === 'live' ? 'Live snapshot unavailable. Run the documented refresh command, then try again.' : reason instanceof Error ? reason.message : 'Could not load fixture data.')
      } finally { if (!controller.signal.aborted) setLoading(false) }
    }
    void load()
    return () => controller.abort()
  }, [mode, reloadKey])

  useLayoutEffect(() => {
    const element = notice.current
    if (!element) return
    // Keep the notice on the opposite edge from the focused control.
    const placeNotice = () => {
      const focus = document.activeElement
      const rect = focus && focus !== document.body ? focus.getBoundingClientRect() : null
      element.classList.toggle('toast-top', !!rect && rect.top + rect.bottom > window.innerHeight)
    }
    placeNotice()
    document.addEventListener('focusin', placeNotice)
    window.addEventListener('scroll', placeNotice)
    window.addEventListener('resize', placeNotice)
    return () => {
      document.removeEventListener('focusin', placeNotice)
      window.removeEventListener('scroll', placeNotice)
      window.removeEventListener('resize', placeNotice)
    }
  }, [toast])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const author = loading || error ? null : snapshotAuthor(prs)
  const visible = useMemo(() => activeFilters.length === 0 ? prs : prs.filter((pr) => activeFilters.some((id) => filters.find((filter) => filter.id === id)?.matches(pr))), [activeFilters, prs])
  const counts = useMemo(() => Object.fromEntries(filters.map((filter) => [filter.id, prs.filter(filter.matches).length])) as Record<FilterId, number>, [prs])
  const command = pending ? commandFor(pending, winningUrl.trim(), !dryRun) : ''
  const duplicateUrlValid = pending?.kind === 'close-as-dupe' ? isWinningPullUrlForTarget(winningUrl, pending.pr) : isWinningPullUrl(winningUrl)
  const winningError = !winningUrl.trim() || duplicateUrlValid
    ? ''
    : isWinningPullUrl(winningUrl)
      ? 'Choose a different PR. This link points to the PR you are closing.'
      : 'Enter a GitHub pull request URL such as https://github.com/owner/repo/pull/123.'

  function chooseMode(next: SourceMode) {
    if (next === mode) return
    setLoading(true)
    setMode(next)
    if (next === 'fixture') setDryRun(true)
  }
  function clearFilters() {
    setActiveFilters([])
    firstFilter.current?.focus()
  }
  function toggleFilter(id: FilterId) { setActiveFilters((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]) }
  function openAction(kind: ActionKind, pr: PullRequest, trigger: HTMLButtonElement) {
    actionTrigger.current = trigger
    setWinningUrl('')
    setPending({ kind, pr, stage: 'review' })
  }
  function closeAction() {
    copyingDialog.current = null
    setCopying(false)
    actionDialog.current?.close()
    actionTrigger.current?.focus()
    setPending(null)
  }
  function clearLog() {
    // The button disappears with the last entry. Keep focus in the log.
    logHeading.current?.focus()
    setLogs([])
    setToast(null)
  }
  function addLog(id: number, kind: LogEntry['kind'], message: string) {
    // Multiple pending copies can finish in the same millisecond.
    const entry = { id, kind, message, timestamp: new Date().toISOString() }
    setLogs((current) => [entry, ...current])
  }
  async function confirmAction() {
    if (!pending) return
    const dialog = actionDialog.current
    if (!dialog || copyingDialog.current === dialog) return
    const actionCommand = commandFor(pending, winningUrl.trim(), !dryRun)
    const confirmation = ++latestConfirmation.current
    if (dryRun) {
      addLog(confirmation, 'dry-run', `Would run: ${actionCommand}`); setToast({ message: 'Dry run logged. No GitHub state changed.' })
    } else {
      // Guard repeated activation even before React renders the disabled button.
      copyingDialog.current = dialog
      setCopying(true)
      const target = `${pending.pr.repo}#${pending.pr.number}`
      let message: string
      try {
        await navigator.clipboard.writeText(actionCommand)
        message = `Command copied for ${target}. It still needs to be run manually in a reviewed shell.`
      } catch {
        message = `Command logged for ${target}. Copy it from the action log to run manually.`
      }
      if (confirmation === latestConfirmation.current) setToast({ message })
      addLog(confirmation, 'handoff', `Approved for manual execution: ${actionCommand}`)
    }
    if (dialog?.open && actionDialog.current === dialog) closeAction()
  }

  return (
    <main className="app-shell" onKeyDown={(event) => {
      // Holding Enter must not confirm the next stage or reopen a dismissed dialog.
      if (event.key === 'Enter' && event.repeat && event.target instanceof HTMLButtonElement &&
          event.target.closest('.card-actions, .modal-actions')) {
        event.preventDefault()
      }
    }}>
      <header className="topbar">
        <div>
          <p className="eyebrow">PR watch board</p>
          <h1>Fleet Desk</h1>
          <p className="subtitle">Open pull requests{author && <> by <strong>{author}</strong></>}</p>
        </div>
        <div className="source-controls" aria-label="Data source controls">
          <div className="source-toggle" role="group" aria-label="Data source">
            <button className={mode === 'fixture' ? 'active' : ''} type="button" aria-pressed={mode === 'fixture'} onClick={() => chooseMode('fixture')}>Fixture</button>
            <button className={mode === 'live' ? 'active' : ''} type="button" aria-pressed={mode === 'live'} onClick={() => chooseMode('live')}>Live</button>
          </div>
          <label className="dry-run-switch" title={mode === 'fixture' ? 'Fixture mode is always dry run.' : undefined}>
            <input type="checkbox" checked={dryRun} disabled={mode === 'fixture'} onChange={(event) => setDryRun(event.target.checked)} />
            <span>Dry run</span>
          </label>
        </div>
      </header>

      <section className="board-meta" aria-label="Board status">
        <div><span className={`data-dot ${error ? 'error' : ''}`} aria-hidden="true" /><strong>{mode === 'fixture' ? 'Fixture data' : 'Live snapshot'}</strong><span className="muted">{loading ? 'Loading…' : error ? error : `${prs.length} open PRs${loadedAt ? ` · loaded in this tab ${formatTime(loadedAt)}` : ''}`}</span></div>
        <p>{dryRun ? 'Commands are preview-only.' : 'Confirmation copies a command; the browser never runs gh.'}</p>
      </section>

      <section className="filter-panel" aria-labelledby="filter-heading">
        <div className="filter-heading-row"><div><p className="eyebrow" id="filter-heading">Triage filters</p><p className="filter-help">Choose one or more filters. Selected filters are combined.</p></div>{activeFilters.length > 0 && <button className="clear-filters" type="button" onClick={clearFilters}>Clear filters</button>}</div>
        <div className="filter-grid">
          {filters.map((filter, index) => <button key={filter.id} ref={index === 0 ? firstFilter : undefined} className={`filter-chip ${activeFilters.includes(filter.id) ? 'selected' : ''}`} type="button" aria-pressed={activeFilters.includes(filter.id)} onClick={() => toggleFilter(filter.id)}><span>{filter.label}</span><strong>{loading || error ? '—' : counts[filter.id]}</strong></button>)}
        </div>
      </section>

      <section className="list-heading" aria-live="polite"><div><p className="eyebrow">Queue</p><h2 ref={queueHeading} tabIndex={-1}>{loading ? 'Loading pull requests…' : error ? 'Pull requests unavailable' : `${visible.length} matching pull requests`}</h2></div><p className="muted">Click a title to open GitHub.</p></section>
      <section className="pr-list" aria-label="Pull request list">
        {loading && <div className="empty-state"><span className="spinner" aria-hidden="true" /> Loading pull requests…</div>}
        {!loading && error && <div className="empty-state error-state"><strong>Data could not be loaded.</strong><span>{error}</span><button type="button" onClick={() => {
          // Retry disappears while the snapshot loads. Keep focus near the result.
          queueHeading.current?.focus()
          setReloadKey((key) => key + 1)
        }}>Retry loading snapshot</button></div>}
        {!loading && !error && visible.length === 0 && <div className="empty-state">
          <strong>{prs.length === 0 ? 'No open PRs in this snapshot.' : 'No PRs match these filters.'}</strong>
          {prs.length > 0 && <button type="button" onClick={clearFilters}>Clear filters</button>}
        </div>}
        {!loading && !error && visible.map((pr) => (
          <article className="pr-card" key={`${pr.repo}-${pr.number}`}>
            <div className="pr-main">
              <div className="pr-title-row"><span className="pr-number">#{pr.number}</span><a href={pr.url} target="_blank" rel="noreferrer" className="pr-title" aria-label={cardControlName(pr, pr.title)}>{pr.title.trim() || 'Pull request'}<span className="external-mark" aria-hidden="true">↗</span></a></div>
              <div className="pr-context"><code>{pr.repo}</code><span className={pr.orgAllowlisted ? 'allowlisted' : 'outside-allowlist'}>{pr.orgAllowlisted ? 'allowlisted org' : 'outside allowlist'}</span><span>updated {formatTime(pr.updatedAt)}</span></div>
              <div className="status-row" aria-label={`Status for PR ${pr.number}`}><span className={`status-pill ${isMergeable(pr) ? 'good' : pr.mergeable === 'UNKNOWN' || pr.mergeable === null ? 'warn' : 'bad'}`}>{mergeableText(pr)}</span><span className={`status-pill ${stateTone(pr.mergeStateStatus)}`}>{pr.mergeStateStatus.toLowerCase()}</span><span className={`status-pill ${pr.reviewDecision === 'APPROVED' ? 'good' : pr.reviewDecision === 'CHANGES_REQUESTED' ? 'bad' : 'neutral'}`}>{reviewText(pr.reviewDecision)}</span></div>
              <div className="detail-row"><div className="checks"><span className="detail-label">Checks</span>
                {pr.checksPending && <span className="status-pill warn">Checks pending</span>}
                {pr.failingChecks.length > 0 ? pr.failingChecks.map((check) => <span className="check-fail" key={check}>{check}</span>) : !pr.checksPending && <span className="check-ok">No failing checks</span>}</div>{pr.labels.length > 0 && <div className="labels" aria-label="Labels">{pr.labels.map((label) => <span className="label" key={label}>{label}</span>)}</div>}</div>
            </div>
            <div className="card-actions"><button className="action-button" type="button" disabled={pr.mergeStateStatus !== 'BEHIND'} title={pr.mergeStateStatus !== 'BEHIND' ? 'Only BEHIND PRs can update their branch.' : undefined} aria-label={cardControlName(pr, 'Update branch')} onClick={(event) => openAction('update-branch', pr, event.currentTarget)}>Update branch</button><button className="action-button quiet" type="button" aria-label={cardControlName(pr, 'Close as dupe')} onClick={(event) => openAction('close-as-dupe', pr, event.currentTarget)}>Close as dupe</button></div>
          </article>
        ))}
      </section>

      <section className="action-log" aria-labelledby="action-log-heading"><div className="action-log-title"><div><p className="eyebrow" id="action-log-heading" ref={logHeading} tabIndex={-1}>Action log</p><p className="muted">Dry runs show the exact command. No force-push actions are available.</p></div>{logs.length > 0 && <button className="clear-filters" type="button" onClick={clearLog}>Clear log</button>}</div>{logs.length === 0 ? <p className="log-empty">No actions yet.</p> : <ol className="log-list">{logs.map((entry) => <li key={entry.id} className={entry.kind} ref={focusWhenScrollable}><time>{formatTime(entry.timestamp)}</time><code>{entry.message}</code></li>)}</ol>}</section>

      {pending && <dialog ref={actionDialog} className="modal-backdrop" aria-labelledby="action-modal-title" onCancel={(event) => { event.preventDefault(); closeAction() }} onMouseDown={(event) => {
        const dialog = event.currentTarget
        const rect = dialog.getBoundingClientRect()
        const x = event.clientX - rect.left - dialog.clientLeft
        const y = event.clientY - rect.top - dialog.clientTop
        if (x < 0 || y < 0 || x >= dialog.clientWidth || y >= dialog.clientHeight) return
        event.preventDefault()
        closeAction()
      }}><section className="action-modal" onMouseDown={(event) => event.stopPropagation()}><p className="eyebrow">{pending.stage === 'review' ? 'Prepare action' : 'Explicit confirmation'}</p><h2 id="action-modal-title">{pending.kind === 'update-branch' ? 'Update branch' : 'Close as duplicate'} for #{pending.pr.number}</h2><p className="modal-pr">{pending.pr.repo} · {pending.pr.title}</p>{pending.kind === 'close-as-dupe' && pending.stage === 'review' && (
        <div className="field-label">
          <label htmlFor="winning-pr">Winning PR URL</label>
          <input
            id="winning-pr"
            autoFocus
            type="url"
            value={winningUrl}
            aria-invalid={winningError ? true : undefined}
            aria-describedby={winningError ? 'winning-error' : 'winning-help'}
            onChange={(event) => setWinningUrl(event.target.value)}
            placeholder="https://github.com/owner/repo/pull/123"
          />
          <span id="winning-error" role="status">{winningError}</span>
          <span id="winning-help">Fleet Desk adds a short linking comment, then closes this PR. It never force-pushes.</span>
        </div>
      )}{pending.stage === 'review' && pending.kind === 'update-branch' && <p className="modal-copy">This only requests GitHub to update a BEHIND branch. It does not force-push.</p>}{pending.stage === 'confirm' && <div className="command-preview"><span>Command {dryRun ? 'that would run' : 'to copy for manual execution'}</span><code ref={focusWhenScrollable}><span>{command}</span></code>{!dryRun && <p>This browser never runs gh. Confirmation copies this reviewed command.</p>}</div>}{copying && <p id="pending-copy">Dismissing this dialog won't cancel the copy. The command will appear in the action log.</p>}
        <div className="modal-actions">
          {copying && (
            <button className="action-button quiet" type="button" autoFocus aria-describedby="pending-copy" onClick={closeAction}>
              Dismiss
            </button>
          )}
          {pending.stage === 'confirm' ? <button className="action-button quiet" type="button" disabled={copying} onClick={() => setPending((current) => current ? { ...current, stage: 'review' } : current)}>Back</button> : <button className="action-button quiet" type="button" onClick={closeAction}>Cancel</button>}{pending.stage === 'review' ? <button className="action-button" type="button" disabled={pending.kind === 'close-as-dupe' && !duplicateUrlValid} onClick={() => setPending((current) => current ? { ...current, stage: 'confirm' } : current)}>Review command</button> : <button className={`action-button ${dryRun ? '' : 'danger'}`} type="button" disabled={copying} onClick={() => void confirmAction()}>{copying ? 'Copying…' : dryRun ? 'Confirm dry run' : 'Confirm & copy'}</button>}</div></section></dialog>}
      {toast && <div ref={notice} className="toast" role="status">{toast.message}</div>}
    </main>
  )
}

export default App
