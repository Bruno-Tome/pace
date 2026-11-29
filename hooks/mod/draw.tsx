// What the mod draws: the band, the pane, the split, the plan and the onboarding
import { type ElementConstructor, type TextProps, type RenderElement, type EngineInterface as Engine, type RenderInput, read, update, atom } from 'claude-code'
import { type Seg, bandLines, fittedLayout, paneLayout, paneLines, type Feed, splitParts, type UiState, picked, press, pairWidth, planLines, sideBySide } from '../../core/view.ts'
import type { PaceAuto, PacePrefs } from '../../types'
import type { Snapshot } from '../../core/model.ts'
import { notchName, underway, planState, REVIEW_EVERY, CHECK_FAILS, QUIET_REVIEWS } from '../../core/api.ts'
import { ULTRA_TURNS, AUTO_TURNS } from '../../core/command.ts'
import { DEFAULT_PREFS } from './state.ts'
import { paceCommand, say } from './commands.ts'
import { AUTO_PANE, planIO, shownPlans, startAuto } from './runhost.ts'
import { setPrefs } from './samples.ts'
import { runhostSt } from './state.ts'

const prefsA = atom({ plugin: 'pace', key: 'prefs' } as const, DEFAULT_PREFS)
const splitUiA = atom({ plugin: 'pace', key: 'splitUi' } as const, {} as UiState)
const nowA = atom({ plugin: 'pace', key: 'now' } as const, 0)

export const toText = (T: ElementConstructor<TextProps>, segs: readonly Seg[]): RenderElement[] =>
  segs.map(s => (s.dim ? <T dimColor bold={s.bold}>{s.t}</T> : <T color={s.color} bold={s.bold}>{s.t}</T>))

/** What `/pace ultra preview` draws the band with where no ultra run is at work: a run in push */
export const PREVIEW_RUN: PaceAuto = {
  plan: 'preview', turns: 1, max: 1,
  ultra: {
    goal: 'preview', check: null, phase: 'work', sinceReview: 0, quietReviews: 0, checkFails: 0,
    models: { floor: 'sonnet', ceiling: 'opus' }, headroomStreak: 0,
    gear: { model: 'opus', effort: 'xhigh', subagents: 3, subagentModel: 'sonnet', fanout: true },
  },
}

export function drawBand($: Engine, e: RenderInput<'AbovePrompt'>, snap: Snapshot, now: number, preview = false): RenderElement {
  // A preview plays push over the band, unless an ultra run is at work to show for itself
  const working = (a: PaceAuto | null | undefined) => a?.ultra && !a.paused && a.heldUntil == null
  const s = preview && !working(snap.auto) ? { ...snap, auto: PREVIEW_RUN } : snap
  const els = $.ui.resolve(e)
  const { Box, Text } = els
  const Client = 'Client' in els ? els.Client : undefined
  const lines = bandLines(s, now, e.props.bodyColumns ?? 100)
  // Animated where the surface runs surface modules; drawn still elsewhere
  // An ultra run at work powers the animation up by its gear
  const a = s.auto
  const ultra = a?.ultra && working(a) ? (preview ? 'push' : notchName(a.ultra.gear)) : undefined
  if (Client) return <Client key="pace-band" module="../band-client.tsx" props={{ lines, ...(ultra ? { ultra } : {}) }} />
  return (
    <Box key="pace-band" flexDirection="column">
      {lines.map((segs, i) => <Text key={`pace-line-${i}`} wrap="truncate-end">{toText(Text, segs)}</Text>)}
    </Box>
  )
}

export function drawPane($: Engine, e: RenderInput<'Pane'>, s: Snapshot, prefs: PacePrefs, now: number): RenderElement {
  const { Box, Text } = $.ui.resolve(e)
  const cols = e.props.bodyColumns ?? 60
  const rows = e.props.scroll?.bodyRows
  const layout = e.props.placement === 'dock' && rows ? fittedLayout(s, now, cols, rows, prefs) : paneLayout(cols, prefs)
  const lines = paneLines(s, now, layout)
  return (
    <Box flexDirection="column">
      {lines.map((segs, i) => <Text key={`l-${i}`} wrap="truncate-end">{segs.length ? toText(Text, segs) : ' '}</Text>)}
    </Box>
  )
}

