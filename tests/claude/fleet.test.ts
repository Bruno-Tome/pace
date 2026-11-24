import { expect, test } from 'claude-code/testing'

import { world } from './world.ts'

const SCRIPT = '/home/u/.claude/pace-fleet.command'

test('/pace fleet in tmux opens bin/fleet.ts in a split beside Claude, as /pace split opens the charts', async ($, on) => {
  const { runs, files, toasts } = world(on, { TMUX: '/tmp/tmux-501/default,1,0', TMUX_PANE: '%3' })
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true } as any)
  await $.command.run({ command: 'pace', args: 'fleet' } as any)
  expect(files[SCRIPT]).toContain("bin/fleet.ts'")
  expect(files[SCRIPT]).not.toContain('--fleet')
  expect(runs.some(r => r[0] === 'tmux' && r[1] === 'split-window' && r.includes('%3') && r.at(-1) === SCRIPT)).toBe(true)
  expect(toasts).toContain('Fleet opened in a tmux split; q there closes it')
})