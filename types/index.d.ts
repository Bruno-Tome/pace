/**
 * One quota's reading: percent used 0–100, when its window resets (ms), the model's name for a model's own week, and
 * `estimated` when a host inferred it from its spend rather than being told it (pi)
 */
export type PaceReading = { percent: number; resetsAt?: number; name?: string; estimated?: true }
/** The readings taken at one moment (ms), by quota key: `five_hour`, `seven_day`, `seven_day_<model>` */
export type PaceSample = { at: number; quotas: Record<string, PaceReading> }

/** Dollars one session (`id`, its own) spent in the minute from `t` (ms), or with `h` in the hour from it, on model `m` where known */
export type PaceSpend = { t: number; id: string; usd: number; h?: true; m?: string }

/** How long the prompt cache stays warm after a reply */
export type PaceCacheTtl = '5m' | '1h'
/** The main thread's last reply: when it landed (ms), the context it left in tokens, the window, the cache's TTL */
export type PaceCacheInfo = { at: number; tokens: number; window: number; ttl: PaceCacheTtl }

/** Warm mode: off, compact the conversation, or ping the cache through a fork, before an idle cache lapses */
export type PaceWarmMode = 'off' | 'compact' | 'ping'

/**
 * Auto mode's run: the plan file, the turns taken and allowed; `neverAnswer`: the topics the plan's `Never auto-answer:` line
 * named at the start, beside the ones pace never answers (merging, secrets, credentials, protected files); while it holds or waits, until when and why; and the
 * turns in a row that made no progress; `burst`: never hold for pacing, only for a quota gassed out; `ignore`: the models
 * whose own weeks (a family such as `fable`, or an id, in lower case) the run leaves out of its decisions, which the band still shows
 */
export type PaceAuto = { plan: string; turns: number; max: number; neverAnswer?: string[]; heldUntil?: number; waitingUntil?: number; why?: string; paused?: boolean; stalls?: number; burst?: true; ignore?: string[]; ultra?: PaceUltra; gears?: PaceGears; run?: PaceRun }

/**
 * Ultra pace's gears on a host other than Claude Code (pi, an ACP agent), where `/pace ultra` works through a plan as
 * auto mode does and shifts gear each turn: the user's bounds, model and thinking, the gear now, and the headroom's
 * streak (core/pacing/throttle.ts, core/pacing/gears.ts)
 */
export type PaceGears = { floor: string; ceiling: string; model: string; effort: string; gear: PaceGear; streak: number }

/** How hard ultra pace drives: the main thread's model and effort, how many subagents on which model, fan-out on */
export type PaceGear = {
  model: string
  /** Claude's effort, or the thinking level another host offers (pi's `minimal`, an ACP agent's) */
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | (string & {})
  subagents: number
  subagentModel: string
  fanout: boolean
}

/**
 * Ultra pace on top of an auto mode run: a goal instead of a checklist, worked until `check` passes (or, with no
 * check, until the goal is verified). `sinceReview`: work turns since the last review; `quietReviews`: reviews in a
 * row with no new tick; `checkFails`: failed checks in a row; `models`: the user's bounds on the gear's model;
 * `headroomStreak`: decisions in a row the headroom has pointed away from the gear; `fanout`: subagents out on
 * `(parallel)` steps, and those that reported; `due`: a review owed while auto mode holds or waits, with the check's output when it failed
 */
export type PaceUltra = {
  goal: string
  check: string | null
  /** The subagent types the goal's `Reviewers:` line named at the start: quality gates, left out of the gear's subagent count */
  reviewers?: string[]
  /** Who ends the run: pace, on a pass of the goal's Check once the last step is ticked (the default), or the model, by claiming the goal with `pace_goal` */
  finish?: 'pace' | 'model'
  /** Minutes the check may run, from the plan's `Check timeout:` line as captured at the start; absent: ten */
  checkTimeout?: number
  phase: 'plan' | 'work' | 'fanout' | 'integrate' | 'review' | 'verify'
  sinceReview: number
  quietReviews: number
  checkFails: number
  models: { floor: string; ceiling: string }
  gear: PaceGear
  headroomStreak: number
  fanout?: { agentIds: string[]; steps: string[]; reported?: string[] }
  due?: { reason: string; tail?: string }
}

/**
 * What is shown (the band above the prompt, the status-line entry), warm mode, on pace mode (keeps a long-running
 * session's context and cache in shape), auto mode's run and whether its onboarding was accepted
 */
export type PacePrefs = { band: boolean; line: boolean; warm?: PaceWarmMode; onPace?: boolean; auto?: PaceAuto | null; onboarded?: boolean }

/** A quota against the clock; `gassedOut` is spent until it resets */
export type PaceStatus = 'early' | 'under' | 'onPace' | 'over' | 'gassedOut'

/** The prompting rate against a quota: `burst` runs it out early if it keeps up; `fast` does and it is over pace */
export type PaceRateLevel = 'idle' | 'ok' | 'brisk' | 'burst' | 'fast'