/** Rows of the split's command bar are led by what they hold, padded to line the buttons up */
export const BAR_LEAD = 6

/**
 * The split in a pane, on a surface that draws native buttons and fields: the window's command bar as buttons with
 * its keys as hotkeys, the plan picker as a list and a path field, the body under them for the pane to scroll
 */
export async function drawSplit($: Engine, e: RenderInput<'Pane'>, f: Feed, now: number): Promise<RenderElement> {
  const els = $.ui.resolve(e)
  if (!('Input' in els) || !('Select' in els)) return drawPane($, e, f, (await read($, prefsA)) ?? DEFAULT_PREFS, now)
  const { Box, Text, Button, Input, Select } = els
  const Svg = 'Svg' in els ? els.Svg : undefined
  const cols = e.props.bodyColumns ?? 100
  const ui = (await read($, splitUiA)) ?? {}
  const p = splitParts(f, now, cols, e.props.scroll?.bodyRows ?? 40, ui, !!Svg)
  const act = async (a: { ui: UiState; send?: string }) => {
    await update($, splitUiA, () => a.ui)
    if (a.send) say($, await paceCommand($, a.send, cols))
  }
  // In the monospace face: the desktop draws text proportional, and the charts and columns are laid out in cells
  const lines = (list: readonly Seg[][], key: string) =>
    list.map((segs, i) => {
      const pic = segs[0]?.svg
      if (pic && Svg) return <Svg key={`${key}-${i}`} source={pic.source} alt={pic.alt} height={pic.height} />
      return <Text key={`${key}-${i}`} mono wrap="truncate-end">{segs.length ? toText(Text, segs) : ' '}</Text>
    })
  const picker = (
    <Box key="pace-picker" flexDirection="row" flexWrap="wrap" columnGap={2}>
      <Text bold>{p.picking ?? ''}</Text>
      {p.known.length ? <Select key="pace-pick" options={p.known.map(value => ({ value }))} onSelect={v => act(picked(ui, v))} /> : null}
      <Input key="pace-path" placeholder="a plan file's path" submitLabel={ui.picking === 'plan' ? 'show' : 'start'} autoFocus onSubmit={v => act(picked(ui, v))} />
      <Button key="pace-cancel" label="cancel" onPress={() => act({ ui: {} })} />
    </Box>
  )
  const bar = p.bar.map(row => (
    <Box key={`pace-bar-${row.lead}`} flexDirection="row" flexWrap="wrap" columnGap={1}>
      <Text dimColor>{row.lead.padEnd(BAR_LEAD)}</Text>
      {row.buttons.length
        ? row.buttons.map(b => <Button key={`pace-${b.key}`} label={b.label} hotkey={b.key} {...(b.on || b.warn ? { variant: 'primary' as const } : {})} onPress={() => act(press(ui, b.key, f))} />)
        : <Text dimColor>nothing</Text>}
    </Box>
  ))
  return (
    <Box flexDirection="column">
      {lines(p.above, 'above')}
      {p.picking ? picker : bar}
      <Text> </Text>
      {lines(p.body, 'body')}
    </Box>
  )
}

