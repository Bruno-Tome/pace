// The /pace commands
import { type EngineInterface as Engine, read, update, atom } from 'claude-code'
import { resolvePlan, planFacts, lacksOf, type Run, recallRun, autoOfRun, ignoreText, planState, startingGear, route, type Host, type Surface, type PaceAction, ACTIVITY_WHERE, liveOf } from '../../core/api.ts'
import { policyStart, clampGear } from '../../core/policy.ts'
import { isJsonPlan, PLAN_FILE } from '../../core/paths.ts'
import { statusText } from '../../core/status.ts'
import { type PaceCommand, commandOf } from '../../core/command.ts'
import type { PaceUltra } from '../../types'
import { namedChecks } from '../../core/checks.ts'
import { paneExistsCommand, commandLine } from '../../core/tmux.ts'
import { splitKeyOf } from '../../core/viewspec.ts'
import { paneLines, paneLayout } from '../../core/view.ts'
import { AUTO_PANE, PREVIEW_MS, ULTRA_FLOOR, autoOf, dropPending, extraOf, inCwd, modelOf, overriddenText, planIO, runCommand, setAuto, shownPlans, startAuto } from './runhost.ts'
import { DEFAULT_PREFS, PANE } from './state.ts'
import { refreshAll, setPrefs, tick } from './samples.ts'
import { answerViaBin, tellViaBin } from './tools.ts'
import { killPanes, openPlan, openPlanSplit } from './planpane.ts'
import { focusPane, inTmux, nodeOf, openMarked, openSplit, openWindow, viewPane } from './panes.ts'
import { homeOf } from './feed.ts'
import { refreshShared, snapshot } from './logs.ts'
import { feedSt, panesSt, planpaneSt, runhostSt } from './state.ts'

const prefsA = atom({ plugin: 'pace', key: 'prefs' } as const, DEFAULT_PREFS)
const previewA = atom({ plugin: 'pace', key: 'preview' } as const, 0)

/** `/pace on | off | auto …`: on pace mode and auto mode; null for any other argument */
/** `/pace auto off` and `/pace ultra off` */
export async function stopCommand($: Engine, ultra: boolean): Promise<string> {
  dropPending()
  await runCommand($, at => ({ at, kind: 'stop' }))
  await setAuto($, null)
  return ultra ? 'Ultra pace off' : 'Auto mode off'
}

/** A plan file as a run keeps it, by its name on disk (`resolvePlan`, core/plan.ts), or why there is none */
export function planOnDisk($: Engine, typed: string) {
  return resolvePlan(async dir => (await $.fs.list(dir)).map(e => e.name), runhostSt.cwd, typed)
}

/** `/pace auto [plan] [turns]`: the first run of all shows what auto mode does before it starts */
export async function autoCommand($: Engine, typed: string, given: number, turnsGiven: boolean): Promise<string> {
  const found = await planOnDisk($, typed)
  if ('error' in found) return found.error
  const plan = found.plan
  const facts = await planFacts(planIO($), plan)
  if (!facts.ok) return facts.error
  const lacks = lacksOf('auto', facts.facts, plan)
  if (lacks) return lacks
  // A plan file's policy drives the run, with the turns the command gave over it
  const policy = facts.facts.policy ? policyStart(facts.facts.policy, turnsGiven ? { max: given } : {}) : null
  const max = policy ? policy.max : given
  const extra = extraOf(policy)
  if (!((await read($, prefsA)) ?? DEFAULT_PREFS).onboarded) {
    runhostSt.pendingPlan = { plan, max, ...(extra ? { extra } : {}) }
    await $.ui.open({ id: AUTO_PANE, title: 'Pace · auto mode', rows: 12, focus: true, closeOnEscape: true })
    return 'Auto mode: read what it does and press Start'
  }
  const stopped = await startAuto($, plan, max, undefined, extra)
  return `${stopped ? `${stopped}. ` : ''}Auto mode on: ${plan}${overriddenText(policy)}`
}

/** `/pace auto resume` and `/pace ultra resume`: a paused or finished run picks back up, with more turns if it ran out */
/** The run kept in the run file of a plan file: null when there is none to go on from (no plan file, no run, one that ended), the run, or why its file is refused */
export async function keptRun($: Engine, plan: string): Promise<Run | string | null> {
  if (!isJsonPlan(plan) || !(await $.fs.exists(inCwd(plan)))) return null
  const got = await recallRun(planIO($), plan)
  if (got.kind === 'refused') return got.why
  return got.kind === 'ok' && got.run.phase !== 'idle' && got.run.phase !== 'done' ? got.run : null
}