/** One quota as `$.pace.snapshot()` reports it */
export type PaceQuota = {
  key: string
  /** `5-hour window`, `Week · Fable` */
  name: string
  /** Percent used, 0–100; null without a reading */
  percent: number | null
  /** Null where the reading cannot be set against the clock (stale, no reset time) */
  status: PaceStatus | null
  resetsAt: number | null
  /** When it runs out at its average rate, if before the reset */
  runOutAt: number | null
  rate: {
    level: PaceRateLevel
    promptsPerHour: number
    /** Dollars an hour every local session spends, once the shared spend prices this quota */
    usdPerHour: number | null
    usdBudgetPerHour: number | null
    /** Points of this quota an hour at the current rate, and the points an hour that land it at 100% on reset */
    percentPerHour: number | null
    percentBudgetPerHour: number | null
    /** Percent used at the reset if the rate keeps up, past 100 where it runs out first */
    percentAtReset: number | null
    /** Percent of the quota one prompt costs */
    costPerPrompt: number | null
    /** Seconds until it runs out at the current rate */
    emptyIn: number | null
  }
}

/** Everything pace knows at one moment: what the band, the pane and the window draw */
export type PaceSnapshot = {
  at: number
  /** The 5-hour window first, then the weeks */
  quotas: PaceQuota[]
  /** The prompt cache, null before a reply and after /clear or a compaction */
  cache: {
    tokens: number
    window: number
    ttl: PaceCacheTtl
    secondsLeft: number
    /** The next prompt's context in input-token equivalents, warm and cold, and in dollars once priced */
    nextWarm: number
    nextCold: number
    nextWarmUsd: number | null
    nextColdUsd: number | null
  } | null
  spend: { usdPerHour: number; sessions: number; usdPerPrompt: number | null }
  /** A quota is spent: prompts fail until it resets */
  gassedOut: boolean
  /** On pace mode, and auto mode's run while one is going */
  modes: { onPace: boolean; auto: PaceAuto | null }
  /** What would cut token usage now, most urgent first */
  advice: { level: 'urgent' | 'warn' | 'info'; text: string }[]
}

/** `$.pace`: pace's data for other plugins, read-only */
export type Pace = {
  snapshot: () => Promise<PaceSnapshot>
}

declare module 'claude-code' {
  interface EngineInterface {
    pace: Pace
  }
  interface PluginState {
    pace: {
      samples: PaceSample[]
      /** Prompt submission times (ms) from every local session, the last day */
      prompts: number[]
      /** The same prompts by the model they went to, where it was known */
      modelPrompts: Record<string, number[]>
      prefs: PacePrefs
      /** Until when `/pace ultra preview` plays push on the band (ms); 0 when it does not */
      preview: number
      /** The last reply's context, null before one and after /clear or a compaction */
      cache: PaceCacheInfo | null
      /** The last replies' dollars per input-token equivalent, which price the next prompt */
      prices: number[]
      /** What every local session spent, shared through the store */
      spend: PaceSpend[]
      /** The cache TTL a model switch last reported */
      ttl: PaceCacheTtl
      /** The model the session runs on, empty until it is known: it picks which weeks the band shows */
      model: string
      /** The minute clock the drawings read, so elapsed time moves without a new sample */
      now: number
      /**
       * What the split's buttons chose in a pane on the desktop: the 1-based quota drawn alone, what a plan is being
       * picked for, the path typed for it, the rows scrolled past; empty at first
       */
      splitUi: { focus?: number | undefined; picking?: 'auto' | 'ultra' | 'plan'; typing?: string; scroll?: number }
    }
  }
}

/** How a run of a Check ended: it passed, failed, outlasted its limit, or could not start */
export type PaceCheckResult = 'pass' | 'fail' | 'timeout' | 'unstarted'

/** The last run of a Check, with the plan as it stood when the run started (core/checks.ts, ADR 0028); `output` is the output's tail, or why it could not start */
export type PaceCheckRun = { result: PaceCheckResult; revision: number; ticks: number; attempt: number; at: number; output: string }

/** A Check's state in a run: its last run, the one under way, the runs so far and how many in a row ended as the last did */
export type PaceCheckState = { last: PaceCheckRun | null; running: { startedAt: number; revision: number; ticks: number; probe?: true } | null; runs: number; streak: number }

/**
 * What the plan file's policy (its `run` block) leaves for the run to read as it goes, captured at the start like the checks: how many steps between reviews, how many fails in a row park the run, what
 * subagents may do, the bounds on effort, and the git policy the prompts state. `overrides`: what the command that started the run changed of the plan's policy, in words, for the log
 */
export type PacePolicy = {
  reviewEvery: number
  checkFailLimit: number
  subagents: { allowed: boolean; max: number; model: string | null }
  effort: { floor: string; ceiling: string }
  git: { commit: 'none' | 'per-step' | 'per-group'; push: 'never' | 'branch'; merge?: { into: string } }
  overrides?: string[]
}

