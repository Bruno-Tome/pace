// core/view.ts is split by view: band, fleet, activity and plan each their own module under core/view/, behind a registry, and
// none of them over 600 lines. Run by Node: `node --test testing/view-split.node-test.ts`.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from './node.ts'

const ROOT = join(import.meta.dirname, '..')
const lines = (file: string) => readFileSync(join(ROOT, file), 'utf8').split('\n').length - 1

describe('core/view is split by view', () => {
  for (const view of ['band', 'fleet', 'activity', 'plan', 'pane', 'screen', 'shared', 'registry']) {
    test(`core/view/${view}.ts exists and stays under 600 lines`, () => {
      const file = `core/view/${view}.ts`
      expect(existsSync(join(ROOT, file))).toBe(true)
      expect(lines(file)).toBeLessThan(600)
    })
  }

  test('core/view.ts only re-exports, under 600 lines', () => {
    expect(lines('core/view.ts')).toBeLessThan(600)
    expect(readFileSync(join(ROOT, 'core/view.ts'), 'utf8')).not.toMatch(/^(export )?(function|const) /m)
  })
})
