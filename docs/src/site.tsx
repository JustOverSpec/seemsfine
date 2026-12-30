import '@sparks/studiov2/styles.css'
import '@sparks/studiov2/blueprint.css'
import './site.css'
import './guide.css'

import type { DocsGroup } from '@sparks/studiov2'
import { DocsCode, DocsLayout, Theme } from '@sparks/studiov2'
import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import type { Article } from '../vite.config.ts'
import { ApiReference, operations } from './ApiReference.tsx'
import { Artwork, Logo, Stack } from './Artwork.tsx'

const articles = import.meta.glob<Article>('../pages/*.md', { eager: true, import: 'default' })
const navigation = {
  Tutorials: ['start', 'orders', 'testing'],
  'How-to guides': [
    'starters',
    'skills',
    'actions',
    'mcp',
    'cli',
    'persistence',
    'business-rules',
    'relationships',
    'multi',
    'deployment',
    'api-browser',
    'troubleshooting',
  ],
  Explanations: ['lifecycle', 'isolation'],
  Reference: [
    'packages',
    'server',
    'middleware',
    'models',
    'collections',
    'controllers',
    'datastores',
    'configuration',
    'logging',
    'http',
    'queries',
    'errors',
    'openapi',
    'tenants',
    'glossary',
  ],
}

// Keep navigation labels and search text in the corresponding article.
function readPage(slug: string) {
  const page = articles[`../pages/${slug}.md`]

  if (!page) throw new Error(`Missing guide page: ${slug}`)

  return page
}

const groups: DocsGroup[] = Object.entries(navigation).map(([title, slugs]) => ({
  title,
  links: slugs.map((slug) => {
    const { title, source } = readPage(slug)

    return { title, keywords: source, href: `?page=${slug}` }
  }),
}))
const links = groups.flatMap((group) => group.links)
const orders = readPage('orders')
  .sections.flatMap((section) => section.blocks)
  .filter((block) => typeof block !== 'string')
  .filter(({ label }) => label === 'order.ts' || label === 'app.ts')
const model = orders.find((block) => block.label === 'order.ts')
const slug = new URLSearchParams(location.search).get('page')
const article = articles[`../pages/${slug}.md`]

// Share the tutorial’s complete files and the API reference’s route descriptions with the landing page.
function Home() {
  return (
    <>
      <div className="sf-home">
        <div className="sf-copy">
          <h1>
            Vibe-coded.
            <br />
            <span>Suspiciously</span>
            <br />
            well engineered.
          </h1>
          <p>Give your agent a data model. SeemsFine handles the routes, validation and storage.</p>
          <a className="sf-cta" href="?page=start">
            Get started <span aria-hidden="true">→</span>
          </a>
          <a className="sf-code-link" href="#example">
            See the code
          </a>
        </div>
        <Stack />
      </div>
      <section id="example" className="sf-example" tabIndex={-1} aria-labelledby="sf-example-heading">
        <h2 id="sf-example-heading">One collection. Four routes.</h2>
        <p>“Give me an orders API with unique references, positive totals and a default quantity of one.”</p>
        <p className="sf-development">SeemsFine is in development. Keep these public routes on loopback.</p>
        <div className="sf-example-grid">
          <DocsCode title="Your code" examples={orders} />
          <div className="sf-routes">
            <h3>What SeemsFine registers</h3>
            {operations.map(({ method, path, title, summary, anchor }) => (
              <details key={title}>
                <summary>
                  <b>{method}</b> <code>{path}</code> <span>{title}</span>
                </summary>
                <p>
                  {summary} <a href={`?page=api#${anchor}`}>See the request</a>
                </p>
              </details>
            ))}
            <p>Deletion is opt-in. These four routes leave your orders intact.</p>
          </div>
        </div>
        <div className="sf-example-links">
          <a href="?page=orders">Run the example →</a>
          <a href="?page=api">API reference →</a>
        </div>
      </section>
    </>
  )
}

