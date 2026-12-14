"use strict";

// Core has already parsed this JSON. Locate the direct member values only,
// skipping complete strings and nested containers. This lets a numeric edit
// preserve even the exact spelling of unrelated numbers, escapes and spaces.
function members(text) {
  const tokens = /"(?:[^"\\]|\\.)*"|[{}\[\]]|[^\s,:"{}\[\]]+/g;
  const array = tokens.exec(text)[0] === "[";
  const spans = new Map();
  let token;
  while ((token = tokens.exec(text)) && token[0] !== "}" && token[0] !== "]") {
    const key = array ? String(spans.size) : JSON.parse(token[0]);
    if (spans.has(key)) throw new Error("Ambiguous source field: " + key);
    if (!array) token = tokens.exec(text);
    const start = token.index;
    let depth = 0;
    do {
      if (token[0] === "{" || token[0] === "[") depth++;
      if (token[0] === "}" || token[0] === "]") depth--;
      if (depth) token = tokens.exec(text);
    } while (depth);
    spans.set(key, { start, end: tokens.lastIndex });
  }
  return spans;
}

// The proposal resolver only replaces existing scalar values and roster
// lists. When a list changes membership, reuse retained entries by ID.
function edit(text, before, after) {
  if (before === after) return text;
  if (typeof before !== "object") return JSON.stringify(after);
  const spans = members(text);
  if (Array.isArray(before) && (before.length !== after.length || before.some((row, i) => row.id !== after[i].id))) {
    const index = new Map(before.map((row, i) => [row.id, i]));
    const rows = after.map(row => {
      const position = index.get(row.id);
      if (position === undefined) return JSON.stringify(row);
      const { start, end } = spans.get(String(position));
      return edit(text.slice(start, end), before[position], row);
    });
    return "[\n    " + rows.join(",\n    ") + "\n  ]";
  }
  let result = "";
  let offset = 0;
  for (const [key, { start, end }] of spans) {
    if (before[key] === after[key]) continue;
    result += text.slice(offset, start) + edit(text.slice(start, end), before[key], after[key]);
    offset = end;
  }
  return result + text.slice(offset);
}

function editFiles(files, current, revised) {
  for (const field of ["objectives", "balance", "deployment"]) {
    if (current[field] === revised[field]) continue;
    const key = "scenarios/" + current.manifest.id + "/" + current.manifest[field].file;
    const text = files.get(key).toString("utf8");
    files.set(key, Buffer.from(edit(text, current[field], revised[field])));
  }
}

module.exports = { editFiles };