/** A Check as data, as the plan file says it (core/checks.ts's `Check`, ADR 0028) and as a run carries it, captured at the start */
export type PaceCheckData = {
  id: string
  command: { argv: string[] } | { shell: string }
  cwd: string | null
  timeoutMinutes: number
  env: string[]
  pass: { exit: number; contains: string | null }
  gate: 'goal' | 'step' | 'none'
  when: 'last-step' | 'each-step' | 'review' | 'manual'
  retries: number
}

/** Who started a turn: pace's own prompt, the user, or neither (a task's answer, a schedule) */
export type PaceTurnOwner = 'pace' | 'user' | 'other'

/**
 * The run's state (core/run.ts, ADR 0027), as stored in a session's prefs under `PaceAuto.run`: the mode and its phase, the turn under way and who
 * started it, the one wait, a block, the Check under way, reviews owed, the prompts sent and the stalls. Additive: a run stored without it is
 * driven by the markers
 */
export type PaceRun = {
  v: 1
  mode: 'auto' | 'ultra'
  /** Ultra pace's part of the run: the goal, its Check, the phase, the gear and the fan-out */
  ultra?: PaceUltra
  plan: string
  /** idle: no run; running; waiting (a wait set, work running, or turns that made no progress); held (a quota, until a timer); parked (on a block); paused (an interrupt or the cap); done */
  phase: 'idle' | 'running' | 'waiting' | 'held' | 'parked' | 'paused' | 'done'
  /** Prompts pace has sent, and the most it may */
  turns: number
  max: number
  /** The turn under way, who started it, the pace calls it made and whether any of them (or a file) moved the plan */
  turn: { owner: PaceTurnOwner; calls: number; progressed: boolean; ticked?: true } | null
  /** Whether the last turn pace started ticked a step, and the parallel steps still ahead then */
  ticked: boolean
  parallel?: string[]
  /** The step the run is at when it goes to the fleet: its title, its id in the plan file, the template it is started as, the check of the plan that says it is done (`verify`), and where it stands: asked of the fleet, answered with the task it went as (`task`), that task back and its check running (`verifying`), or the check that did not pass (`verified`) */
  fleet?: { step: string; id: string; use: string; verify?: string; asked?: true; answered?: true; task?: string; verifying?: true; verified?: 'fail' | 'timeout' | 'unstarted' }
  /** The session's model and effort as last seen, which the gear ranges within */
  model?: string
  effort?: PaceGear['effort']
  /** The goal reached while a turn was under way: the closing report goes once that turn has ended */
  closing?: true
  /** The goal claimed with no Check: the next prompt verifies it */
  verify?: true
  /** A prompt sent whose turn has not started: at most one is in flight */
  sent: boolean
  last?: { prompt: string; clear?: true }
  stalls: number
  /** `at`: when it was set (ms), which a reload counts each item's maximum from */
  wait: { id: string; items: PaceWaitItem[]; any: boolean; cleared: Record<number, string>; at: number } | null
  waitSeq: number
  /** What cleared a wait, to say in the next prompt */
  wake: string[] | null
  block: { task: string; why: string } | null
  /** The Check under way, on the plan's revision it started on; `probe`: the model asked for it (`pace_check`), so its end only wakes the session */
  check: { revision: number; probe?: true } | null
  /** Each Check's state by id (ADR 0028); absent before any Check ran */
  checks?: Record<string, PaceCheckState>
  /** The plan file's checks as data, captured at the start (an edit of the plan changes nothing of what this run runs) */
  planChecks?: PaceCheckData[]
  /** The plan file's policy as the run reads it as it goes, captured at the start; where it says nothing the defaults stand */
  policy?: PacePolicy
  /** The plan's revision and ticks as the run last saw them, for a check that starts where no event carries them (a review) */
  seen?: { revision: number; ticks: number }
  reviews: number
  /** Why a review is owed, and what the Check said when it failed */
  due?: { reason: string; tail?: string }
  /** The steps ticked, of how many the plan has, and the first not ticked */
  done: number
  total?: number
  step?: string
  hold?: { until: number; why: string }
  /** While waiting on turns that made no progress (or a lifted older run): when the wait is looked at again */
  until?: number
  why?: string
  burst?: true
  ignore?: string[]
  neverAnswer?: string[]
}


/** What a run can wait on (core/run/waits.ts): each kind with its typed fields and a maximum in seconds, after which it is given up */
export type PaceWaitItem =
  | { kind: 'process'; pid: number; max: number }
  | { kind: 'pr'; pr: number; repo?: string; max: number }
  | { kind: 'file'; path: string; max: number }
  | { kind: 'time'; max: number }
  | { kind: 'task'; task: string; max: number }
  | { kind: 'subagent'; agent: string; max: number }
  | { kind: 'shell'; shell: string; max: number }
  | { kind: 'check'; check?: string; max: number }
  | { kind: 'message'; from?: string; max: number }
  | { kind: 'delegated'; task: string; max: number }
  | { kind: 'agent'; agent: string; max: number }
  | { kind: 'spawn'; spawn: string; max: number }

/** The plan section the window's feed carries: the plan's title and goal, and its last revisions, newest first. */
export type PacePlanSection = { title: string; goal: string; revisions: { at: string; by: string; text: string }[] }
