---
name: computing-with-run-js
description: When an exact result is needed or the work is mechanical - arithmetic, dates, counting, sorting, parsing JSON or CSV, regex, checking an answer - write a small JavaScript program and run it with run_js instead of working it out in prose.
---

# Computing with run_js

`run_js({ code })` runs JavaScript (ES2023) in a sandbox: no network, no page.
It returns what `console.log` printed (`stdout`) and the value of the last expression (`result`).
The program can read and write the user's workspace files (see "Files" below).

## When to run code

- The answer must be exact: sums, averages, percentages, statistics, currency or unit conversions.
- Dates and times: days between dates, weekdays, adding months, time zones (`Intl`, `Date`).
- Mechanical work over a list: count, sort, deduplicate, group, find the longest, the most frequent.
- Parsing or reshaping text: JSON, CSV, a table pasted by the user, regular expressions.
- Checking your own answer before you give it.
- Generating structured data: a schedule, a table, a checklist from a rule.

## When not to

- Anything a sentence answers: advice, explanations, wording, opinions.
- Questions about the world: the sandbox has no network and knows nothing new.

## How

- Keep programs small and print only what the answer needs (`console.log(total)`), never the
  whole data back.
- Put the user's data in the program as a literal; do not ask the user to run anything.
- If the program fails, read `error`, fix it, run again. Then answer in words, with the result.

## Files

- `await fs.readFile('/attachments/data.csv')` returns the file's text (up to 1 000 000
  characters); `await fs.readdir('/attachments')` lists a folder; `await fs.writeFile(path, text)`
  saves text (the user is asked first). All three are async: `await` them. Text files only.
- Read a file in the program instead of pasting its content into the code: the code stays small
  and the data is exact.
- A long document (a converted PDF): read it, then `slice`, `split` or search with a regular
  expression, and print only the part the answer needs.
- `import data from './data.json'` and `require('./lib.js')` load `.json`, `.js` and `.mjs` files
  of the workspace; `run_js({ entry: '/main.js' })` runs a workspace file.
- For rows and columns, `sql_load_file` + `run_sql` is usually shorter than parsing CSV by hand.

## Examples

1. "How many days until 1 March?" → run `Math.ceil((new Date('2027-03-01') - new Date()) / 864e5)`.
2. "Remove the duplicates and sort: pear, fig, pear, kiwi" → run
   `[...new Set('pear, fig, pear, kiwi'.split(', '))].sort()`.
3. "Total of 12.40, 7.15 and 3.99, with 20% tax?" → run it; floating point in prose goes wrong.
4. "Is this a good name for a cat?" → do not run anything: just answer.
5. "How often does 'penalty' appear in the contract I attached?" → run
   `(await fs.readFile('/attachments/contract.md')).match(/penalty/gi)?.length ?? 0`.