export async function resumeAuto($: Engine): Promise<string> {
  // A run on a plan file is kept in its run file, which is the run when the prefs hold none (a new session) and when the two differ; what is in flight is not kept
  const held = await autoOf($)
  const kept = await keptRun($, held?.plan ?? PLAN_FILE)
  if (typeof kept === 'string') return `${kept}. Restore it from its .prev, or /pace auto <plan file> starts a run on the plan with the steps it has done`
  const stored = kept ? autoOfRun({ ...kept, turn: held?.run?.turn ?? null, sent: held?.run?.sent ?? false }) : held
  if (!stored) return 'Auto mode is not running: /pace auto <plan file> starts it'
  // The prefs mirror the run the file holds, for the views and the hooks that read them
  if (kept) await setAuto($, stored)
  // The plan may have gone, or lost what the run needs, while it was paused: it resumes on the plan as it is on disk
  const mode = stored.ultra ? 'ultra' : 'auto'
  const found = await planOnDisk($, stored.plan)
  if ('error' in found) return `${found.error}. /pace ${mode} <plan file> starts a run on another file, /pace ${mode} off ends this one`
  const facts = await planFacts(planIO($), found.plan)
  const lacks = facts.ok ? lacksOf(mode, facts.facts, found.plan) : facts.error
  if (lacks) return `${lacks}. Fix the plan and /pace ${mode} resume, or /pace ${mode} off ends this run`
  // Named as it is on disk from here on
  const auto = { ...stored, plan: found.plan }
  await runCommand($, at => ({ at, kind: 'resume', lacks: null }), auto)
  return `${auto.ultra ? 'Ultra pace' : 'Auto mode'} resumed: ${auto.plan}`
}

/** `/pace auto burst [off]`: the run stops holding for pacing; a pacing hold under way ends at once */
export async function burstCommand($: Engine, on: boolean): Promise<string> {
  const auto = await autoOf($)
  if (!auto) return 'Auto mode is not running: /pace auto <plan file> starts it'
  runhostSt.holdTimer?.cancel()
  await runCommand($, at => ({ at, kind: 'burst', on }))
  return on
    ? 'Burst on: auto mode no longer holds for pacing, only for a quota gassed out. /pace auto burst off brings the holds back'
    : 'Burst off: auto mode holds again while the rate would gas a quota out'
}

/** `/pace auto ignore <model> [off]`: the run decides without that model's own week; a hold under way ends at once, to be decided again without it */
export async function ignoreCommand($: Engine, model: string, on: boolean): Promise<string> {
  const auto = await autoOf($)
  if (!auto) return 'Auto mode is not running: /pace auto <plan file> starts it'
  runhostSt.holdTimer?.cancel()
  await runCommand($, at => ({ at, kind: 'ignore', model, on }))
  return ignoreText(model, on)
}

/** `/pace status`: where the run is, and how to resume or stop it; changes nothing */
export async function statusCommand($: Engine): Promise<string> {
  const auto = await autoOf($)
  const steps = auto ? (await planState(planIO($), auto.plan)).steps : []
  return statusText(auto, { steps, now: await $.clock.now() })
}

/** `/pace ultra preview`: ultra pace's push on the band for a while */
export async function previewCommand($: Engine): Promise<string> {
  await update($, previewA, () => 0)
  const now = await $.clock.now()
  await update($, previewA, () => now + PREVIEW_MS)
  feedSt.timers.push($.clock.after(PREVIEW_MS, () => { void update($, previewA, () => 0).catch(() => {}) }))
  return `Preview: ultra pace in push on the band for ${PREVIEW_MS / 1000} seconds`
}

