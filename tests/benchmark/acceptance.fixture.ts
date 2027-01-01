// Minimal scripted UI exercises the evaluator with a deliberately incorrect initial dashboard total.
const html = `<!doctype html>
<a href="/garage">Garage</a><main></main>
<script>
const main = document.querySelector('main')
let state = INITIAL_STATE
const brakes = state.done ? '' : '<div data-testid="reminder">Brake inspection ' +
  (state.miles ? 'Overdue' : 'Due soon') + '<button onclick="save({done:true})">Complete</button></div>'

async function save(changes) {
  await fetch('/', {method: 'POST', body: JSON.stringify({...state, ...changes})})
  location.reload()
}
function form(labels, submit) {
  main.innerHTML = labels.map(name => '<label>'+name+'<input></label>').join('') + '<button>Save</button>'
  main.querySelector('button').onclick = () => submit([...main.querySelectorAll('input')].map(input => input.value))
}
function error() {
  main.insertAdjacentHTML('beforeend', '<span role="alert">Invalid value</span>')
}
if (location.pathname === '/') {
  console.error('fixture error')
  main.innerHTML = '<span data-testid="spend">' + (state.service ? '£495.75' : '£0.00') +
    '</span><div data-testid="reminder">MOT Overdue</div>' + brakes
  if (innerWidth < 500) main.firstElementChild.removeAttribute('data-testid')
} else if (location.pathname === '/garage') {
  main.innerHTML = '<label>Search <input></label><button>Add vehicle</button><div id="results"></div>'
  const results = document.querySelector('#results')
  results.innerHTML = '<div data-testid="vehicle">AB16 CDE Overdue</div>' +
    '<div data-testid="vehicle"><a href="/civic">FG19 HIJ</a> Due soon</div>' +
    '<div data-testid="vehicle">KL21 MNO Upcoming</div>' +
    (state.added ? '<div data-testid="vehicle"><a href="/new">SP20 CAR</a> Toyota Yaris</div>' : '')
  main.querySelector('input').oninput = () => results.innerHTML = '<p data-testid="empty">No results</p>'
  main.querySelector('button').onclick = () => form(['Make','Model','Year','Registration','Mileage'],
    values => values[3] === 'SP20 CAR' ? save({added:true}) : error())
} else {
  main.innerHTML = '<span data-testid="mileage">' + (state.miles || '60,000') + ' mi</span>' +
    '<span data-testid="spend">' + (state.service ? '£375.25' : '£300.00') + '</span>' +
    '<button id="edit">Edit vehicle</button><button id="service">Add service</button>' +
    '<button id="reminder">Add reminder</button>' + brakes + (state.service ? 'Brake inspection £75.25' : '') +
    (state.reminders || '')
  document.querySelector('#edit').onclick = () => form(['Mileage'], ([miles]) => miles === '60501' ? save({miles}) : error())
  document.querySelector('#service').onclick = () => form(['Date','Description','Mileage','Cost'], () => save({service:true}))
  document.querySelector('#reminder').onclick = () => form(['Task','Due date','Target mileage'], ([task,date,miles]) => {
    const days = date ? (Date.parse(date) - Date.parse(new Date().toISOString().slice(0,10))) / 86400000 : Infinity
    const left = miles ? Number(miles) - Number(state.miles) : Infinity
    const status = days < 0 || left < 0 ? 'Overdue' : days <= 30 || left <= 500 ? 'Due soon' : 'Upcoming'
    save({reminders:(state.reminders || '') + '<div data-testid="reminder">' + task + ' ' + status + '</div>'})
  })
}
</script>`

const path = process.env.SPANNER_DB as string

Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.SPANNER_PORT ?? 3000),
  async fetch(request) {
    if (request.method === 'POST') {
      await Bun.write(path, await request.text())

      return new Response()
    }

    const file = Bun.file(path)
    const state = (await file.exists()) ? await file.text() : '{}'

    return new Response(html.replace('INITIAL_STATE', state), {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  },
})
