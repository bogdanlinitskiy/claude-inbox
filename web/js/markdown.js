'use strict';

// Claude writes Markdown. This draws the part of it that Claude uses in a reply: headings, lists, code, tables,
// quotes, bold, italics and links. Every piece of text is escaped before any tag is added, so a reply cannot put
// markup of its own on the page; anything not recognized stays as it was written.

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;
const BULLET = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

// inline draws one run of text. Code is taken out first, so nothing inside it is read as Markdown.
function inline(text) {
  return text.split(/(`+[^`]+`+)/).map((part, i) => {
    if (i % 2) return `<code>${esc(part.replace(/^`+ ?| ?`+$/g, ''))}</code>`;
    return esc(part)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
      .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])[*_](\S(?:[^*_]*\S)?)[*_](?=$|[\s).,;:!?])/g, '$1<em>$2</em>');
  }).join('');
}

// listHtml draws the list items of lines, an indented one as a list inside the item before it.
function listHtml(items, quote) {
  const base = items[0].indent;
  const tag = items[0].n === undefined ? 'ul' : 'ol';
  const start = tag === 'ol' && items[0].n !== '1' ? ` start="${Number(items[0].n)}"` : '';
  let html = '';
  for (let i = 0; i < items.length;) {
    let end = i + 1;
    while (end < items.length && items[end].indent > base) end++;
    html += `<li>${quoteButton(quote)}${inline(items[i].text)}${end > i + 1 ? listHtml(items.slice(i + 1, end), quote) : ''}</li>`;
    i = end;
  }
  return `<${tag}${start}>${html}</${tag}>`;
}

const cells = row => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));

// quoteButton is the hover button that puts its line, a paragraph, a list item or a table row, into the message box
// as a quote (quoteLine in reply.js). It has no text of its own, so the line's text stays what it was.
const quoteButton = tab => (tab === null ? '' : `<button type="button" class="btn quiet icon quote" data-act="quote" title="Quote this line" aria-label="Quote this line"${tab}>${icon('quote')}</button>`);

function tableHtml(rows, quote) {
  // The button sits in the last cell, which is where the row ends.
  const line = (row, tag, button = '') => {
    const cs = cells(row);
    return `<tr>${cs.map((c, i) => `<${tag}>${inline(c)}${i === cs.length - 1 ? button : ''}</${tag}>`).join('')}</tr>`;
  };
  const body = rows.slice(2).map(r => line(r, 'td', quoteButton(quote))).join('');
  return `<div class="table"><table><thead>${line(rows[0], 'th')}</thead><tbody>${body}</tbody></table></div>`;
}

// markdown(text, quote): a reply of Claude's passes quote, the extra attributes of its quote buttons (' tabindex="-1"'
// keeps an older reply out of the tab order); null draws none.
function markdown(text, quote = null) {
  const lines = text.split('\n');
  const out = [];
  let i = 0;
  // take collects the lines from i on that ok accepts.
  const take = ok => {
    const from = i;
    while (i < lines.length && ok(lines[i], i)) i++;
    return lines.slice(from, i);
  };
  const tableAt = n => lines[n].includes('|') && n + 1 < lines.length && lines[n + 1].includes('|') && TABLE_RULE.test(lines[n + 1]);
  const starts = n => FENCE.test(lines[n]) || HEADING.test(lines[n]) || BULLET.test(lines[n]) || RULE.test(lines[n]) || /^\s*>/.test(lines[n]) || tableAt(n);
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(FENCE)?.[1];
    if (!line.trim()) {
      i++;
    } else if (fence) {
      i++;
      const code = take(l => !l.trim().startsWith(fence));
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    } else if (RULE.test(line)) {
      i++;
      out.push('<hr>');
    } else if (HEADING.test(line)) {
      i++;
      const [, marks, title] = line.match(HEADING);
      out.push(marks.length < 3 ? `<h3>${inline(title)}</h3>` : `<h4>${inline(title)}</h4>`);
    } else if (tableAt(i)) {
      out.push(tableHtml(take(l => l.includes('|')), quote));
    } else if (/^\s*>/.test(line)) {
      out.push(`<blockquote>${markdown(take(l => /^\s*>/.test(l)).map(l => l.replace(/^\s*> ?/, '')).join('\n'))}</blockquote>`);
    } else if (BULLET.test(line)) {
      const items = [];
      // A line under an item that is not an item of its own goes on with it.
      for (const l of take(l => BULLET.test(l) || (/^\s+\S/.test(l) && !FENCE.test(l)))) {
        const m = l.match(BULLET);
        if (m) items.push({ indent: m[1].length, n: m[2], text: m[3] });
        else items.at(-1).text += ` ${l.trim()}`;
      }
      out.push(listHtml(items, quote));
    } else {
      out.push(`<p>${quoteButton(quote)}${take((l, n) => l.trim() && (n === i || !starts(n))).map(inline).join('<br>')}</p>`);
    }
  }
  return out.join('');
}