/** `/pace ultra [plan] [turns] [floor..ceiling]` */
export async function ultraCommand($: Engine, c: Extract<PaceCommand, { kind: 'ultra' }>): Promise<string> {
  const found = await planOnDisk($, c.plan)
  if ('error' in found) return found.error
  const plan = found.plan
  const got = await planFacts(planIO($), plan)
  if (!got.ok) return got.error
  const facts = got.facts
  const lacks = lacksOf('ultra', facts, plan)
  if (lacks) return lacks
  const goal = facts.goal!
  // A plan file's policy drives the run (its turns, models, who ends it), with what the command gave over it
  const policy = facts.policy ? policyStart(facts.policy, { ...(c.turnsGiven ? { max: c.max } : {}), ...(c.floor && c.ceiling ? { floor: c.floor, ceiling: c.ceiling } : {}) }) : null
  const max = policy ? policy.max : c.max
  const extra = extraOf(policy)
  const ceiling = policy ? policy.models.ceiling : c.ceiling ?? (await modelOf($)) ?? ULTRA_FLOOR
  const models = policy ? policy.models : { floor: c.floor ?? ULTRA_FLOOR, ceiling }
  const ultra: PaceUltra = {
    goal: goal.text, check: goal.check, ...(goal.reviewers ? { reviewers: goal.reviewers } : {}), ...(goal.checkTimeout ? { checkTimeout: goal.checkTimeout } : {}), phase: 'plan', sinceReview: 0, quietReviews: 0, checkFails: 0, models,
    gear: clampGear(startingGear({ ...models, model: policy?.main ?? ceiling, effort: runhostSt.lastEffort }), policy?.policy), headroomStreak: 0, ...(policy ? { finish: policy.finish } : {}),
  }
  if (!((await read($, prefsA)) ?? DEFAULT_PREFS).onboarded) {
    runhostSt.pendingPlan = { plan, max, ultra, ...(extra ? { extra } : {}) }
    await $.ui.open({ id: AUTO_PANE, title: 'Pace · ultra pace', rows: 12, focus: true, closeOnEscape: true })
    return 'Ultra pace: read what it does and press Start'
  }
  const stopped = await startAuto($, plan, max, ultra, extra)
  const named = namedChecks(facts.checks)
  // The Check runs through sh when the goal is claimed, so what starts the run says which command it is
  return `${stopped ? `${stopped}. ` : ''}Ultra pace on: ${plan}${named ? ` (${named})` : ''}${overriddenText(policy)}`
}

/** `/pace …` run: what it answers, from the prompt or from a button in the window; `columns` sizes the pane */
export async function paceCommand($: Engine, args: string, columns: number): Promise<string> {
  const c = commandOf(args)
  const a = route(c, await claudeHost($))
  switch (a.kind) {
    case 'say': return a.text
    case 'prefs': {
      const { band, line, onPace, warm } = a.prefs
      await setPrefs($, p => ({ ...p, ...(band != null ? { band } : {}), ...(line != null ? { line } : {}), ...(onPace != null ? { onPace } : {}), ...(warm ? { warm } : {}) }))
      if (warm) feedSt.warmActions = 0
      return a.text
    }
    case 'stop': return stopCommand($, a.ultra)
    case 'resume': return resumeAuto($)
    case 'burst': return burstCommand($, a.on)
    case 'ignore': return ignoreCommand($, a.model, a.on)
    case 'status': return statusCommand($)
    // The person's say and task: on the board as the person, written by the Node bin
    case 'tell': case 'assign': return tellViaBin($, a)
    case 'approve': case 'deny': return answerViaBin($, a)
    case 'auto': return autoCommand($, a.plan, a.max, a.turnsGiven === true)
    case 'ultra': return ultraCommand($, a)
    case 'preview': return previewCommand($)
    case 'refresh': {
      const ok = await refreshAll($)
      return ok ? a.text : 'Could not reach the usage endpoint; showing the latest local figures'
    }
    case 'close':
      // The viewer quitting: its timeline pane goes with it, and the next /pace opens a fresh split
      await killPanes($, [planpaneSt.planSplit])
      panesSt.splitPane = undefined
      feedSt.feeding = false
      return 'Pace split closed'
    case 'open':
      if (a.view === 'plan') return c.kind === 'timeline' ? timelineCommand($) : planCommand($, c.kind === 'plan' ? c.files : [])
      await tick($)
      return openAt($, a, columns)
  }
}

/** Claude Code as pace's host: tmux where it runs in it, its pane, a window, the band, the status line, toasts; pace drives it all */
export async function claudeHost($: Engine): Promise<Host> {
  const surfaces: Surface[] = [...((await inTmux($)) ? ['split' as const] : []), 'pane', 'window', 'band', 'status', 'toast']
  return { name: 'Claude Code', input: 'prompt', surfaces, drives: ['prompt', 'compact', 'clear', 'effort', 'model', 'ping'], cache: true }
}

export async function planCommand($: Engine, files: readonly string[]): Promise<string> {
  runhostSt.planShown = files.join(' ') || null
  const where = await openPlan($, true)
  return `Plan timeline opened ${where === 'split' ? 'in a tmux sidebar' : 'in a pane'}: ${(await shownPlans($)).map(p => p.plan).join(' beside ')}`
}

