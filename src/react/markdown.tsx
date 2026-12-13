import { Fragment, type JSX, type ReactNode } from 'react';

const SAFE_URL_RE = /^https?:\/\/\S+$/i;
const BARE_URL_RE = /^https?:\/\/[^\s<>"']+/i;
const HEADING_RE = /^[ \t]*#{1,3}[ \t]+(.+)$/;
const BULLET_RE = /^[ \t]*(?:[-*•])[ \t]+(.*)$/;
const NUMBERED_RE = /^[ \t]*\d+[.)][ \t]+(.*)$/;
const WORD_CHAR_RE = /[a-zA-Z0-9_]/;

function trimBareUrl(raw: string): string {
  let url = raw;
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?') {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url;
}

function findClosingEmphasis(text: string, start: number, marker: '*' | '_'): number {
  for (let i = start; i < text.length; i++) {
    if (text[i] !== marker) continue;
    if (/\s/.test(text[i - 1])) continue;
    if (marker === '_' && i + 1 < text.length && WORD_CHAR_RE.test(text[i + 1])) continue;
    if (i > start) return i;
  }
  return -1;
}

function parseInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = '';
  let i = 0;
  let key = 0;

  const flush = () => {
    if (buf.length > 0) {
      out.push(buf);
      buf = '';
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Inline code
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push(
          <code key={key++} className="va-md-code">
            {text.slice(i + 1, end)}
          </code>,
        );
        i = end + 1;
        continue;
      }
    }

    // Bold **...**
    if (ch === '*' && text[i + 1] === '*') {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        out.push(<strong key={key++}>{parseInline(text.slice(i + 2, end))}</strong>);
        i = end + 2;
        continue;
      }
      buf += '**';
      i += 2;
      continue;
    }

    // Italic *...* or _..._
    if ((ch === '*' || ch === '_') && i + 1 < text.length && !/\s/.test(text[i + 1]) && text[i + 1] !== ch) {
      const validOpen = ch === '*' || i === 0 || !WORD_CHAR_RE.test(text[i - 1]);
      if (validOpen) {
        const end = findClosingEmphasis(text, i + 1, ch);
        if (end !== -1) {
          flush();
          out.push(<em key={key++}>{parseInline(text.slice(i + 1, end))}</em>);
          i = end + 1;
          continue;
        }
      }
    }

    // Markdown link [text](url)
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket);
          const url = text.slice(closeBracket + 2, closeParen).trim();
          if (SAFE_URL_RE.test(url)) {
            flush();
            out.push(
              <a key={key++} href={url} target="_blank" rel="noopener noreferrer">
                {parseInline(label)}
              </a>,
            );
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Bare http(s) URL
    if ((text.startsWith('https://', i) || text.startsWith('http://', i)) && (i === 0 || !/[a-zA-Z0-9]/.test(text[i - 1]))) {
      const match = BARE_URL_RE.exec(text.slice(i));
      if (match) {
        const url = trimBareUrl(match[0]);
        if (SAFE_URL_RE.test(url)) {
          flush();
          out.push(
            <a key={key++} href={url} target="_blank" rel="noopener noreferrer">
              {url}
            </a>,
          );
          i += url.length;
          continue;
        }
      }
    }

    buf += ch;
    i++;
  }

  flush();
  return out;
}

function isBlockStart(line: string): boolean {
  return line.trimStart().startsWith('```') || HEADING_RE.test(line) || BULLET_RE.test(line) || NUMBERED_RE.test(line);
}

function parseBlocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') {
      i++;
      continue;
    }

    // Fenced code block (closed or unclosed)
    if (line.trimStart().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre key={key++} className="va-md-pre">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Heading (#, ##, ###) -> <p><strong>...</strong></p>
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      blocks.push(
        <p key={key++}>
          <strong>{parseInline(headingMatch[1])}</strong>
        </p>,
      );
      i++;
      continue;
    }

    // Bullet list
    if (BULLET_RE.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length) {
        const m = BULLET_RE.exec(lines[i]);
        if (!m) break;
        items.push(<li key={items.length}>{parseInline(m[1])}</li>);
        i++;
      }
      blocks.push(
        <ul key={key++} className="va-md-list">
          {items}
        </ul>,
      );
      continue;
    }

    // Numbered list
    if (NUMBERED_RE.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length) {
        const m = NUMBERED_RE.exec(lines[i]);
        if (!m) break;
        items.push(<li key={items.length}>{parseInline(m[1])}</li>);
        i++;
      }
      blocks.push(
        <ol key={key++} className="va-md-list">
          {items}
        </ol>,
      );
      continue;
    }

    // Paragraph (single newlines become <br/>)
    const paraNodes: ReactNode[] = [];
    let first = true;
    while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines[i])) {
      if (!first) paraNodes.push(<br key={`br-${paraNodes.length}`} />);
      paraNodes.push(<Fragment key={`ln-${paraNodes.length}`}>{parseInline(lines[i])}</Fragment>);
      first = false;
      i++;
    }
    blocks.push(<p key={key++}>{paraNodes}</p>);
  }

  return blocks;
}

export function Markdown({ text }: { text: string }): JSX.Element {
  return <div className="va-md">{parseBlocks(text ?? '')}</div>;
}
