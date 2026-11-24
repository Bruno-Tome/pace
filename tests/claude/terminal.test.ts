import { expect, test } from 'claude-code/testing'

import { world } from './world.ts'

test('a terminal id from another tool is no surface: /pace opens Claude\'s own pane, and tmux is not asked', async ($, on) => {
  const { runs, toasts } = world(on, { HC_TERMINAL_ID: 't8' })
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
  await $.command.run({ command: 'pace', args: 'pane' } as any)
  await $.command.run({ command: 'pace', args: 'fleet' } as any)
  expect(runs.some(r => r[0] === 'tmux')).toBe(false)
  expect(toasts).toContain('Pace pane opened')
})

test('/pace band says the band is above the prompt, and hides it with /pace hide', async ($, on) => {
  const { toasts } = world(on)
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
  await $.command.run({ command: 'pace', args: 'band' } as any)
  expect(toasts).toContain('The band is above the prompt; /pace hide hides it')
})