/** The plan's timeline: its checklist from the file as it stands, animated where the surface runs surface modules */
export async function drawPlan($: Engine, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const els = $.ui.resolve(e)
  const { Box, Text } = els
  const Client = 'Client' in els ? els.Client : undefined
  const plans = await shownPlans($)
  const now = (await read($, nowA)) || (await $.clock.now())
  const cols = e.props.bodyColumns ?? 60
  const width = plans.length > 1 ? pairWidth(cols) : cols
  let done = 0
  // Every step: the engine scrolls a pane taller than its room, which beats folding steps away
  const drawn = await Promise.all(plans.map(async ({ plan, auto }) => {
    const steps = underway((await planState(planIO($), plan)).steps, auto != null && !auto.paused)
    done += steps.filter(s => s.state === 'done').length
    return planLines(steps, { plan, auto, cols: width, now, rows: Infinity })
  }))
  const lines = drawn.length > 1 ? sideBySide(drawn[0]!, drawn[1]!, width) : drawn[0]!
  if (Client) return <Client key="pace-plan" module="../plan-client.tsx" props={{ lines, done }} />
  return (
    <Box flexDirection="column">
      {lines.map((segs, i) => <Text key={`pace-plan-${i}`} wrap="truncate-end">{segs.length ? toText(Text, segs) : ' '}</Text>)}
    </Box>
  )
}

/** The onboarding pane: what auto mode does and what it costs, before it starts the first time */
export function drawOnboarding($: Engine, e: RenderInput<'Pane'>): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  const plan = runhostSt.pendingPlan?.plan ?? 'the plan'
  const u = runhostSt.pendingPlan?.ultra
  // A plan file says its own numbers; a Markdown plan has the defaults
  const policy = runhostSt.pendingPlan?.extra?.policy
  const every = policy?.reviewEvery ?? REVIEW_EVERY
  const fails = policy?.checkFailLimit ?? CHECK_FAILS
  const lines = u ? [
    `Ultra pace works toward the goal in ${plan} with no one at the keyboard: ${u.goal}`,
    `• Claude writes the steps, works them red first, reviews the plan every ${every} steps and revises it, logging each change`,
    u.check ? `• it stops once the goal's check passes: ${u.check}, run by pace as it is now` : '• with no Check: line, Claude verifies each Done when line against the code before it stops',
    `• it spends faster while a quota is under pace: a stronger model (up to ${u.models.ceiling}), more thinking, subagents in parallel; lighter (down to ${u.models.floor}) while one is over`,
    `• it holds while a quota is gassed out or the rate would gas one out, and stops after ${runhostSt.pendingPlan?.max ?? ULTRA_TURNS} turns, ${fails} failed checks or ${QUIET_REVIEWS} reviews in a row with nothing done`,
  ] : [
    `Auto mode works through ${plan} with no one at the keyboard:`,
    `• after each turn pace sends the next prompt, until Claude says PACE: DONE or BLOCKED, ends a turn waiting on you, or after ${runhostSt.pendingPlan?.max ?? AUTO_TURNS} turns`,
    "• it answers Claude's questions with the recommended option",
    '• it has Claude hand searches and routine edits to subagents on lighter models, and hands a heavy context off to a fresh one through .pace/handoff.md',
    '• it holds while the rate would get a quota gassed out, and while one is gassed out, until it resets',
    '• it turns on pace mode: a heavy context is compacted while its cache is warm, an idle cache kept warm, and the effort lowered a level while the rate would run a quota out',
  ]
  return (
    <Box flexDirection="column">
      {lines.map((l, i) => <Text key={`pace-auto-${i}`}>{l}</Text>)}
      <Text key="pace-auto-cost" color="warning" bold>{`It spends quota on its own while you are away. Watch the band; /pace ${u ? 'ultra' : 'auto'} off stops it.`}</Text>
      <Box key="pace-auto-buttons">
        <Button key="pace-auto-start" label="Start" hotkey="s" variant="primary" onPress={async () => {
          const p = runhostSt.pendingPlan
          runhostSt.pendingPlan = null
          await setPrefs($, x => ({ ...x, onboarded: true }))
          await $.ui.close({ id: AUTO_PANE })
          if (p) await startAuto($, p.plan, p.max, p.ultra, p.extra)
        }} />
        <Button key="pace-auto-cancel" label="Cancel" hotkey="c" onPress={async () => {
          runhostSt.pendingPlan = null
          await $.ui.close({ id: AUTO_PANE })
        }} />
      </Box>
    </Box>
  )
}