/** The split's timeline button: the plan's timeline under the Pace split, closed again when it is open; the sidebar beside Claude without a split */
export async function timelineCommand($: Engine): Promise<string> {
  if (planpaneSt.planSplit && (await $.process.run(paneExistsCommand(planpaneSt.planSplit))).exitCode === 0) {
    await killPanes($, [planpaneSt.planSplit])
    return 'Plan timeline closed'
  }
  if (panesSt.splitPane && (await openPlanSplit($, { inside: true }).catch(() => false))) return `Plan timeline opened under the Pace split: ${(await shownPlans($)).map(p => p.plan).join(' beside ')}`
  return planCommand($, [])
}

/** A view opened where core/api.ts routed it: a tmux split or a window, each falling back to Claude's own pane */
export async function openAt($: Engine, a: Extract<PaceAction, { kind: 'open' }>, columns: number): Promise<string> {
  // Activity runs bin/activity.ts in a split or a window (ADR 0025)
  if (a.view === 'activity') return openLive($, 'activity', a.surface === 'split' ? 'split' : 'window')
  // The fleet in tmux is bin/fleet.ts in a split, as /pace split is the viewer in one
  if (a.view === 'fleet' && a.surface === 'split') return openLive($, 'fleet', 'split')
  switch (a.surface) {
    case 'split': {
      let split: 'opened' | 'open' | false = false
      try { split = await openSplit($) } catch { /* a failed split falls through to the pane below, which says why */ }
      if (split === 'opened') return 'Pace opened in a tmux split; q there closes it'
      if (split === 'open') return 'Pace is already open in a tmux split'
      return openPane($, columns, 'Not inside tmux; ')
    }
    case 'window': {
      let opened = false
      try { opened = await openWindow($) } catch { /* a failed window falls through to the pane below, which says why */ }
      return opened ? 'Pace window opened; q closes it' : openPane($, columns, 'Could not open a terminal window; ')
    }
    default: return openPane($, columns, a.note ? `${a.note}; ` : '')
  }
}

/** Activity or the fleet, live (liveOf), in a tmux split beside Claude or a terminal window of its own; what to say */
export async function openLive($: Engine, view: 'activity' | 'fleet', where: 'split' | 'window'): Promise<string> {
  const name = view === 'activity' ? 'Activity' : 'Fleet'
  const key = splitKeyOf(view, feedSt.spendId)
  const split = where === 'split' && (await inTmux($))
  const open = split ? await viewPane($, key) : undefined
  if (open) {
    await focusPane($, open)
    return `${name} is already open in a tmux split`
  }
  const node = await nodeOf($)
  const home = await homeOf($)
  const failed = view === 'activity' ? ACTIVITY_WHERE : 'Could not open the fleet: run `node bin/fleet.ts` in a terminal'
  if (!node || !home) return failed
  const run = liveOf(view, '')
  const script = `${home}/.claude/pace-${view}.command`
  await $.fs.write(script, `#!/bin/sh\nprintf '\\033]0;Pace ${view}\\007'\nexec ${commandLine([node, `${$.plugin.root}/${run.bin}`, ...run.args])}\n`)
  await $.process.run(['chmod', '755', script])
  if (split) {
    const pane = await openMarked($, key, { direction: 'right', detached: true, size: view === 'activity' ? '55%' : '45%', beside: await $.env.get('TMUX_PANE'), run: script })
    if (pane !== null) return `${name} opened in a tmux split; q there closes it`
  }
  const r = await $.process.run(['open', '-a', feedSt.terminalApp, script])
  return r.exitCode === 0 ? `${name} opened in a terminal window; q closes it` : failed
}

/** Claude's own pace pane, saying `why` it opened there instead */
export async function openPane($: Engine, columns: number, why: string): Promise<string> {
  const now = await $.clock.now()
  await refreshShared($, now)
  const lines = paneLines(await snapshot($, now), now, paneLayout(Math.max(40, columns - 4), DEFAULT_PREFS))
  await $.ui.open({ id: PANE, title: 'Pace', rows: lines.length + 4, columns: 80, focus: true, closeOnEscape: true })
  if (feedSt.surface !== 'terminal') return 'Pace pane opened'
  return `${why}Pace pane opened${why ? ' here' : ''}`
}

/** /pace answers in a toast: no transcript row, so the model never reads it and the context stays as it was */
export function say($: Engine, text: string): {} {
  $.ui.toast(text)
  return {}
}
