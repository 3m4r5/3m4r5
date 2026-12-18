# toad_merge extractor

A DataGrip / IntelliJ IDEA data extractor that exports Oracle result rows as
`MERGE` statements in the same layout as Toad for Oracle's "Export as Merge".

## Install

1. In the Project tool window open
   **Scratches and Consoles → Extensions → Database Tools and SQL → data → extractors**.
2. Copy `toad_merge.sql.groovy` into that folder.
3. In a result grid, open the extractor drop-down (shows `CSV`, `SQL Inserts`, …)
   and pick **toad_merge.sql**.
4. Select rows and press **Ctrl+C**, or use **Export Data** to write a file.

## Example

```sql
select * from dic_edugate_repository
where project_code = 11 and statement_id in ('GETSTUDENTINFO', 'GET_USER_STUDENT_INFO');
```

exports as:

```sql
SET DEFINE OFF;
MERGE INTO DIC_EDUGATE_REPOSITORY A USING
 (SELECT
  0 as SERVICE_ID,
  'GETSTUDENTINFO' as STATEMENT_ID,
  'select  b.usr_id,'||CHR(10)||'        from ...' as SQL_STATEMENT,
  NULL as NOTE,
  TO_DATE('09/03/2013', 'DD/MM/YYYY') as ENTRY_DATE,
  TO_DATE('06/10/2026 14:18:09', 'DD/MM/YYYY HH24:MI:SS') as LAST_UPDATE_DATE,
  11 as PROJECT_CODE
  FROM DUAL) B
ON (A.PROJECT_CODE = B.PROJECT_CODE and A.STATEMENT_ID = B.STATEMENT_ID)
WHEN NOT MATCHED THEN 
INSERT (
  SERVICE_ID, STATEMENT_ID, SQL_STATEMENT, NOTE, ENTRY_DATE, 
  LAST_UPDATE_DATE, PROJECT_CODE)
VALUES (
  B.SERVICE_ID, B.STATEMENT_ID, B.SQL_STATEMENT, B.NOTE, B.ENTRY_DATE, 
  B.LAST_UPDATE_DATE, B.PROJECT_CODE)
WHEN MATCHED THEN
UPDATE SET 
  A.SERVICE_ID = B.SERVICE_ID,
  A.SQL_STATEMENT = B.SQL_STATEMENT,
  A.NOTE = B.NOTE,
  A.ENTRY_DATE = B.ENTRY_DATE,
  A.LAST_UPDATE_DATE = B.LAST_UPDATE_DATE;


COMMIT;
```

## How values are written

| Value | Output |
|---|---|
| `NULL` | `NULL` |
| Number | plain digits, never exponent notation (`0`, `11`, `1234.5`) |
| Text | `'...'` with `'` doubled; line breaks as `'\|\|CHR(10)\|\|'` (CRLF as `CHR(13)\|\|CHR(10)`); tabs kept |
| CLOB over 4000 bytes | `TO_CLOB('...') \|\| TO_CLOB('...')` pieces, to avoid ORA-01704 / ORA-01489 |
| `DATE` at midnight | `TO_DATE('09/03/2013', 'DD/MM/YYYY')` |
| `DATE` with a time | `TO_DATE('09/03/2013 11:42:20', 'DD/MM/YYYY HH24:MI:SS')` |
| `TIMESTAMP` | `TO_TIMESTAMP('... .FF', 'DD/MM/YYYY HH24:MI:SS.FF')` |
| `TIMESTAMP WITH TIME ZONE` | `TO_TIMESTAMP_TZ('... +03:00', 'DD/MM/YYYY HH24:MI:SS.FF TZH:TZM')` |
| `RAW` | `HEXTORAW('...')` |

## The ON clause

The match columns are chosen in this order:

1. `KEY_OVERRIDES` entry for the table (see below).
2. The table's primary key, in key order.
3. The first unique key, then the first unique index.
4. Otherwise every non-LOB column, NULL-safe
   (`(A.C = B.C OR (A.C IS NULL AND B.C IS NULL))`), and a `-- WARNING` line
   is written at the top of the script.

Key columns are left out of `UPDATE SET`; if every column is a key column,
the `WHEN MATCHED` branch is omitted.

## Settings

At the top of the script:

| Setting | Default | Meaning |
|---|---|---|
| `KEY_OVERRIDES` | empty | Match columns per table, e.g. `"DIC_EDUGATE_REPOSITORY": ["PROJECT_CODE", "STATEMENT_ID"]`. Use it for tables without a key, or when the IDE can't tell which table a query came from. |
| `EXPORT_ALL_COLUMNS` | `true` | Export every column of the row (like Toad), even if only some cells are selected. `false` exports only the selected columns, plus the key columns. |
| `INCLUDE_SCHEMA` | `false` | Write `SCHEMA.TABLE` instead of `TABLE`. |
| `DEFAULT_TABLE_NAME` | `MY_TABLE` | Table name used when the IDE can't resolve the source table. |
| `COLS_PER_LINE` | `5` | Column names per line in `INSERT (...)` / `VALUES (...)`. |
| `LITERAL_MAX_BYTES` | `4000` | CLOB values longer than this are split into `TO_CLOB` pieces. |
| `CLOB_CHUNK_CHARS` | `1000` | Characters per `TO_CLOB` piece. |

## Notes

- The table name and key come from the IDE's metadata, so the result should come
  from a single table and the data source should be introspected.
- Names that aren't plain upper-case Oracle identifiers are double-quoted.
- `SET DEFINE OFF;` keeps `&` in text from being treated as a substitution
  variable in SQL*Plus / Toad / SQL Developer.
