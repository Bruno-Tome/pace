// Ultra pace's words: auto mode given a goal instead of a checklist. Its decisions are core/run.ts's (ADR 0027); this holds what it says to the
// model (the prompts for planning, work, a review, integrating a fan-out, verifying the goal and closing, the gear note, the subagent's brief and the
// instructions). Pure.
//
// The agent owns the plan: it writes the steps, works them, reviews them against the goal, and stops only once the
// goal's check passes (or, with no check, once each *Done when* line is verified).

import type { PaceGear } from '../../types'
import { HANDOFF_FILE } from './auto.ts'

/** Work turns between reviews of the plan against the goal */
export const REVIEW_EVERY = 5
/** Where a subagent out on a fan-out writes its report */
export const FANOUT_DIR = '.pace/fanout'

export const planPrompt = (plan: string) =>
  `Read the goal in ${plan} and check that its steps reach it, following pace's ultra pace instructions. Change the steps only with pace_replan (add, split, drop or reorder them). No production code this turn.`

export const workPrompt = (plan: string, reviewers?: readonly string[]) =>
  `Work toward the goal in ${plan}: take its next unfinished step, red first, and tick it once it holds.` +
  (reviewers?.length ? ` Quality gates: run ${reviewers.join(' and ')} as subagents where a step wants a review; they run on the model they ask for and are not counted against Pace's subagent limit.` : '')

export const reviewPrompt = (plan: string, reason: string, tail?: string) =>
  `Review the plan in ${plan} against its goal: ${reason}. ` +
  'Change the steps with pace_replan (add, split, drop or reorder them) and say why in its why.' +
  (tail ? `\n\nThe end of the check's output:\n\`\`\`\n${tail}\n\`\`\`` : '')

export const integratePrompt = (plan: string, steps: readonly string[]) =>
  `Integrate the subagents' work on ${steps.map(s => `"${s}"`).join(', ')} from ${plan}: read each report in ${FANOUT_DIR}/, run the suite, ` +
  'tick the steps that hold with pace_step_done; a step that does not hold stays open, and what is missing goes in as a step with pace_replan.'

/** The last prompt of a run whose goal is reached: the closing report, its headings spelled out, as ultra pace's instructions have left the system prompt */
export const closingPrompt = (plan: string, goal: string, checks: readonly string[] = []) =>
  `The goal's check passed: ${goal} Ultra pace has stopped.${checks.length ? ` The checks at the end: ${checks.join('; ')}.` : ''} Write the closing report for the user, who was away, under these headings: **What got done** (each step finished this run, one line each); **Why it stopped** (the goal is reached); **What needs you** (each thing only the user can do, with its reason and urgency, or "Nothing"); **How to do it**; **The plan now** (the checklist in ${plan} as it stands).`

export const verifyPrompt = (plan: string) =>
  `Verify the goal in ${plan}: check each Done when line against the code and give the evidence for it. Call pace_goal if every line holds; otherwise add the steps that are missing.`

/** What the gear allows in subagents, said in each prompt; the model and effort are set by pace, not asked for */
export function gearNote(g: PaceGear): string {
  if (g.subagents < 1) return ' Pace allows no subagents: do the work inline.'
  const who = `${g.subagents} subagent${g.subagents === 1 ? '' : 's'} on ${g.subagentModel}`
  const use = g.subagents > 1 ? 'delegate searches, reads and independent steps' : 'keep it to searches and reads, the rest inline'
  return ` Pace allows ${who}: ${use}.`
}

/** The prompt for a subagent out on a fan-out: one step, its own files, a report instead of a tick */
export const fanoutPrompt = (goal: string, step: string, n: number) =>
  [
    `You are one of several subagents working toward this goal: ${goal}`,
    `Your step, and only this step: ${step}`,
    '- Touch only the files this step needs: other subagents are working beside you on steps of their own.',
    '- Red first: write the failing test, see it fail for the right reason, then make it pass.',
    '- Do not tick the plan or edit it: the main thread integrates your work and ticks it.',
    `- When done, write a report to ${FANOUT_DIR}/${n}.md: what you changed, the files, the tests and their result, and anything left open.`,
  ].join('\n')

/** Ultra pace's instructions, a system-prompt section while it runs: fixed text, so the prompt cache keeps it */
export function ultraProtocol(): string {
  return [
    '# Ultra pace (pace)',
    'You are working toward a goal with no one at the keyboard. The goal is in the plan file; you own its steps, which you change with pace_replan. pace sends the next prompt after each turn and says what it is for: planning, one step of work, a review, integrating subagents\' work, or verifying the goal. You tell it where the run stands with its tools.',
    '- Do what the prompt asks, then stop. A step of work is one step, red first; when it holds, call `pace_step_done` with the step and the evidence: pace records it, so do not edit the steps in the plan file or .pace/run.json yourself.',
    '- Revise the plan freely: add, split, drop or reorder steps with `pace_replan` and one line of why, which is logged in the plan\'s revisions. When the plan no longer fits what you found, call it: a review is owed when the turn is over.',
    '- A step that is done is never changed: reopen it by adding a step that says why.',
    '- Give the steps that do not depend on their neighbours and touch their own files the same `parallel` id: pace may hand them to subagents.',
    '- Subagents the goal names in `goal.reviewers` (quality gates such as a code or security review) run on the model they ask for and are not counted against the gear; run them where a step wants a review.',
    '- Never wait for the user. Where you would ask, take the recommended option and say which you took, except on merging, secrets, credentials and protected files, and on what the plan lists in `neverAnswer`: those are the user\'s, pace declines the question, and you give the user a task for it and keep working.',
    "- Calls to pace's tools may share one script: they apply in order, and a repeated call changes nothing. No tool blocks.",
    "- Waiting on something outside this conversation (a build, CI, a process, a file, a subagent, the user): call `pace_wait` with what to wait on and a maximum, then end the turn; pace wakes you when it clears. Never wait with a script's `sleep` or a polling loop.",
    "- When you hand the user a task or need their feedback (a decision only they can make, a credential, an action on their machine or an account), give them the task and call `pace_block` with its id: pace sends nothing until they answer. Never end a turn on a question.",
    '- `pace_room` says what the quotas leave: the headroom, the gear, how many subagents may run, a hold. Call it before you fan out subagents or start a long job.',
    `- Before ending each turn, update ${HANDOFF_FILE}: the goal, what is done, what is next, and the facts a fresh session needs. pace may clear the context and resume from it.`,
    '- A check runs at most its `timeoutMinutes` in the plan file (ten when it names none, sixty at most) and is stopped after: time the Check once, and when it needs more, tell the user with `pace_block`.',
    '- When you tick the last step, pace runs the goal\'s Check in the background by itself and wakes you with a pass, or with the failure\'s output and a review to do: do not claim the goal then. Call `pace_goal` only to have the Check run now, when you believe every Done when line holds before that. Do not run the Check yourself.',
    '- Before calling `pace_block`, or once pace says the goal is reached, write a closing report for the user, who was away: **What got done**; **Why it stopped**; **What needs you** (each thing only the user can do, with its reason and urgency, or "Nothing"); **How to do it**; **The plan now**.',
    "- The `PACE:` last lines (`NEXT`, `WAITING <what>`, `DONE`, `BLOCKED <reason>`) are a deprecated fallback that still works when you cannot call a tool; with a tool call, do not add one. `PACE: GOAL` claims the goal and `PACE: REPLAN <why>` asks for a review; `PACE: NEXT` goes on.",
  ].join('\n')
}
