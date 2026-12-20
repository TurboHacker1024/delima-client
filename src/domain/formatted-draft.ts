export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!);
}

/** Apply only the formatting emitted by the Delima composer toolbar. */
export function renderFormattedDraft(draft: string) {
  let inCodeBlock = false;
  const lines = draft.split("\n").map((line) => {
    if (line === "```") {
      inCodeBlock = !inCodeBlock;
      return { body: "", html: inCodeBlock ? "<pre><code>" : "</code></pre>", fence: true };
    }
    if (inCodeBlock) return { body: line, html: escapeHtml(line) + "\n", fence: false };
    const quoted = line.startsWith("> ");
    const source = quoted ? line.slice(2) : line;
    const parts = /\*\*([^*]+)\*\*|_([^_]+)_|~~([^~]+)~~|`([^`]+)`/gu;
    const tags = ["strong", "em", "del", "code"];
    let body = "";
    let html = "";
    let offset = 0;
    for (const match of source.matchAll(parts)) {
      const index = match.index ?? 0;
      const plain = source.slice(offset, index);
      const group = match.slice(1).findIndex((value) => value !== undefined);
      const text = match[group + 1];
      const tag = tags[group];
      body += plain + text;
      html += escapeHtml(plain) + `<${tag}>${escapeHtml(text)}</${tag}>`;
      offset = index + match[0].length;
    }
    const tail = source.slice(offset);
    body += tail;
    html += escapeHtml(tail);
    return { body: quoted ? "> " + body : body, html: quoted ? `<blockquote>${html}</blockquote>` : html + "<br>", fence: false };
  });
  const html = lines.map((line) => line.html).join("").replace(/<br>$/u, "");
  return { body: lines.filter(({ fence }) => !fence).map((line) => line.body).join("\n"), html: html + (inCodeBlock ? "</code></pre>" : "") };
}
