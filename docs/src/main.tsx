import '@scalar/api-reference-react/style.css'
import '@sparks/studiov2/styles.css'
import '@sparks/studiov2/blueprint.css'
import './site.css'
import './styles.css'
import { z } from 'zod'

import type { ReactNode } from 'react'
import { ApiReferenceReact } from '@scalar/api-reference-react'
import { Button, Notice, TextField, Theme } from '@sparks/studiov2'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { Artwork, Logo } from './Artwork.tsx'

const demo = new URLSearchParams(location.search).get('example') === 'orders'
const filename = demo ? 'orders.openapi.json' : 'openapi.json'

// Check the OpenAPI envelope here. Scalar owns operation, schema and reference handling.
const pathItem = z.looseObject({})
const OpenApi = z
  .looseObject({
    openapi: z.string().regex(/^3\.1\.\d+$/),
    info: z.looseObject({
      title: z.string(),
      version: z.string(),
    }),
    paths: z
      .looseObject({})
      .refine((paths) =>
        Object.entries(paths).every(
          ([name, path]) => name.startsWith('x-') || (name.startsWith('/') && pathItem.safeParse(path).success),
        ),
      )
      .optional(),
    webhooks: z.looseObject({}).optional(),
    components: z.looseObject({}).optional(),
  })
  .refine((value) => value.paths || value.webhooks || value.components)

/** Read a selected file locally or fetch the document beside the page, including on subdirectory deployments. */
async function readDocument(file?: File) {
  const source = file ? new Response(file) : await fetch(`./${filename}`)

  if (!source.ok) {
    throw new Error(`Could not fetch ${filename} (HTTP ${source.status}).`)
  }
  const json = await source.json().catch(() => undefined)
  const result = OpenApi.safeParse(json)

  if (!result.success) throw new Error(`${file?.name ?? filename} must contain an OpenAPI 3.1 JSON document.`)

  return result.data
}

/** Follow Scalar's body class so its switch also applies the Blueprint palette to the toolbar. */
function BrowserTheme({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(false)

  useEffect(() => {
    // Read the active mode on mount too, since Scalar can restore a saved preference before observation starts.
    const sync = () => setDark(document.body.classList.contains('dark-mode'))
    const observer = new MutationObserver(sync)

    observer.observe(document.body, { attributeFilter: ['class'] })
    sync()

    return () => observer.disconnect()
  }, [])

  return <Theme mode={dark ? 'night' : 'day'}>{children}</Theme>
}

/** Keep file selection and recovery available even when the initial document fails to load. */
function ApiBrowser() {
  const settings = useRef<HTMLDialogElement>(null)
  const [baseServerURL, setBaseServerURL] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState<{ file?: File }>({})
  const [content, setContent] = useState<z.infer<typeof OpenApi>>()
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    setError('')
    setContent(undefined)
    setBaseServerURL('')
    readDocument(source.file).then(
      (document) => {
        if (active) setContent(document)
      },
      (reason) => {
        if (active) setError(reason.message)
      },
    )

    // A delayed response must never replace a file the user has since selected.
    return () => {
      active = false
    }
  }, [source])

  return (
    <BrowserTheme>
      <div className="blueprint sf">
        <Artwork />
        <header className="browser-header">
          <a className="sf-logo" href="./" aria-label="SeemsFine home">
            <Logo />
          </a>
          <a href="./?page=api-browser" className="browser-guide">
            Browser guide
          </a>
          {demo && (
            <a className="browser-local" href="./api.html">
              Use openapi.json
            </a>
          )}
          <input
            ref={picker}
            hidden
            type="file"
            aria-label="Open OpenAPI file"
            accept=".json,application/json"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]

              if (!file) return
              event.currentTarget.value = ''
              history.replaceState(null, '', location.pathname + location.search)
              setSource({ file })
            }}
          />
          <div className="browser-actions">
            {content && (
              <Button className="secondary" onClick={() => settings.current?.showModal()}>
                Base URL
              </Button>
            )}
            <Button onClick={() => picker.current?.click()}>Open file</Button>
          </div>
        </header>
        <dialog
          className="browser-settings"
          ref={settings}
          aria-label="Request settings"
          onClose={(event) => event.currentTarget.querySelector('form')?.reset()}
        >
          <form
            method="dialog"
            onSubmit={(event) => setBaseServerURL(String(new FormData(event.currentTarget).get('url')).trim())}
          >
            <TextField
              type="url"
              label="Base URL"
              name="url"
              placeholder={location.origin}
              defaultValue={baseServerURL}
              pattern="https?://[^?#@]+"
              title="Enter an HTTP or HTTPS URL without credentials, query or fragment."
              aria-describedby="base-help"
            />
            <p id="base-help">
              Use this address for relative server URLs. Leave blank to use this site. Absolute URLs stay unchanged.
            </p>
            <Button type="submit">Apply</Button>
            <Button className="secondary" onClick={() => settings.current?.close()}>
              Cancel
            </Button>
          </form>
        </dialog>
        {error ? (
          <div className="browser-message">
            <Notice title="Could not load the API" tone="error">
              {error}
            </Notice>
            <Button onClick={() => setSource({})}>Retry {filename}</Button>
          </div>
        ) : content ? (
          <ApiReferenceReact
            configuration={{
              content,
              baseServerURL: baseServerURL || undefined,
              agent: { disabled: true },
              hideOpenInAiLinks: true,
              hideClientButton: true,
              persistAuth: false,
              showDeveloperTools: 'never',
              withDefaultFonts: false,
            }}
          />
        ) : (
          <p className="browser-message" role="status">
            Loading {source.file?.name ?? filename}…
          </p>
        )}
      </div>
    </BrowserTheme>
  )
}

const root = document.getElementById('root')

if (root) createRoot(root).render(<ApiBrowser />)
