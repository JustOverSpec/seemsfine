import { prepareCodeExample } from '@sparks/studiov2/shiki'
import { defineConfig } from 'vite'

import { samples } from './samples.ts'

type Example = Awaited<ReturnType<typeof prepareCodeExample>>
type Section = { id: string; title: string; blocks: (string | Example)[] }

const options = { noHtmlBlocks: true, noHtmlSpans: true, headings: true }
const labels: Record<string, string> = {
  bash: 'Shell',
  ts: 'TypeScript',
  json: 'JSON',
  http: 'HTTP',
  text: 'Text',
  sql: 'SQL',
}

// Repeat each column heading beside its value when narrow screens stack the table rows.
function prose(markdown: string) {
  const html = Bun.markdown.html(markdown, options)
  const headings: string[] = []
  let column = 0

  if (!html.includes('<table>')) return html

  return new HTMLRewriter()
    .on('thead', {
      element: () => {
        headings.length = 0
      },
    })
    .on('th', {
      element: () => {
        headings.push('')
      },
      text: ({ text }) => {
        headings[headings.length - 1] += text
      },
    })
    .on('tr', {
      element: () => {
        column = 0
      },
    })
    .on('td', {
      element: (cell) => {
        cell.setAttribute('data-heading', headings[column++] ?? '')
      },
    })
    .transform(html)
}

// Keep authoring in Markdown. Only page headings and standalone fences need Studio components.
async function article(source: string) {
  const [intro = '', ...sections] = source.replaceAll('\r\n', '\n').trim().split(/^## /m)
  const [heading = '', ...lead] = intro.split('\n')
  const title = heading.slice(2).trim()
  const result: Section[] = []

  for (const section of sections) {
    const [name = '', ...lines] = section.split('\n')
    const title = name.trim().replaceAll('`', '')
    const id = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
    const blocks: Section['blocks'] = []
    const body = lines.join('\n')
    let start = 0

    // Preserve the exact source, including indentation, for the clipboard and Shiki.
    for (const match of body.matchAll(/^```(\S+)([^\n]*)\n([\s\S]*?)\n```$/gm)) {
      const text = body.slice(start, match.index).trim()
      const [, language = 'text', filename = '', code = ''] = match
      const label = filename.trim() || labels[language] || language

      if (text) blocks.push(prose(text))
      blocks.push(await prepareCodeExample({ label, language, code }))
      start = match.index + match[0].length
    }
    const tail = body.slice(start).trim()

    if (tail) blocks.push(prose(tail))
    result.push({ id, title, blocks })
  }

  return { title, lead: prose(lead.join('\n')), source, sections: result }
}

export type Article = Awaited<ReturnType<typeof article>>

// Prepare the API tabs once per build so neither the parser nor the grammars ship to readers.
export default defineConfig(async () => {
  const examples: Record<string, Example> = {}

  for (const [name, sample] of Object.entries(samples)) {
    examples[name] = await prepareCodeExample({ ...sample, label: name })
  }

  return {
    build: { rolldownOptions: { input: ['index.html', 'api.html'] } },
    define: { __API_EXAMPLES__: JSON.stringify(examples) },
    plugins: [
      {
        name: 'guide',
        // Only turn local guide files into modules. Vite handles the rest of the site.
        async load(id: string) {
          if (id.endsWith('.md')) return `export default ${JSON.stringify(await article(await Bun.file(id).text()))}`
        },
      },
    ],
  }
})
