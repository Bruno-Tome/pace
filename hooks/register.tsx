// pace: rate-limit pacing for Claude Code in the terminal, inspired by weektoken
// (https://github.com/3dnow/claude-mods/tree/main/weektoken).
//
//   · A band above the prompt: the 5-hour and the weekly bar, each with its status and the rate against what that
//     quota can afford, then the prompt cache's timer with the next prompt's cost. The `placement` option draws it
//     there, or writes one row of it in ANSI to ~/.claude/pace-row.txt for a status-line command to print.
//   · A status-line entry with the same figures in a few words.
//   · /pace draws every quota as a burn-up chart, the rate, the cache and suggestions: inside tmux, the viewer
//     (bin/viewer.ts) in a split beside Claude; elsewhere, a pane here, docked beside a fullscreen transcript.
//     /pace window opens the viewer in a macOS terminal window of its own instead.
//   · Warm mode (/pace warm compact | ping) keeps an idle cache from lapsing.
//   Data: the session's own rate limits, context and cost (after every reply), Claude Code's usage cache in
//   ~/.claude.json, and Anthropic's usage endpoint through Claude Code's own login for per-model quotas.
//   What is drawn is built in view.ts from model.ts; this module keeps the data and the hooks.

import { type Register, read, update, type EngineInterface as Engine, atom } from 'claude-code'
import type { Pace, PaceSpend, PaceCacheTtl } from '../types'
import { TOOLS, BOARD_TOOLS, newHostState, mainModelFor, requestModel, effortFor, ultraProtocol, protocol, planEditDenied, askedAbout, neverAnswerMessage, answerQuestions, isReviewer, spawnAllowed, subagentModelFor, snapshotOf, USAGE, coldAt, isJsonPlan, resolveFrom, quota as Q } from '../core/api.ts'
import { EMPTY, feedOf, homeOf, refreshLine } from './mod/feed.ts'
import { paceTool, startWake, wakeCheck } from './mod/tools.ts'
import { AUTO_PANE, PLAN_PANE, active, afterTurn, fanoutReported, modelOf, notified, setModel, subagentReported, turnStarted } from './mod/runhost.ts'
import { DEFAULT_PREFS, MIN, PANE } from './mod/state.ts'
import { cacheTick, load, recordContext, recordPrompt, recordRateLimits, recordSpend, recordTokens, sampleCache, sampleUsageApi, tick } from './mod/samples.ts'
import { prune, snapshot } from './mod/logs.ts'
import { drawBand, drawOnboarding, drawPane, drawPlan, drawSplit } from './mod/draw.tsx'
import { paceCommand, say } from './mod/commands.ts'
import { killPanes } from './mod/planpane.ts'
import { feedSt, panesSt, planpaneSt, runhostSt, samplesSt, toolsSt } from './mod/state.ts'

const promptsA = atom({ plugin: 'pace', key: 'prompts' } as const, [] as number[])
const spendA = atom({ plugin: 'pace', key: 'spend' } as const, [] as PaceSpend[])
const ttlA = atom({ plugin: 'pace', key: 'ttl' } as const, '1h' as PaceCacheTtl)
const prefsA = atom({ plugin: 'pace', key: 'prefs' } as const, DEFAULT_PREFS)
const nowA = atom({ plugin: 'pace', key: 'now' } as const, 0)
const previewA = atom({ plugin: 'pace', key: 'preview' } as const, 0)

