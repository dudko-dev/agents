import { SQL_LIMITS } from './limits.ts'

/**
 * The SQL with every string literal, quoted identifier and comment blanked out: what is left is
 * keywords, names and numbers, so a check cannot be fooled by `'attach'` in a string, nor
 * dodged by a comment. One pass over the text, the way SQLite's tokenizer reads it.
 */
export const sqlCode = (sql: string): string => {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    const next = sql[i + 1]
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i)
      i = end < 0 ? sql.length : end
      out += ' '
    } else if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2)
      i = end < 0 ? sql.length : end + 2
      out += ' '
    } else if (c === "'" || c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c
      let j = i + 1
      for (; j < sql.length; j++) {
        if (sql[j] === close) {
          // A doubled quote is a quote inside the literal ('it''s'), not its end.
          if (close !== ']' && sql[j + 1] === close) j++
          else break
        }
      }
      i = j + 1
      out += ' '
    } else {
      out += c
      i++
    }
  }
  return out
}

/**
 * Why the SQL is refused before it reaches the engine, or undefined. Cheap text checks with a
 * reason the model can act on; the engine's own bounds (`max_page_count`, the length limit, the
 * time limit) hold whatever passes.
 */
export const sqlRefusal = (sql: string): string | undefined => {
  if (sql.length > SQL_LIMITS.maxSqlChars) {
    return `The SQL is longer than ${SQL_LIMITS.maxSqlChars} characters. Insert the data in several smaller calls.`
  }
  const code = sqlCode(sql).toUpperCase()
  if (/\b(ATTACH|DETACH)\b/.test(code)) {
    return 'ATTACH and DETACH are not available: each task has one in-memory database, with a size cap.'
  }
  if (/\bLOAD_EXTENSION\s*\(/.test(code)) {
    return 'load_extension is not available: this SQLite has no extensions.'
  }
  // On the raw text too: a quoted name ("max_page_count", [page_size]) is blanked in `code`.
  // The engine's authorizer refuses every such write whatever its spelling; this is the reason.
  const quoted = `["'\`\\[]?`
  const unquoted = `["'\`\\]]?`
  const sizePragma = new RegExp(
    `\\bPRAGMA\\s+(?:${quoted}\\w+${unquoted}\\s*\\.\\s*)?${quoted}(MAX_PAGE_COUNT|PAGE_SIZE)${unquoted}\\s*(=|\\()`,
    'i',
  )
  if (
    /\bPRAGMA\s+(?:\w+\s*\.\s*)?(MAX_PAGE_COUNT|PAGE_SIZE)\s*(=|\()/.test(code) ||
    sizePragma.test(sql)
  ) {
    return 'This PRAGMA would change the size cap of the database, which is fixed.'
  }
  if (/\bVACUUM\b[^;]*\bINTO\b/.test(code)) {
    return 'VACUUM INTO writes another database file, which is not available.'
  }
  return undefined
}

/**
 * Split SQL into statements: a `;` ends one only where SQLite says the text so far is complete
 * (`sqlite3_complete`, which knows strings, comments and trigger bodies). Blank pieces are dropped.
 */
export const splitStatements = (sql: string, isComplete: (text: string) => boolean): string[] => {
  const out: string[] = []
  let start = 0
  for (let i = sql.indexOf(';'); i >= 0; i = sql.indexOf(';', i + 1)) {
    const piece = sql.slice(start, i + 1)
    if (isComplete(piece)) {
      if (sqlCode(piece).replace(/;/g, '').trim()) out.push(piece.trim())
      start = i + 1
    }
  }
  const tail = sql.slice(start)
  if (sqlCode(tail).trim()) out.push(tail.trim())
  return out
}
