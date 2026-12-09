// Reading the gateway's event stream (`text/event-stream`, the WHATWG framing): frames end at a
// blank line, `data:` lines are joined by "\n", a `:` line is a comment (the keep-alive), `id:`
// is the frame's cursor, `retry:` the reconnect delay the server asks for. Lines may end in
// "\n", "\r\n" or "\r"; a chunk may end anywhere.

export interface ISseFrame {
  id?: string
  data: string
}

export interface ISseParser {
  push: (chunk: string) => void
}

export const createSseParser = (
  onFrame: (frame: ISseFrame) => void,
  on: { retry?: (ms: number) => void; comment?: (text: string) => void } = {},
): ISseParser => {
  let buffer = ''
  let data: string[] = []
  let id: string | undefined
  let sawCr = false
  const line = (text: string): void => {
    if (text === '') {
      if (data.length > 0) onFrame({ ...(id !== undefined ? { id } : {}), data: data.join('\n') })
      data = []
      id = undefined
      return
    }
    if (text.startsWith(':')) {
      on.comment?.(text.slice(1).trim())
      return
    }
    const colon = text.indexOf(':')
    const field = colon < 0 ? text : text.slice(0, colon)
    let value = colon < 0 ? '' : text.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') data.push(value)
    else if (field === 'id' && !value.includes('\0')) id = value
    else if (field === 'retry' && /^\d+$/.test(value)) on.retry?.(Number(value))
  }
  return {
    push: (chunk) => {
      let text = buffer + chunk
      buffer = ''
      if (sawCr && text.startsWith('\n')) text = text.slice(1)
      sawCr = false
      let start = 0
      for (let i = 0; i < text.length; i += 1) {
        const c = text[i]
        if (c !== '\n' && c !== '\r') continue
        line(text.slice(start, i))
        if (c === '\r') {
          if (i + 1 === text.length) sawCr = true
          else if (text[i + 1] === '\n') i += 1
        }
        start = i + 1
      }
      buffer = text.slice(start)
    },
  }
}

export interface ICursorParts {
  turn: number
  attempt: number
  seq: number
}

// `<turn>:<attempt>:<seq>`; undefined when it is not one.
export const parseCursor = (raw: string | undefined): ICursorParts | undefined => {
  const m = typeof raw === 'string' ? /^(\d+):(\d+):(\d+)$/.exec(raw) : null
  return m ? { turn: Number(m[1]), attempt: Number(m[2]), seq: Number(m[3]) } : undefined
}

export const compareCursors = (a: ICursorParts, b: ICursorParts): number =>
  a.turn - b.turn || a.attempt - b.attempt || a.seq - b.seq
