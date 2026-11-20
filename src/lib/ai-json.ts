/**
 * ai-json.ts — parses the JSON a chat model returns (pure, no I/O).
 * Strips markdown fences and repairs a reply that was cut off at the token
 * limit, so a long answer does not fail with "Unterminated string in JSON".
 */

export function cleanAndExtractJson(content: string): any {
  let cleaned = String(content || "").trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
  }
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && (firstBrace > 0 || lastBrace < cleaned.length - 1)) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  try {
    return JSON.parse(cleaned);
  } catch (err) {
    // A reply that hit the token limit stops mid-string ("Unterminated string
    // in JSON"). Close what is open and keep the complete fields.
    const repaired = repairTruncatedJson(String(content || "").slice(Math.max(0, firstBrace)));
    if (repaired !== null) return repaired;
    throw err;
  }
}

/**
 * Best-effort repair of JSON that was cut off: drops a dangling partial value,
 * closes an open string, then closes every open array / object. Returns null
 * when the result still does not parse.
 */
export function repairTruncatedJson(text: string): any | null {
  const src = text.replace(/\s*```\s*$/, "");
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of src) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if ((ch === "}" || ch === "]") && stack.length) stack.pop();
  }
  const attempts: string[] = [];
  const closeAll = (s: string) => s + stack.slice().reverse().join("");
  if (inString) attempts.push(closeAll(src + '"'));
  attempts.push(closeAll(src));
  // Drop the last, incomplete member: everything after the final comma.
  const cut = src.lastIndexOf(",");
  if (cut > 0) {
    const head = src.slice(0, cut);
    const s2: string[] = [];
    let str = false;
    let esc = false;
    for (const ch of head) {
      if (str) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') str = false;
        continue;
      }
      if (ch === '"') str = true;
      else if (ch === "{" || ch === "[") s2.push(ch === "{" ? "}" : "]");
      else if ((ch === "}" || ch === "]") && s2.length) s2.pop();
    }
    if (!str) attempts.push(head + s2.slice().reverse().join(""));
  }
  for (const attempt of attempts) {
    try {
      const value = JSON.parse(attempt);
      if (value && typeof value === "object") return value;
    } catch {
      /* try the next shape */
    }
  }
  return null;
}