// Only checked-in Markdown goes through this build-time renderer. Files opened in Scalar stay in the browser.
function Prose({ html }: { html: string }) {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: Bun renders trusted project content with raw HTML disabled.
  return <div className="sf-prose" dangerouslySetInnerHTML={{ __html: html }} />
}

// Use one ordering for the sidebar, article outline and adjacent-page links.
function Guide({ page }: { page: Article }) {
  const currentHref = `?page=${slug}`
  const index = links.findIndex((link) => link.href === currentHref)

  return (
    <div className="sf-docs">
      <DocsLayout
        brand="Developer guide"
        actions={
          <a href={`data:text/markdown;charset=utf-8,${encodeURIComponent(page.source)}`} download={`${slug}.md`}>
            Download Markdown ↓
          </a>
        }
        groups={groups}
        currentHref={currentHref}
        title={page.title}
        lead={<Prose html={page.lead} />}
        previous={links[index - 1]}
        next={links[index + 1]}
        sections={page.sections.map(({ id, title, blocks }) => ({
          id,
          title,
          content: blocks.map((block, index) =>
            typeof block === 'string' ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: Static article blocks never reorder.
              <Prose key={index} html={block} />
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: Static article blocks never reorder.
              <DocsCode key={index} examples={[block]} />
            ),
          ),
        }))}
      />
    </div>
  )
}

// Match the reader’s system until they choose a mode. Browsing still works if storage is disabled.
function prefersDark() {
  try {
    const mode = localStorage.getItem('seemsfine-mode')

    if (mode) return mode === 'night'
  } catch {
    // Browsers can deny storage for local or restricted documents.
  }

  return matchMedia('(prefers-color-scheme: dark)').matches
}

// Resolve the URL on each page load so links work on static hosting, under a prefix and in a new tab.
function Site() {
  const [dark, setDark] = useState(prefersDark)
  const api = slug === 'api'

  useLayoutEffect(() => {
    document.title = `${article?.title ?? (api ? 'Orders API' : 'Developer documentation')} · SeemsFine`
    const target = document.getElementById(location.hash.slice(1))

    if (target) {
      target.focus({ preventScroll: true })
      target.scrollIntoView()
    }
  }, [api])

  if (!model) throw new Error('The Orders tutorial must include order.ts')

  return (
    <Theme mode={dark ? 'night' : 'day'}>
      <div className="blueprint sf">
        <Artwork />
        <header className="sf-header">
          <a className="sf-logo" href="./" aria-label="SeemsFine home">
            <Logo />
          </a>
          <nav aria-label="SeemsFine">
            <a href="./" aria-current={!slug ? 'page' : undefined}>
              Home
            </a>
            <a href="?page=start" aria-current={article ? 'page' : undefined}>
              Docs
            </a>
            <a href="?page=api" aria-current={api ? 'page' : undefined}>
              API reference
            </a>
            <a href="./api.html?example=orders">API browser</a>
          </nav>
          <button
            type="button"
            className="sf-mode"
            aria-label="Dark mode"
            aria-pressed={dark}
            onClick={() => {
              setDark(!dark)
              try {
                localStorage.setItem('seemsfine-mode', dark ? 'day' : 'night')
              } catch {
                // Keep the choice in memory for this visit.
              }
            }}
          >
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <path fill="currentColor" stroke="none" d="M12 3a9 9 0 0 1 0 18z" />
            </svg>
          </button>
        </header>
        <main>{article ? <Guide page={article} /> : api ? <ApiReference model={model} /> : <Home />}</main>
        <footer className="sf-footer">
          <a href="?page=packages">Public package index</a>
          <a href="?page=troubleshooting">Troubleshooting</a>
        </footer>
      </div>
    </Theme>
  )
}

const root = document.getElementById('root')

if (root) createRoot(root).render(<Site />)
