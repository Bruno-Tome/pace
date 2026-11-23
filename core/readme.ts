// The README as data (README.json, rendered to README.md by scripts/readme.ts): a document is a title, blocks and sections, a section an object with an id,
// a title, blocks and sections of its own. Editing is by section, so two edits to different sections never meet; a table is rows and columns, so a test reads
// it as data; and `validate` names the path of what is wrong. `render` is the one way a document becomes Markdown. Pure.

/** A block of a section: `text`, an item and a cell are inline Markdown, kept as written (a paragraph or an item may wrap over lines) */
export type Block =
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[]; ordered?: boolean }
  | { type: 'code'; text: string; lang?: string }
  | { type: 'table'; columns: string[]; rows: string[][] }
  | { type: 'link'; text: string; href: string }
  /** A list of links to the top-level sections after the one it is in (or all of them, from the document's own blocks) */
  | { type: 'toc' }

export type Section = { id: string; title: string; blocks: Block[]; sections?: Section[] }

/** `generated`: a notice for the first line, as an HTML comment, for a README written from the data */
export type Doc = { title: string; generated?: string; blocks?: Block[]; sections?: Section[] }

const BLOCKS = ['paragraph', 'list', 'code', 'table', 'link', 'toc']
/** Sections nest as far as Markdown's headings go below the title: ##, ### and #### */
const MAX_DEPTH = 3

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The anchor GitHub gives a heading: lower case, punctuation gone, spaces as hyphens */
export const slugOf = (title: string): string => title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-')

/** What is wrong with `doc`, one line each, each naming its path; empty when it is a document */
export function validate(doc: unknown): string[] {
  if (!isObject(doc)) return ['document: must be an object']
  const out: string[] = []
  if (!isText(doc.title)) out.push('title: must be a non-empty string')
  if (doc.generated !== undefined && !isText(doc.generated)) out.push('generated: must be a non-empty string')
  if (doc.blocks !== undefined) blocksOf(doc.blocks, 'blocks', out)
  const ids = new Map<string, string>()
  if (doc.sections !== undefined) sectionsOf(doc.sections, 'sections', 1, ids, out)
  return out
}

function sectionsOf(list: unknown, at: string, depth: number, ids: Map<string, string>, out: string[]): void {
  if (!Array.isArray(list)) return void out.push(`${at}: must be a list`)
  if (depth > MAX_DEPTH && list.length) return void out.push(`${at}: sections nest at most three deep`)
  list.forEach((s, i) => {
    const path = `${at}[${i}]`
    if (!isObject(s)) return void out.push(`${path}: must be an object`)
    if (!isText(s.id) || !/^[a-z0-9-]+$/.test(s.id)) out.push(`${path}.id: ${isText(s.id) ? JSON.stringify(s.id) + ' must be' : 'must be'} lower case letters, digits and hyphens`)
    else if (ids.has(s.id)) out.push(`${path}.id: ${JSON.stringify(s.id)} is already the id of ${ids.get(s.id)}`)
    else ids.set(s.id, path)
    if (!isText(s.title)) out.push(`${path}.title: must be a non-empty string`)
    blocksOf(s.blocks, `${path}.blocks`, out)
    if (s.sections !== undefined) sectionsOf(s.sections, `${path}.sections`, depth + 1, ids, out)
  })
}

