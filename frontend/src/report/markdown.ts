function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function inlineMarkdown(text: string): string {
  let source = escapeHtml(text);
  const codeSpans: string[] = [];
  source = source.replace(/`([^`]+)`/g, (_match, code: string) => {
    codeSpans.push(`<code>${code}</code>`);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });
  source = source.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, url: string) => {
    const rawUrl = url.replace(/&amp;/g, '&');
    if (/^(https?:\/\/|mailto:|\/)/i.test(rawUrl)) {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }
    return label;
  });
  source = source.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  source = source.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  source = source.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  source = source.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  source = source.replace(/(^|\s)_([^_\n]+)_/g, '$1<em>$2</em>');
  source = source.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => codeSpans[Number(index)] ?? '');
  return source;
}

/**
 * Small, safe Markdown subset for documentation: escapes HTML first, then supports headings,
 * bold/italic/strikethrough, inline code, fenced code, lists, blockquotes, links and paragraphs.
 */
export function renderMarkdown(markdown: string | undefined | null): string {
  if (!markdown || !markdown.trim()) return '';
  const lines = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  const closeList = () => {
    if (list) {
      out.push(`</${list}>`);
      list = null;
    }
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      closeList();
      const lang = trimmed.slice(3).trim();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith('```')) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      out.push(
        `<pre><code${lang ? ` class="language-${escapeHtml(lang)}"` : ''}>${escapeHtml(
          code.join('\n'),
        )}</code></pre>`,
      );
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1].length;
      out.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }
    if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
      closeList();
      out.push('<hr>');
      index += 1;
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      if (list !== 'ul') {
        closeList();
        out.push('<ul>');
        list = 'ul';
      }
      out.push(`<li>${inlineMarkdown(line.replace(/^\s*[-*+]\s+/, ''))}</li>`);
      index += 1;
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      if (list !== 'ol') {
        closeList();
        out.push('<ol>');
        list = 'ol';
      }
      out.push(`<li>${inlineMarkdown(line.replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
      index += 1;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      closeList();
      out.push(`<blockquote>${inlineMarkdown(line.replace(/^\s*>\s?/, ''))}</blockquote>`);
      index += 1;
      continue;
    }
    if (trimmed === '') {
      closeList();
      index += 1;
      continue;
    }
    closeList();
    const buffer = [line];
    index += 1;
    while (
      index < lines.length &&
      lines[index].trim() !== '' &&
      !/^(\s*[-*+]\s+|\s*\d+[.)]\s+|#{1,6}\s+|```|\s*>\s?)/.test(lines[index])
    ) {
      buffer.push(lines[index]);
      index += 1;
    }
    out.push(`<p>${buffer.map(inlineMarkdown).join('<br>')}</p>`);
  }
  closeList();
  return out.join('\n');
}
