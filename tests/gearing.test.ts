import { describe, expect, test } from 'claude-code/testing'

import type { PaceGear } from '../types'
import type { Bounds } from '../core/pacing/gears.ts'
import { gearFor, isReviewer, mainModelFor, requestModel, spawnAllowed, subagentModelFor } from '../core/pacing/gearing.ts'

describe('the gear', () => {
  // The user runs opus at high effort and lets ultra pace range from sonnet to opus
  const BOUNDS: Bounds = { floor: 'sonnet', ceiling: 'opus', model: 'opus', effort: 'high' }
  const PUSH: PaceGear = { model: 'opus', effort: 'xhigh', subagents: 3, subagentModel: 'sonnet', fanout: true }
  const CRUISE: PaceGear = { model: 'opus', effort: 'high', subagents: 2, subagentModel: 'sonnet', fanout: false }
  const EASE: PaceGear = { model: 'sonnet', effort: 'medium', subagents: 1, subagentModel: 'haiku', fanout: false }

  test('room to push drives harder only after it held for two decisions', () => {
    expect(gearFor('push', BOUNDS, { gear: CRUISE, streak: 0, cold: true })).toEqual({ gear: CRUISE, streak: 1 })
    expect(gearFor('push', BOUNDS, { gear: CRUISE, streak: 1, cold: true })).toEqual({ gear: PUSH, streak: 0 })
  })

  test('it climbs one notch at a time', () => {
    expect(gearFor('push', BOUNDS, { gear: EASE, streak: 1, cold: true })).toEqual({ gear: CRUISE, streak: 0 })
  })

  test('less room drops the gear at once: the floor model, an effort lighter, one subagent on haiku', () => {
    expect(gearFor('ease', BOUNDS, { gear: PUSH, streak: 0, cold: true })).toEqual({ gear: EASE, streak: 0 })
    expect(gearFor('cruise', BOUNDS, { gear: PUSH, streak: 1, cold: true })).toEqual({ gear: CRUISE, streak: 0 })
  })

  test('room that does not hold starts the count again', () => {
    expect(gearFor('cruise', BOUNDS, { gear: CRUISE, streak: 1, cold: true })).toEqual({ gear: CRUISE, streak: 0 })
  })

  test('the main model waits for a cold cache: until then only effort and subagents move', () => {
    expect(gearFor('ease', BOUNDS, { gear: PUSH, streak: 0, cold: false }).gear).toEqual({ ...EASE, model: 'opus' })
    // Once cold, the held gear takes its own model
    expect(gearFor('ease', BOUNDS, { gear: { ...EASE, model: 'opus' }, streak: 0, cold: true }).gear).toEqual(EASE)
  })

  test('a hold leaves the gear as it is: auto mode already holds', () => {
    expect(gearFor('hold', BOUNDS, { gear: PUSH, streak: 1, cold: true })).toEqual({ gear: PUSH, streak: 0 })
  })

  test('easing from the lightest effort stays at it', () => {
    expect(gearFor('ease', { ...BOUNDS, effort: 'low' }, { gear: CRUISE, streak: 0, cold: true }).gear.effort).toBe('low')
  })
})

describe('applying the gear', () => {
  const EASE: PaceGear = { model: 'sonnet', effort: 'medium', subagents: 1, subagentModel: 'haiku', fanout: false }

  test('a subagent runs on the gear\'s model when the caller names none or a heavier one, its own when lighter', () => {
    expect(subagentModelFor(EASE, undefined)).toBe('haiku')
    expect(subagentModelFor(EASE, 'opus')).toBe('haiku')
    expect(subagentModelFor({ ...EASE, subagentModel: 'sonnet' }, 'claude-haiku-5-5')).toBe('claude-haiku-5-5')
    // A model pace does not rank is left as the caller named it
    expect(subagentModelFor(EASE, 'custom-model')).toBe('custom-model')
  })

  test('spawns go through up to the gear\'s count running at once', () => {
    expect(spawnAllowed(EASE, 0)).toBe(true)
    expect(spawnAllowed(EASE, 1)).toBe(false)
  })

  test('the main thread switches to the gear\'s model only on a cold cache, and keeps it after', () => {
    expect(mainModelFor(EASE, null, false)).toBeNull()
    expect(mainModelFor(EASE, null, true)).toBe('sonnet')
    expect(mainModelFor({ ...EASE, model: 'opus' }, 'sonnet', false)).toBe('sonnet')
  })

  test('a request keeps its own model where the gear names the same family: a version is never traded for an alias', () => {
    expect(requestModel('sonnet', 'claude-opus-5-5')).toBe('sonnet')
    expect(requestModel('opus', 'claude-opus-5-5')).toBe('claude-opus-5-5')
    expect(requestModel(null, 'claude-opus-5-5')).toBe('claude-opus-5-5')
  })
})

describe('quality gates keep their reviewers', () => {
  // At the ease gear (1 subagent on haiku) the run spawned no subagent and ran code and security reviews inline: a
  // reviewer a goal names is not a worker, so the gear neither counts nor lowers it
  const NAMED = ['code-reviewer', 'security-review']

  test('a subagent type the goal names is a reviewer, in any case', () => {
    expect(isReviewer('code-reviewer', NAMED)).toBe(true)
    expect(isReviewer('security-review', NAMED)).toBe(true)
    expect(isReviewer('Code-Reviewer', NAMED)).toBe(true)
  })

  test('a plugin\'s agent is a reviewer by its short name', () => {
    expect(isReviewer('pr-review-toolkit:code-reviewer', NAMED)).toBe(true)
    expect(isReviewer('plugin:security-review', NAMED)).toBe(true)
    // A longer name that only ends the same way is another agent
    expect(isReviewer('my-code-reviewer', NAMED)).toBe(false)
    expect(isReviewer('x:my-code-reviewer', NAMED)).toBe(false)
  })

  test('any other type, none named and nothing asked are not', () => {
    expect(isReviewer('general-purpose', NAMED)).toBe(false)
    expect(isReviewer('Explore', NAMED)).toBe(false)
    expect(isReviewer('code-reviewer', undefined)).toBe(false)
    expect(isReviewer('code-reviewer', [])).toBe(false)
    expect(isReviewer(undefined, NAMED)).toBe(false)
    expect(isReviewer('', NAMED)).toBe(false)
  })

  test('a plugin\'s name the goal gives in full matches itself', () => {
    expect(isReviewer('pr-review-toolkit:code-reviewer', ['pr-review-toolkit:code-reviewer'])).toBe(true)
    expect(isReviewer('other:code-reviewer', ['pr-review-toolkit:code-reviewer'])).toBe(false)
  })
})