function blocksOf(list: unknown, at: string, out: string[]): void {
  if (!Array.isArray(list)) return void out.push(`${at}: must be a list`)
  list.forEach((b, i) => {
    const path = `${at}[${i}]`
    if (!isObject(b)) return void out.push(`${path}: must be an object`)
    if (typeof b.type !== 'string' || !BLOCKS.includes(b.type)) return void out.push(`${path}.type: ${JSON.stringify(b.type)} is not one of ${BLOCKS.join(', ')}`)
    switch (b.type) {
      case 'paragraph':
        if (!isText(b.text)) out.push(`${path}.text: must be a non-empty string`)
        else if (/\n\s*\n/.test(b.text)) out.push(`${path}.text: has a blank line, which would end the paragraph`)
        break
      case 'list':
        if (!Array.isArray(b.items) || !b.items.length || !b.items.every(isText)) out.push(`${path}.items: must be a non-empty list of non-empty strings`)
        else (b.items as string[]).forEach((x, k) => { if (/\n\s*\n/.test(x)) out.push(`${path}.items[${k}]: has a blank line, which would end the item`) })
        if (b.ordered !== undefined && typeof b.ordered !== 'boolean') out.push(`${path}.ordered: must be true or false`)
        break
      case 'code':
        if (typeof b.text !== 'string' || b.text === '') out.push(`${path}.text: must be a non-empty string`)
        if (b.lang !== undefined && (typeof b.lang !== 'string' || !/^[^\s`]+$/.test(b.lang))) out.push(`${path}.lang: must be one word`)
        break
      case 'table': {
        const cols = Array.isArray(b.columns) && b.columns.length && b.columns.every(isText) ? (b.columns as string[]) : null
        if (!cols) out.push(`${path}.columns: must be a non-empty list of non-empty strings`)
        if (!Array.isArray(b.rows)) { out.push(`${path}.rows: must be a list`); break }
        b.rows.forEach((row: unknown, r: number) => {
          if (!Array.isArray(row) || !row.every(c => typeof c === 'string')) return void out.push(`${path}.rows[${r}]: must be a list of strings`)
          if (cols && row.length !== cols.length) out.push(`${path}.rows[${r}]: has ${plural(row.length, 'cell')}, the table has ${plural(cols.length, 'column')}`)
          row.forEach((c: string, k: number) => { if (c.includes('\n')) out.push(`${path}.rows[${r}][${k}]: has a line break, which a table cell cannot hold`) })
        })
        break
      }
      case 'link':
        if (!isText(b.text)) out.push(`${path}.text: must be a non-empty string`)
        if (!isText(b.href)) out.push(`${path}.href: must be a non-empty string`)
        break
    }
  })
}

/** The longest run of backticks in `text` */
const longestTicks = (text: string): number => Math.max(0, ...(text.match(/`+/g) ?? []).map(t => t.length))

function blockText(b: Block, later: readonly Section[]): string {
  switch (b.type) {
    case 'paragraph': return b.text
    case 'list': return b.items.map((x, i) => {
      const mark = b.ordered ? `${i + 1}. ` : '- '
      return mark + x.split('\n').join('\n' + ' '.repeat(mark.length))
    }).join('\n')
    case 'code': {
      const fence = '`'.repeat(Math.max(3, longestTicks(b.text) + 1))
      return `${fence}${b.lang ?? ''}\n${b.text}\n${fence}`
    }
    case 'table': return [`| ${b.columns.join(' | ')} |`, `| ${b.columns.map(() => '---').join(' | ')} |`, ...b.rows.map(r => `| ${r.join(' | ')} |`)].join('\n')
    case 'link': return `[${b.text}](${b.href})`
    case 'toc': return later.map(s => `- [${s.title}](#${slugOf(s.title)})`).join('\n')
  }
}

/** The Markdown a document is: its notice, title, blocks and sections, a blank line between each, one newline at the end */
export function render(doc: Doc): string {
  const chunks: string[] = []
  if (doc.generated) chunks.push(`<!-- ${doc.generated} -->`)
  chunks.push(`# ${doc.title}`)
  const top = doc.sections ?? []
  for (const b of doc.blocks ?? []) chunks.push(blockText(b, top))
  const walk = (list: readonly Section[], level: number, topIndex?: number): void => {
    list.forEach((s, i) => {
      chunks.push(`${'#'.repeat(level)} ${s.title}`)
      const here = topIndex ?? i
      for (const b of s.blocks) chunks.push(blockText(b, top.slice(here + 1)))
      if (s.sections) walk(s.sections, level + 1, here)
    })
  }
  walk(top, 2)
  return chunks.join('\n\n') + '\n'
}
