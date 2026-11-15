// Structured JSON logger: one JSON line per event on stdout/stderr. The server keeps no database,
// so an error is a log line and nothing else.

// Replacer for the common ways an arbitrary `fields` blob can make JSON.stringify throw:
// BigInt (TypeError: Do not know how to serialize a BigInt) and circular references (TypeError:
// Converting circular structure to JSON). Cycles are broken by substituting a marker instead of
// re-visiting an already-seen object; `seen` is fresh per stringify call via the closure below.
function safeReplacer() {
  const seen = new WeakSet();
  return function replacer(_key, value) {
    if (typeof value === 'bigint') return `${value.toString()}n`;
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) return '[Circular]';
      seen.add(value);
    }
    return value;
  };
}

// JSON.stringify that never throws, for log fields that are not guaranteed plain-JSON-safe.
function safeStringify(obj) {
  try {
    return JSON.stringify(obj, safeReplacer());
  } catch {
    // Serialization itself failed even with the replacer (e.g. a getter that throws) -- fall back
    // to a minimal, always-serializable line so a bad payload can never take down the caller.
    try {
      return JSON.stringify({ error: '<unserializable>' });
    } catch {
      return '{"error":"<serialization failed>"}';
    }
  }
}

function emit(level, msg, fields) {
  // Spread caller fields first so the reserved keys always win: a field named `level`, `ts` or
  // `msg` must not be able to spoof or overwrite the log line's own metadata.
  let line;
  try {
    line = safeStringify({ ...fields, level, ts: new Date().toISOString(), msg });
  } catch {
    // Even the spread can throw (a hostile getter on `fields`); logging must never take the caller down.
    line = safeStringify({ level, ts: new Date().toISOString(), msg, fields: '<unreadable>' });
  }
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export function info(msg, fields = {}) { emit('info', msg, fields); }
export function warn(msg, fields = {}) { emit('warn', msg, fields); }

export function error(msg, fields = {}) { emit('error', msg, fields); }
