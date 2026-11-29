---
name: computing-with-sql
description: When data has rows and columns - joins, grouping, totals per category, ranking, pivots, deduplication over many rows - load it into the task's SQLite database with run_sql and query it, instead of computing in prose.
---

# Computing with SQL

`run_sql({ sql, params? })` runs SQLite 3.54 in memory. The tables live for the current task only.
`sql_tables({})` shows what tables exist, their columns and row counts.
`sql_load_file({ path, table })` makes a table from a CSV, TSV, JSON or JSON Lines file of the
user's workspace.

## SQL or run_js

- SQL: relational work - joins, GROUP BY, window functions (rank, running totals), pivots,
  deduplication and filtering over many rows.
- run_js: shaping text and JSON, algorithms, string work.
- Both: check one with the other when the answer matters.

## Build the tables from the conversation

    CREATE TABLE sales (day TEXT, product TEXT, qty INTEGER, price REAL);
    INSERT INTO sales VALUES ('2026-11-02', 'tea', 3, 4.5), ('2026-11-02', 'cake', 1, 12);
    SELECT product, SUM(qty * price) AS revenue FROM sales GROUP BY product ORDER BY revenue DESC;

All in one call: the result is the last SELECT. Use several INSERTs for long data.

## Build the tables from a file

    sql_load_file({ path: '/attachments/sales.csv', table: 'sales' })
    → { table: 'sales', columns: [{ name: 'day', type: 'TEXT' }, …], rows: 1200 }

- The first CSV row is the header; JSON is an array of objects, one per row.
- Column names come from the header with anything but letters, digits and `_` turned into `_`
  ("Unit price (€)" → `Unit_price`): read them from the result, do not guess them.
- A column is INTEGER, REAL or TEXT by its values; an empty cell is NULL. Numbers written with a
  comma ("1,5") or a currency sign stay TEXT: convert in the query
  (`CAST(REPLACE(price, ',', '.') AS REAL)`).
- At most 200 000 rows and 200 columns of one file; `skippedRows` says how many were left out.
- `replace: true` loads over a table of the same name. Never paste a file's rows into INSERTs
  when the file is in the workspace.

## SQLite dialect

- Types are loose: INTEGER, REAL, TEXT, BLOB. Store dates as TEXT `YYYY-MM-DD`.
- Dates: `date('now')`, `strftime('%Y-%m', day)`, `julianday(b) - julianday(a)` for days,
  `date(day, '+1 month')`, `strftime('%w', day)` for the weekday (0 = Sunday).
- JSON: `json_extract(doc, '$.a.b')`, `json_each(array)` to turn an array into rows,
  `json_group_array(x)` and `json_object(...)` to build JSON.
- Window functions: `RANK() OVER (PARTITION BY g ORDER BY v DESC)`,
  `SUM(v) OVER (ORDER BY day)` for a running total.
- CTEs: `WITH t AS (SELECT ...) SELECT ... FROM t`; `WITH RECURSIVE` for sequences of dates.
- Upsert: `INSERT ... ON CONFLICT(key) DO UPDATE SET v = excluded.v`.
- Pivot: `SUM(CASE WHEN month = '01' THEN amount END) AS jan`.
- Integer division truncates: write `1.0 * a / b`.

## Keep results small

Aggregate before returning rows. The result is cut at 200 rows; `truncated: true` means
aggregate or add LIMIT. Answer the user in words with the numbers, not with the raw table
unless they asked for one.

## Examples

1. "Which product sold the most?" → CREATE + INSERT the data, then
   `SELECT product, SUM(qty) FROM sales GROUP BY product ORDER BY 2 DESC LIMIT 1`.
2. "Rank the teams by points, ties sharing a place" → `RANK() OVER (ORDER BY points DESC)`.
3. "List every Monday in March 2027" → a `WITH RECURSIVE` over dates, filtered by `strftime('%w')`.
4. "What is 15% of 80?" → no SQL: run_js or just answer.
5. "Total per month in the CSV I attached" → `sql_load_file`, then
   `SELECT strftime('%Y-%m', day) AS month, SUM(amount) FROM t GROUP BY 1 ORDER BY 1`.
