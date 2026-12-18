/*
 * Toad-style Oracle MERGE extractor for DataGrip / IntelliJ IDEA.
 *
 * Install: put this file in
 *   Scratches and Consoles > Extensions > Database Tools and SQL > data > extractors
 * then pick "toad_merge.sql" in the result grid's extractor drop-down
 * (or Export Data / Copy As).
 *
 * Output per row:
 *   MERGE INTO <TABLE> A USING (SELECT <value> as <COL>, ... FROM DUAL) B
 *   ON (A.<pk> = B.<pk> and ...)
 *   WHEN NOT MATCHED THEN INSERT (...) VALUES (...)
 *   WHEN MATCHED THEN UPDATE SET <every non-key column>;
 * wrapped in SET DEFINE OFF; ... COMMIT;
 *
 * Context bindings provided by the IDE:
 *   COLUMNS, ALL_COLUMNS, ROWS, OUT, FORMATTER, TRANSPOSED, TABLE, DIALECT, PROJECT
 */

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

// ---------------------------------------------------------------- settings --

// Key columns per table, for tables with no primary key / unique key, or when
// the IDE can't tell which table the result came from. Upper-case names.
KEY_OVERRIDES = [
    // "DIC_EDUGATE_REPOSITORY": ["PROJECT_CODE", "STATEMENT_ID"],
]

// true: every column of the result is exported, even if only some cells are
// selected (like Toad). false: only the selected columns (+ key columns).
EXPORT_ALL_COLUMNS = true

// Prefix the table name with its schema (Toad doesn't).
INCLUDE_SCHEMA = false

// Used when the IDE can't resolve the source table at all.
DEFAULT_TABLE_NAME = "MY_TABLE"

COLS_PER_LINE = 5       // column names per line in INSERT ( ... ) / VALUES ( ... )
LITERAL_MAX_BYTES = 4000 // longer CLOB values are emitted as TO_CLOB(...) || TO_CLOB(...)
CLOB_CHUNK_CHARS = 1000  // chars per TO_CLOB piece (<= 4000 bytes even for 4-byte chars)

NL = "\n"
INDENT = "  "

DATE_FMT = DateTimeFormatter.ofPattern("dd/MM/yyyy")
DATETIME_FMT = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm:ss")

// ------------------------------------------------------------------ helpers --

