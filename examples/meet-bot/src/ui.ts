/**
 * The page for people: send a link, see your calls, leave one, stop a task. Everything from a call
 * is put in as text, never as HTML. The token is kept by the open page only.
 */
export const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Meet bot</title><style>
:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}
body{max-width:44rem;margin:2rem auto;padding:0 1rem}
input{font:inherit;width:100%;box-sizing:border-box;padding:.5rem;margin:.25rem 0 1rem}
button{font:inherit;padding:.4rem 1rem}
article{border:1px solid #8888;border-radius:.5rem;padding:1rem;margin:1rem 0;overflow-wrap:anywhere}
article p{margin:.25rem 0}#message{min-height:1.5rem}.quiet{opacity:.7}
</style></head><body><h1>Meet bot</h1>
<label>Your token <input id="token" type="password" autocomplete="off"></label>
<label>Link of the meeting <input id="link" placeholder="https://meet.google.com/abc-defg-hij" autocomplete="off"></label>
<button id="send">Send the bot there</button><p id="message" role="status"></p>
<main id="calls"></main><script src="/page.js"></script></body></html>`

export const SCRIPT = `
const $ = (id) => document.getElementById(id)
const el = (tag, text, className) => {
  const node = document.createElement(tag)
  node.textContent = text
  if (className) node.className = className
  return node
}
const api = async (method, path, body) => {
  const res = await fetch(path, {
    method,
    headers: { authorization: 'Bearer ' + $('token').value.trim(), 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  })
  const value = await res.json()
  if (!res.ok) throw new Error(value.message || value.error)
  return value
}
const act = (work) => work().then(() => { $('message').textContent = ''; return show() })
  .catch((err) => { $('message').textContent = err.message })
const button = (text, work) => {
  const node = el('button', text)
  node.onclick = () => act(work)
  return node
}
const show = async () => {
  const token = $('token').value
  if (!token.trim()) return $('calls').replaceChildren()
  const { calls } = await api('GET', '/calls')
  const views = await Promise.all(calls.map((c) => api('GET', '/calls/' + c.id)))
  if ($('token').value !== token) return
  $('calls').replaceChildren(...views.reverse().map((call) => {
    const card = el('article', '')
    card.append(el('h2', call.name + ': ' + call.state))
    if (call.hint) card.append(el('p', call.hint))
    if (call.meeting) card.append(el('p', call.meeting, 'quiet'))
    for (const task of call.tasks || []) {
      card.append(el('p', task.title + ': ' + task.summary))
      if (!['done', 'failed', 'stopped'].includes(task.state)) {
        card.append(button('Stop task', () => api('POST', '/calls/' + call.id + '/tasks/' + task.id + '/stop')))
      }
    }
    for (const line of call.transcript || []) {
      card.append(el('p', (line.who === 'bot' ? call.name : 'Call') + ': ' + line.text, 'quiet'))
    }
    if (call.state !== 'ended') card.append(button('Leave', () => api('POST', '/calls/' + call.id + '/leave')))
    return card
  }))
}
$('send').onclick = () => act(async () => {
  await api('POST', '/calls', { link: $('link').value.trim() })
  $('link').value = ''
})
// Another person's calls do not stay on the page.
$('token').oninput = () => $('calls').replaceChildren()
$('token').onchange = () => act(async () => {})
setInterval(() => show().catch(() => {}), 3000)
`