export const register: Register = (on, options) => {
  feedSt.placement = options.placement === 'status' ? 'status' : 'above'
  feedSt.ttlOption = options.cacheTtl === '5m' || options.cacheTtl === '1h' ? options.cacheTtl : 'auto'
  feedSt.terminalApp = typeof options.terminal === 'string' && options.terminal ? options.terminal : 'Terminal'
  feedSt.lastRow = undefined

  // $.pace: what pace knows, for other plugins, as of the last reply, reading or minute tick
  on('engine.create', async (_$, e, next) => {
    const pace: Pace = { snapshot: async () => feedSt.published ?? snapshotOf(EMPTY, 0) }
    return { ...(await next(e)), pace }
  })

  on('session.start', async ($, e, next) => {
    runhostSt.cwd = e.cwd ?? ''
    // A new session says its own limits afresh
    samplesSt.lastLimits = ''
    feedSt.surface = e.surface ?? 'terminal'
    feedSt.spendId = await $.session.id().catch(() => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
    await $.command.register({ name: 'pace', description: 'Rate-limit pace, prompting rate and the prompt cache, charted', argumentHint: USAGE, immediate: true })
    // The tools a run is driven by, listed from the first prompt in every session, refused while no run is on
    for (const t of [...TOOLS, ...BOARD_TOOLS]) {
      try { await $.tool.register({ name: t.name, description: t.description, inputSchema: t.input as unknown as Record<string, unknown>, isDeferred: false }) } catch { /* a tool that fails to register is only missing from the list; the run refuses it anyway */ }
    }
    // A fresh set of timers before `load`, which re-arms a resumed run's hold among them
    for (const t of feedSt.timers) t.cancel()
    toolsSt.boardAt = undefined
    toolsSt.boardSession = undefined
    toolsSt.noRepoUntil = 0
    toolsSt.boardKnown = false
    toolsSt.boardSeen = undefined
    toolsSt.wakeTold = ''
    toolsSt.askTold = ''
    startWake($)
    runhostSt.hostState = newHostState()
    feedSt.keysTimer = undefined
    feedSt.homeDir = null
    feedSt.terminalId = null
    feedSt.accountSeen = undefined
    // A new session knows its own model (or none yet): the band's weeks follow it
    runhostSt.seenModel = '\0'
    try { await setModel($, await modelOf($)) } catch { /* the model is read again at the next switch */ }
    feedSt.timers = [
      // swallowed: a timer's failed tick has no one to tell: the next tick runs again
      $.clock.every(MIN, () => { void tick($).catch(() => {}) }),
      // swallowed: a timer's failed tick has no one to tell: the next tick runs again
      $.clock.every(15_000, () => { void cacheTick($).catch(() => {}) }),
      // swallowed: a timer's failed tick has no one to tell: the next tick runs again
      $.clock.every(5 * MIN, () => { void sampleCache($).catch(() => {}) }),
      // Per-model quotas only move through the endpoint: ask again every 3 minutes, and only after a prompt or any
      // session's spend since the last ask (another session's subagents spend without prompting)
      $.clock.every(3 * MIN, () => {
        void (async () => {
          // The minute's tick, which merges the store, has just run: this does not run it again
          const prompts = (await read($, promptsA)) ?? []
          const spent = (await read($, spendA)) ?? []
          const latest = Math.max(prompts[prompts.length - 1] ?? 0, ...spent.map(x => x.t))
          if (latest <= feedSt.lastFetchPrompt) return
          feedSt.lastFetchPrompt = latest
          await sampleUsageApi($)
        // swallowed: a failed usage fetch leaves the last reading, and the next prompt asks again
        })().catch(() => {})
      }),
    ]
    try { await load($) } catch { /* stored settings may be missing or unreadable; the defaults stand */ }
    try {
      const usage = await $.session.usage()
      feedSt.lastUsd = usage.cost?.usd ?? null
      await recordRateLimits($, usage.rateLimits)
    } catch { /* the limits are sampled again on the next measure */ }
    try { await sampleCache($) } catch { /* the cache is sampled again on the next measure */ }
    try { await sampleUsageApi($) } catch { /* the usage endpoint is sampled again on the next prompt */ }
    // The log and the feeds are pruned once a day, from here and in the background: never in a drawing
    void (async () => {
      const home = await homeOf($)
      if (home) await prune($, home, await $.clock.now())
    // swallowed: a failed prune deletes nothing, and the next day's first tick prunes again
    })().catch(() => {})
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    try { await recordRateLimits($, e.rateLimits) } catch { /* the limits arrive again with the next measure */ }
    // A reply's cost is what the ledger grew by since the last measurement, when the context moved with it
    const usd = e.cost && feedSt.lastUsd != null && e.changed.includes('cost') ? e.cost.usd - feedSt.lastUsd : undefined
    if (e.cost) {
      // Every reply counts toward the shared spend, a subagent's too; only the main thread's price the cache
      if (feedSt.lastUsd != null && e.cost.usd > feedSt.lastUsd) {
        try { await recordSpend($, e.cost.usd - feedSt.lastUsd) } catch { /* the spend is added again at the next measure */ }
      }
      feedSt.lastUsd = e.cost.usd
    }
    if (e.changed.includes('context')) {
      try { await recordContext($, e.context.tokens, e.context.window, usd) } catch { /* the context is recorded again at the next measure */ }
    }
    return next(e)
  })

  // The cache TTL is said only when the model changes: keep it for the cache timer
  on('classic.PostModelSwitch', async ($, e, next) => {
    try {
      const ttl = e.cache_ttl === '5m' ? '5m' : '1h'
      await update($, ttlA, () => ttl)
      await $.store.set('ttl', ttl)
    } catch { /* the cache TTL is said again at the next model switch */ }
    // The weeks the band shows are the new model's
    try { await setModel($, e.to_model); await refreshLine($) } catch { /* the model and the band are read again at the next turn */ }
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    // A subagent's turn is not the session's: its end is never heard as one
    if (e.agentId !== undefined) return next(e)
    feedSt.working = true
    if (!toolsSt.wakeTimer) startWake($)
    try { await turnStarted($) } catch { /* the turn mark is a nicety, the turn runs without it */ }
    return next(e)
  })

  // A turn that stops with background work or a cron set is waiting on it, not stalled: what ends it starts the next turn
  on('classic.Stop', async (_$, e, next) => {
    const tasks = (e.background_tasks ?? []).map(t => `${t.type} ${t.description}`.slice(0, 80))
    const crons = (e.session_crons ?? []).map(c => `cron ${c.schedule}`)
    feedSt.inFlight = [...tasks, ...crons].join('; ') || undefined
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    // The turn's tokens, a subagent's too: what it spent on the account (core/history/log.ts)
    try { await recordTokens($, e.usage) } catch { /* the tokens are counted again with the next usage */ }
    if (e.agentId !== undefined) {
      active.delete(e.agentId)
      const r = await next(e)
      try { await fanoutReported($, e.agentId) } catch { /* the fan-out may already be closed or never have been opened */ }
      try { await subagentReported($, e.agentId, e.reason) } catch { /* the subagent may already be reported */ }
      return r
    }
    feedSt.working = false
    const r = await next(e)
    const waitingOn = feedSt.inFlight
    feedSt.inFlight = undefined
    try { await afterTurn($, e.answer, e.isAborted, waitingOn) } catch { /* the turn-end bookkeeping is redone at the next turn */ }
    // A message that came during the turn is told as it ends
    // swallowed: wakeCheck is polled every 15 s (hooks/mod/tools.ts), so a failed one is asked again
    void wakeCheck($).catch(() => {})
    return r
  })

  // On pace mode in a burst: each request thinks one effort level lighter, back as soon as the rate is steady.
  // Ultra pace instead runs the main thread at its gear's effort, and on its model once the cache is cold.
  on('turn.step', async function* ($, e, next) {
    const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
    if (e.agentId === undefined && typeof e.effort === 'string') runhostSt.lastEffort = e.effort
    // The model, where the session did not say it: the first main-thread request does
    if (e.agentId === undefined && !runhostSt.seenModel && e.model) { try { await setModel($, e.model) } catch { /* the model is read again at the next switch */ } }
    const ultra = prefs.auto && !prefs.auto.paused ? prefs.auto.ultra : undefined
    let step = e
    if (e.agentId === undefined && ultra) {
      runhostSt.mainModel = mainModelFor(ultra.gear, runhostSt.mainModel, !feedSt.published || coldAt(feedSt.published, await $.clock.now()))
      // Claude Code's gears come from Claude's ladder (core/pacing/gears.ts), so the effort is one of its own
      step = { ...e, model: requestModel(runhostSt.mainModel, e.model), ...(e.effort != null ? { effort: ultra.gear.effort as NonNullable<typeof e.effort> } : {}) }
    } else if (prefs.onPace && feedSt.published && e.effort != null) {
      step = { ...e, effort: effortFor(Q.forModel(feedSt.published, e.model), e.effort) }
    }
    const r = yield* next(step)
    // Whose the next dollars are: subagents' requests come through here too
    if (r.usage?.model) feedSt.answered.push(r.usage.model)
    return r
  })

  // Auto mode's instructions: fixed text after the engine's sections, so the prompt cache keeps them
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    const auto = ((await read($, prefsA)) ?? DEFAULT_PREFS).auto
    if (!auto || auto.paused) return r
    const section = auto.ultra ? { id: 'pace:ultra', text: ultraProtocol() } : { id: 'pace:auto', text: protocol() }
    return { sections: [...r.sections, { ...section, scope: 'session' as const }] }
  })

  // No one is at the keyboard in auto mode: take the recommended answer
  // The plan file changes only through pace_replan while a run follows it: a model's Edit, Write or NotebookEdit of it is refused (a shell command is seen when the turn ends, guardPlan)
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) {
    on('tool.call', { tool } as never, ((async ($: Engine, e: Record<string, unknown>, next: (e: unknown) => unknown) => {
      const auto = ((await read($, prefsA)) ?? DEFAULT_PREFS).auto
      const target = e.file_path ?? e.notebook_path
      if (auto && !auto.paused && isJsonPlan(auto.plan) && typeof target === 'string' && resolveFrom(runhostSt.cwd, target) === resolveFrom(runhostSt.cwd, auto.plan)) return { deny: planEditDenied(auto.plan) }
      return next(e)
    }) as never))
  }

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const auto = ((await read($, prefsA)) ?? DEFAULT_PREFS).auto
    if (!auto || auto.paused) return next(e)
    // Some questions are the user's: declined, with what to do instead
    const topic = askedAbout(e.questions, auto.neverAnswer)
    if (topic) return { deny: neverAnswerMessage(topic) }
    return { result: { questions: e.questions, answers: answerQuestions(e.questions) } }
  })

  for (const t of [...TOOLS, ...BOARD_TOOLS]) {
    on('tool.call', { tool: `mcp__pace__${t.name}` } as never, ((async ($: Engine, e: Record<string, unknown>) => {
      const turn = toolsSt.toolChain.then(() => paceTool($, t.name, e))
      // swallowed: the tool's own result carries the failure; the chain only keeps the order of the calls
      toolsSt.toolChain = turn.catch(() => undefined)
      return turn
    }) as never))
  }

  // Ultra pace's gear on the Agent tool: subagents on its model, and no more at once than it allows
  on('agent.spawn', async ($, e, next) => {
    const auto = ((await read($, prefsA)) ?? DEFAULT_PREFS).auto
    const g = auto && !auto.paused ? auto.ultra?.gear : undefined
    if (!g) return next(e)
    // A quality gate the goal named is no worker: it runs on the model it asks for and the gear does not count it
    if (isReviewer(e.subagentType, auto?.ultra?.reviewers)) return next(e)
    if (!spawnAllowed(g, active.size)) {
      return { deny: `Pace allows ${g.subagents} subagent${g.subagents === 1 ? '' : 's'} at a time while the quota is at this pace: wait for one to finish, or do this inline.` }
    }
    const r = await next({ ...e, model: subagentModelFor(g, e.model) })
    if (r.agentId) active.add(r.agentId)
    return r
  })

  on('ui.render', { component: 'Pane', requestId: AUTO_PANE }, async ($, e) => drawOnboarding($, e))
  on('ui.render', { component: 'Pane', requestId: PLAN_PANE }, async ($, e) => drawPlan($, e))

  on('prompt.submit', async ($, e, next) => {
    if (e.origin?.kind === 'task-notification') { try { await notified($) } catch { /* a notification only refreshes the line; the next one does again */ } }
    if (!e.command && !e.isMeta) {
      feedSt.warmActions = 0
      try {
        await recordPrompt($)
        await refreshLine($)
      } catch { /* the prompt count and the line are refreshed at the next prompt */ }
    }
    return next(e)
  })

  on('command.run', { command: 'pace' }, async ($, e) => say($, await paceCommand($, e.args ?? '', e.presentation?.columns ?? 80)))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || feedSt.placement !== 'above') return next(e)
    const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
    if (!prefs.band) return next(e)
    const now = (await read($, nowA)) || (await $.clock.now())
    const preview = (await read($, previewA)) > (await $.clock.now())
    const ours = drawBand($, e, await snapshot($), now, preview)
    const below = await next(e)
    const { Box } = $.ui.resolve(e)
    return <Box flexDirection="column">{ours}{below ?? null}</Box>
  })

  // The split's viewer would show stale figures once the session that feeds it is gone
  on('session.end', async ($, e, next) => {
    await killPanes($, [panesSt.splitPane, planpaneSt.planSplit])
    toolsSt.wakeTimer?.cancel()
    toolsSt.wakeTimer = undefined
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const prefs = (await read($, prefsA)) ?? DEFAULT_PREFS
    const now = (await read($, nowA)) || (await $.clock.now())
    if (e.surface !== 'terminal') return drawSplit($, e, await feedOf($, await snapshot($), now), now)
    return drawPane($, e, await snapshot($), prefs, now)
  })
}