def ident(String name) {
    name ==~ /[A-Z][A-Z0-9_\$#]*/ ? name : '"' + name.replace('"', '""') + '"'
}

def tableName() {
    if (TABLE == null) return DEFAULT_TABLE_NAME
    def name = ident(TABLE.getName())
    if (INCLUDE_SCHEMA) {
        try {
            def schema = TABLE.getDasParent()?.getName()
            if (schema) name = ident(schema) + "." + name
        } catch (Throwable ignored) {}
    }
    name
}

// Column data types as declared in the table (DATE vs TIMESTAMP, CLOB ...).
def tableColumnTypes() {
    def types = [:]
    if (TABLE == null) return types
    try {
        com.intellij.database.util.DasUtil.getColumns(TABLE).each { col ->
            def typeName = null
            try { typeName = col.getDasType().toDataType().typeName } catch (Throwable ignored) {}
            if (typeName == null) {
                try { typeName = col.getDataType().typeName } catch (Throwable ignored) {}
            }
            if (typeName != null) types[col.getName().toUpperCase()] = typeName.toUpperCase()
        }
    } catch (Throwable ignored) {}
    types
}

// Primary key columns; else the first unique key / unique index; else null.
def tableKeyColumns() {
    def override = TABLE == null ? null : KEY_OVERRIDES[TABLE.getName().toUpperCase()]
    if (override) return override.collect { it.toUpperCase() }
    if (TABLE == null) return null
    try {
        def du = com.intellij.database.util.DasUtil
        def pk = du.getPrimaryKey(TABLE)
        if (pk != null) {
            def names = pk.getColumnsRef().names().toList()
            if (names) return names.collect { it.toUpperCase() }
        }
        def uk = du.getTableKeys(TABLE).find { !it.isPrimary() }
        if (uk != null) {
            def names = uk.getColumnsRef().names().toList()
            if (names) return names.collect { it.toUpperCase() }
        }
        def ux = du.getIndices(TABLE).find { it.isUnique() }
        if (ux != null) {
            def names = ux.getColumnsRef().names().toList()
            if (names) return names.collect { it.toUpperCase() }
        }
    } catch (Throwable ignored) {}
    null
}

def typeOf(row, column, value) {
    def t = COLUMN_TYPES[column.name().toUpperCase()]
    if (t) return t
    try { t = FORMATTER.getTypeName(value, column) } catch (Throwable ignored) {}
    if (!t) {
        try { t = FORMATTER.getTypeName(row, column) } catch (Throwable ignored) {}
    }
    (t ?: "").toString().toUpperCase()
}

def isLobType(String type) {
    type.contains("LOB") || type == "LONG" || type.startsWith("LONG ") || type == "XMLTYPE"
}

def utf8Length(String s) { s.getBytes("UTF-8").length }

// 'text' with ' doubled and line breaks as '||CHR(10)||' / '||CHR(13)||'
def quote(String s) {
    def sb = new StringBuilder("'")
    for (int i = 0; i < s.length(); i++) {
        char ch = s.charAt(i)
        if (ch == (char) '\'') sb.append("''")
        else if (ch == (char) '\n') sb.append("'||CHR(10)||'")
        else if (ch == (char) '\r') sb.append("'||CHR(13)||'")
        else sb.append(ch)
    }
    def lit = sb.append("'").toString()
    // drop empty pieces: '...'||CHR(13)||''||CHR(10)||'...' -> '...'||CHR(13)||CHR(10)||'...'
    lit = lit.replace("||''||", "||")
    if (lit.startsWith("''||")) lit = lit.substring(4)
    if (lit.endsWith("||''")) lit = lit.substring(0, lit.length() - 4)
    lit == "''" ? "NULL" : lit
}

def chunks(String s, int size) {
    def parts = []
    int i = 0
    while (i < s.length()) {
        int end = Math.min(i + size, s.length())
        if (end < s.length() && Character.isHighSurrogate(s.charAt(end - 1))) end--
        parts << s.substring(i, end)
        i = end
    }
    parts
}

def stringLiteral(String s, String type) {
    if (isLobType(type) && utf8Length(s) > LITERAL_MAX_BYTES) {
        return chunks(s, CLOB_CHUNK_CHARS).collect { "TO_CLOB(" + quote(it) + ")" }.join(NL + INDENT + "|| ")
    }
    quote(s)
}

def numberLiteral(Number n) {
    if (n instanceof BigDecimal) return n.toPlainString()
    if (n instanceof Double || n instanceof Float) {
        if (n.isNaN() || n.isInfinite()) return n.toString()
        return new BigDecimal(n.toString()).toPlainString()
    }
    n.toString()
}

def parseDateTime(String s) {
    def str = s.trim()
    for (p in ["yyyy-MM-dd HH:mm:ss.SSSSSSSSS", "yyyy-MM-dd HH:mm:ss.SSSSSS", "yyyy-MM-dd HH:mm:ss.SSS",
               "yyyy-MM-dd HH:mm:ss.S", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm"]) {
        try { return LocalDateTime.parse(str, DateTimeFormatter.ofPattern(p)) } catch (Throwable ignored) {}
    }
    try { return LocalDate.parse(str).atStartOfDay() } catch (Throwable ignored) {}
    null
}

def fraction(int nanos) {
    def f = String.format("%09d", nanos)
    f.endsWith("000") ? f.substring(0, 6) : f
}

// TO_DATE / TO_TIMESTAMP / TO_TIMESTAMP_TZ, or null if the value isn't a date.
def dateLiteral(value, String type) {
    LocalDateTime ldt = null
    def offset = null
    try {
        if (value instanceof java.sql.Timestamp) ldt = value.toLocalDateTime()
        else if (value instanceof java.sql.Date) ldt = value.toLocalDate().atStartOfDay()
        else if (value instanceof java.sql.Time) ldt = value.toLocalTime().atDate(LocalDate.of(1970, 1, 1))
        else if (value instanceof java.util.Date) ldt = LocalDateTime.ofInstant(value.toInstant(), ZoneId.systemDefault())
        else if (value instanceof LocalDateTime) ldt = value
        else if (value instanceof LocalDate) ldt = value.atStartOfDay()
        else if (value instanceof OffsetDateTime) { ldt = value.toLocalDateTime(); offset = value.getOffset() }
        else if (value instanceof ZonedDateTime) { ldt = value.toLocalDateTime(); offset = value.getOffset() }
        else ldt = parseDateTime(value.toString())
    } catch (Throwable ignored) {}
    if (ldt == null) return null

    if (type.startsWith("TIMESTAMP")) {
        def text = ldt.format(DATETIME_FMT) + "." + fraction(ldt.getNano())
        if (offset != null && type.contains("TIME ZONE") && !type.contains("LOCAL")) {
            def tz = offset.getId() == "Z" ? "+00:00" : offset.getId()
            return "TO_TIMESTAMP_TZ('" + text + " " + tz + "', 'DD/MM/YYYY HH24:MI:SS.FF TZH:TZM')"
        }
        return "TO_TIMESTAMP('" + text + "', 'DD/MM/YYYY HH24:MI:SS.FF')"
    }
    if (ldt.toLocalTime().toSecondOfDay() == 0) {
        return "TO_DATE('" + ldt.format(DATE_FMT) + "', 'DD/MM/YYYY')"
    }
    "TO_DATE('" + ldt.format(DATETIME_FMT) + "', 'DD/MM/YYYY HH24:MI:SS')"
}

def valueLiteral(row, column) {
    def value = row.value(column)
    if (value == null) return "NULL"
    def type = typeOf(row, column, value)

    if (value instanceof Number) return numberLiteral(value)
    if (value instanceof Boolean) return value ? "1" : "0"
    if (value instanceof byte[]) return "HEXTORAW('" + value.encodeHex().toString().toUpperCase() + "')"

    if (type == "DATE" || type.startsWith("TIMESTAMP")
            || value instanceof java.util.Date || value instanceof java.time.temporal.Temporal) {
        def d = dateLiteral(value, type)
        if (d != null) return d
    }

    if (value instanceof String) return stringLiteral(value, type)

    def text = FORMATTER.format(row, column)
    def isString = true
    try { isString = FORMATTER.isStringLiteral(value, column) } catch (Throwable ignored) {}
    isString ? stringLiteral(text, type) : text
}

def wrapNames(List<String> names) {
    names.collate(COLS_PER_LINE).collect { INDENT + it.join(", ") }.join(", " + NL)
}

// --------------------------------------------------------------- statement --

def record(List columns, List<String> keyNames, boolean nullSafeKeys, row) {
    def names = columns.collect { ident(it.name()) }

    OUT.append("MERGE INTO ").append(TABLE_NAME).append(" A USING").append(NL)
    OUT.append(" (SELECT").append(NL)
    columns.eachWithIndex { col, i ->
        OUT.append(INDENT).append(valueLiteral(row, col)).append(" as ").append(names[i])
        OUT.append(i < columns.size() - 1 ? "," : "").append(NL)
    }
    OUT.append(INDENT).append("FROM DUAL) B").append(NL)

    def on = keyNames.collect { k ->
        def c = ident(k)
        nullSafeKeys
            ? "(A.$c = B.$c OR (A.$c IS NULL AND B.$c IS NULL))"
            : "A.$c = B.$c"
    }
    OUT.append("ON (").append(on.join(" and ")).append(")").append(NL)

    OUT.append("WHEN NOT MATCHED THEN ").append(NL)
    OUT.append("INSERT (").append(NL).append(wrapNames(names)).append(")").append(NL)
    OUT.append("VALUES (").append(NL).append(wrapNames(names.collect { "B." + it })).append(")")

    def updates = columns.findAll { !keyNames.contains(it.name().toUpperCase()) }
                         .collect { def c = ident(it.name()); INDENT + "A.$c = B.$c" }
    if (updates) {
        OUT.append(NL).append("WHEN MATCHED THEN").append(NL)
        OUT.append("UPDATE SET ").append(NL).append(updates.join("," + NL))
    }
    OUT.append(";").append(NL).append(NL).append(NL)
}

// -------------------------------------------------------------------- main --

TABLE_NAME = tableName()
COLUMN_TYPES = tableColumnTypes()

def columns = (EXPORT_ALL_COLUMNS ? ALL_COLUMNS : COLUMNS).toList()
def byName = columns.collectEntries { [(it.name().toUpperCase()): it] }

def keyNames = tableKeyColumns()
def nullSafeKeys = false
def warning = null

if (keyNames && !EXPORT_ALL_COLUMNS) {
    // make sure the key columns are part of the statement
    ALL_COLUMNS.each { c ->
        def n = c.name().toUpperCase()
        if (keyNames.contains(n) && !byName.containsKey(n)) { columns << c; byName[n] = c }
    }
    columns = ALL_COLUMNS.findAll { byName.containsKey(it.name().toUpperCase()) }.toList()
}
if (keyNames && !keyNames.every { byName.containsKey(it) }) {
    warning = "key columns " + keyNames.join(", ") + " are not all in the result"
    keyNames = null
}
if (!keyNames) {
    keyNames = columns.findAll { !isLobType(COLUMN_TYPES[it.name().toUpperCase()] ?: "") }
                      .collect { it.name().toUpperCase() }
    nullSafeKeys = true
    warning = (warning ? warning + "; " : "no primary key found for " + TABLE_NAME + "; ") +
              "matching on every non-LOB column (set KEY_OVERRIDES in the extractor to fix)"
}

if (warning) OUT.append("-- WARNING: ").append(warning).append(NL)
OUT.append("SET DEFINE OFF;").append(NL)
ROWS.each { row -> record(columns, keyNames, nullSafeKeys, row) }
OUT.append("COMMIT;").append(NL)
