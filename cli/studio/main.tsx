import '@sparks/studiov2/styles.css'
import { Button, Panel, SelectField, TextField, Theme } from '@sparks/studiov2'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import './salon.css'

type Choice = { id: string; name: string }
type Catalog = { stylists: Choice[]; services: Choice[] }

const time = new Intl.DateTimeFormat('en-AU', { hour: 'numeric', minute: '2-digit' })
const date = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })

// Use tomorrow in the visitor's calendar, even when UTC is still on the previous day.
function tomorrow() {
  const day = new Date()

  day.setDate(day.getDate() + 1)

  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

// Round the local opening time up to the first whole UTC hour, including in fractional-offset zones.
function slots(day: string) {
  const hour = 3_600_000
  const first = Math.ceil(Date.parse(`${day}T09:00`) / hour) * hour
  const closing = Date.parse(`${day}T17:00`)
  const starts = []

  for (let at = first; at + hour <= closing; at += hour) {
    starts.push(new Date(at).toISOString().replace('.000Z', 'Z'))
  }

  return starts
}

// Read the public Solo response envelope and distinguish a competing reservation from transport failures.
async function request<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (!response.ok) throw response.status

  return (await response.json()).data
}

// Keep the checked slot and its booking together so editing a choice always requires a new availability check.
function Salon() {
  const [catalog, setCatalog] = useState<Catalog>()
  const [stylistId, setStylist] = useState('')
  const [serviceId, setService] = useState('')
  const [day, setDay] = useState(tomorrow)
  const [start, setStart] = useState('')
  const [available, setAvailable] = useState(false)
  const [booking, setBooking] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const starts = slots(day)
  const startsAt = start || starts[0]
  const stylist = catalog?.stylists.find((item) => item.id === stylistId)
  const service = catalog?.services.find((item) => item.id === serviceId)
  const locked = busy || Boolean(booking)

  useEffect(() => {
    const query = '?filter[enabled]=true&page[size]=100&sort=name'

    Promise.all([request<Choice[]>(`stylists${query}`), request<Choice[]>(`services${query}`)])
      .then(([stylists, services]) => {
        setStylist(stylists[0]?.id ?? '')
        setService(services[0]?.id ?? '')
        setCatalog({ stylists, services })
      })
      .catch(() => setMessage('Cannot load the salon. Check that the local Solo API is running.'))
  }, [])

  // Disable edits during requests and keep a failed cancellation retryable with the same booking ID.
  async function submit() {
    setBusy(true)
    setMessage('')

    try {
      if (booking) {
        await request(`bookings/${booking}`, 'PATCH', { status: 'cancelled' })
        setBooking('')
        setMessage('Appointment cancelled. Check availability to book again.')
      } else if (available) {
        const saved = await request<{ id: string }>('bookings', 'POST', { stylistId, serviceId, startsAt })

        setBooking(saved.id)
        setAvailable(false)
      } else {
        const query = new URLSearchParams({ stylistId, startsAt })
        const result = await request<{ available: boolean }>(`availability?${query}`)

        setAvailable(result.available)
        if (!result.available) setMessage('This time is taken. Choose another time or stylist.')
      }
    } catch (status) {
      setAvailable(false)
      setMessage(
        status === 409 && available
          ? 'Someone just booked this time. Choose another time or stylist.'
          : 'Could not confirm the request. Check the salon API before trying again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Theme>
      <main className="salon">
        <header>
          <strong>Clove Salon</strong>
          <h1>Book a visit</h1>
          <p>One-hour appointments · Times in {time.resolvedOptions().timeZone}</p>
        </header>
        {stylist && service && catalog ? (
          <form
            onChange={() => {
              setAvailable(false)
              setMessage('')
            }}
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <Panel title="Your visit">
              <SelectField
                label="Service"
                value={serviceId}
                disabled={locked}
                onChange={(e) => setService(e.target.value)}
              >
                {catalog.services.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Stylist"
                value={stylistId}
                disabled={locked}
                onChange={(e) => setStylist(e.target.value)}
              >
                {catalog.stylists.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </SelectField>
              <TextField
                label="Date"
                type="date"
                min={tomorrow()}
                required
                value={day}
                disabled={locked}
                onChange={(e) => {
                  setDay(e.target.value)
                  setStart('')
                }}
              />
              <SelectField
                label="Start time"
                value={startsAt ?? ''}
                disabled={locked || !startsAt}
                onChange={(e) => setStart(e.target.value)}
              >
                {starts.map((slot) => (
                  <option key={slot} value={slot}>
                    {time.format(new Date(slot))}
                  </option>
                ))}
              </SelectField>
            </Panel>
            <Panel title="Appointment">
              <div className="summary">
                <p>
                  {service.name} with {stylist.name}
                </p>
                {startsAt && (
                  <time dateTime={startsAt}>
                    {date.format(new Date(startsAt))} · {time.format(new Date(startsAt))}
                  </time>
                )}
              </div>
              <p role="status">
                {message ||
                  (booking
                    ? 'Appointment confirmed.'
                    : available
                      ? 'This time is available.'
                      : 'Check this time before booking.')}
              </p>
              <Button type="submit" busy={busy} disabled={!startsAt}>
                {booking ? 'Cancel appointment' : available ? 'Book appointment' : 'Check availability'}
              </Button>
            </Panel>
          </form>
        ) : (
          <section>
            <p role="status">
              {message || (catalog ? 'Add an enabled service and stylist to the Solo API to begin.' : 'Loading salon…')}
            </p>
            {(message || catalog) && <Button onClick={() => location.reload()}>Try again</Button>}
          </section>
        )}
      </main>
    </Theme>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(<Salon />)
