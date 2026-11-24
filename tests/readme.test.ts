import { describe, expect, test } from 'claude-code/testing'

import { render, slugOf, validate, type Doc } from '../core/readme.ts'

/** A small document with one of every block, a nested section and a table of contents */
const DOC: Doc = {
  title: 'demo',
  blocks: [
    { type: 'paragraph', text: '**A tool.** It does a thing,\nand wraps its lines.' },
    { type: 'code', text: 'plain block' },
  ],
  sections: [
    { id: 'contents', title: 'Contents', blocks: [{ type: 'toc' }] },
    {
      id: 'quick-start', title: 'Quick start',
      blocks: [
        { type: 'code', lang: 'sh', text: 'npm install\nnpm test' },
        { type: 'list', items: ['`/demo` opens it.', 'A long item that wraps\nonto a second line.'] },
        { type: 'list', ordered: true, items: ['first', 'second'] },
      ],
      sections: [
        {
          id: 'where', title: 'Where it runs',
          blocks: [
            { type: 'table', columns: ['Feature', 'Needs'], rows: [['The band', 'Anywhere'], ['`/demo window`', 'macOS']] },
            { type: 'link', text: 'The docs', href: 'https://example.com/docs' },
          ],
        },
      ],
    },
    { id: 'license', title: 'License', blocks: [{ type: 'paragraph', text: 'MIT.' }] },
  ],
}

const EXPECTED = [
  '# demo',
  '',
  '**A tool.** It does a thing,',
  'and wraps its lines.',
  '',
  '```',
  'plain block',
  '```',
  '',
  '## Contents',
  '',
  '- [Quick start](#quick-start)',
  '- [License](#license)',
  '',
  '## Quick start',
  '',
  '```sh',
  'npm install',
  'npm test',
  '```',
  '',
  '- `/demo` opens it.',
  '- A long item that wraps',
  '  onto a second line.',
  '',
  '1. first',
  '2. second',
  '',
  '### Where it runs',
  '',
  '| Feature | Needs |',
  '| --- | --- |',
  '| The band | Anywhere |',
  '| `/demo window` | macOS |',
  '',
  '[The docs](https://example.com/docs)',
  '',
  '## License',
  '',
  'MIT.',
  '',
].join('\n')

describe('rendering a README document', () => {
  test('a document renders to the exact Markdown: title, blocks, sections by depth, a table of contents of the sections after it', () => {
    expect(render(DOC)).toBe(EXPECTED)
  })

  test('a wrapped item continues under its text: two spaces under a bullet, three under a number', () => {
    const doc: Doc = { title: 't', sections: [{ id: 'a', title: 'A', blocks: [{ type: 'list', items: ['a\nb'] }, { type: 'list', ordered: true, items: ['c\nd'] }] }] }
    expect(render(doc)).toContain('- a\n  b\n\n1. c\n   d\n')
  })

  test('a generated notice is the first line', () => {
    expect(render({ ...DOC, generated: 'generated from README.json: do not edit' }).startsWith('<!-- generated from README.json: do not edit -->\n\n# demo\n')).toBe(true)
  })

  test('a code block holding a fence is fenced with more backticks', () => {
    const doc: Doc = { title: 't', sections: [{ id: 'a', title: 'A', blocks: [{ type: 'code', lang: 'md', text: '```sh\nx\n```' }] }] }
    expect(render(doc)).toContain('````md\n```sh\nx\n```\n````')
  })

  test('a heading becomes the anchor GitHub gives it', () => {
    expect(slugOf('Codex, pi, ACP and tmux')).toBe('codex-pi-acp-and-tmux')
    expect(slugOf('Where the numbers come from')).toBe('where-the-numbers-come-from')
    expect(slugOf("The plan's timeline")).toBe('the-plans-timeline')
    expect(slugOf('Statuses and rates')).toBe('statuses-and-rates')
  })
})

describe('validating a README document', () => {
  test('a good document has no problems', () => {
    expect(validate(DOC)).toEqual([])
  })

  test('a table row of the wrong width is named by its path', () => {
    const bad = structuredClone(DOC)
    ;(bad.sections![1]!.sections![0]!.blocks[0] as { rows: string[][] }).rows[1] = ['only one']
    expect(validate(bad)).toEqual(['sections[1].sections[0].blocks[0].rows[1]: has 1 cell, the table has 2 columns'])
  })

  test('a duplicate section id names both places', () => {
    const bad = structuredClone(DOC)
    bad.sections![2]!.id = 'quick-start'
    expect(validate(bad)).toEqual(['sections[2].id: "quick-start" is already the id of sections[1]'])
    const nested = structuredClone(DOC)
    nested.sections![1]!.sections![0]!.id = 'license'
    expect(validate(nested)).toEqual(['sections[2].id: "license" is already the id of sections[1].sections[0]'])
  })

  test('what is not a document, a section or a block says where and why', () => {
    expect(validate(null)).toEqual(['document: must be an object'])
    expect(validate({ sections: [] })).toEqual(['title: must be a non-empty string'])
    expect(validate({ title: 't', sections: [{ id: 'A b', title: '', blocks: [{ type: 'nope' }] }] })).toEqual([
      'sections[0].id: "A b" must be lower case letters, digits and hyphens',
      'sections[0].title: must be a non-empty string',
      'sections[0].blocks[0].type: "nope" is not one of paragraph, list, code, table, link, toc',
    ])
    expect(validate({ title: 't', sections: [{ id: 'a', title: 'A', blocks: [{ type: 'paragraph' }, { type: 'list', items: [] }, { type: 'link', text: 'x' }, { type: 'table', columns: [], rows: [] }] }] })).toEqual([
      'sections[0].blocks[0].text: must be a non-empty string',
      'sections[0].blocks[1].items: must be a non-empty list of non-empty strings',
      'sections[0].blocks[2].href: must be a non-empty string',
      'sections[0].blocks[3].columns: must be a non-empty list of non-empty strings',
    ])
  })

  test('sections nest at most three deep (## ### ####)', () => {
    const deep = { title: 't', sections: [{ id: 'a', title: 'A', blocks: [], sections: [{ id: 'b', title: 'B', blocks: [], sections: [{ id: 'c', title: 'C', blocks: [], sections: [{ id: 'd', title: 'D', blocks: [] }] }] }] }] }
    expect(validate(deep)).toEqual(['sections[0].sections[0].sections[0].sections: sections nest at most three deep'])
  })

  test('a cell, an item or a paragraph with a blank line in it would end its block: refused', () => {
    const doc = { title: 't', sections: [{ id: 'a', title: 'A', blocks: [{ type: 'paragraph', text: 'one\n\ntwo' }, { type: 'list', items: ['x\n\ny'] }, { type: 'table', columns: ['A'], rows: [['x\ny']] }] }] }
    expect(validate(doc)).toEqual([
      'sections[0].blocks[0].text: has a blank line, which would end the paragraph',
      'sections[0].blocks[1].items[0]: has a blank line, which would end the item',
      'sections[0].blocks[2].rows[0][0]: has a line break, which a table cell cannot hold',
    ])
  })
})
