import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './markdown.tsx';

function render(text: string): string {
  return renderToStaticMarkup(createElement(Markdown, { text }));
}

describe('Markdown', () => {
  it('renders paragraphs separated by blank lines and single newlines as <br/>', () => {
    const html = render('First line\nSecond line\n\nNext para');
    expect(html).toBe('<div class="va-md"><p>First line<br/>Second line</p><p>Next para</p></div>');
  });

  it('renders bullet and numbered lists with va-md-list class', () => {
    const html = render('- one\n* two\n• three\n\n1. alpha\n2) beta');
    expect(html).toBe(
      '<div class="va-md">' +
        '<ul class="va-md-list"><li>one</li><li>two</li><li>three</li></ul>' +
        '<ol class="va-md-list"><li>alpha</li><li>beta</li></ol>' +
        '</div>',
    );
  });

  it('renders bold, italic, and inline code', () => {
    const html = render('**bold** and *star* and _under_ and `code`');
    expect(html).toBe('<div class="va-md"><p><strong>bold</strong> and <em>star</em> and <em>under</em> and <code class="va-md-code">code</code></p></div>');
  });

  it('leaves snake_case identifiers untouched', () => {
    const html = render('Use my_snake_case_var and foo_bar here.');
    expect(html).toBe('<div class="va-md"><p>Use my_snake_case_var and foo_bar here.</p></div>');
  });

  it('renders markdown links with https/http safely in a new tab', () => {
    const html = render('See [docs](https://example.com/docs) for details.');
    expect(html).toBe('<div class="va-md"><p>See <a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">docs</a> for details.</p></div>');
  });

  it('renders bare URLs without including trailing punctuation', () => {
    const html = render('Visit https://example.com/path. Or (http://example.com/a)');
    expect(html).toBe(
      '<div class="va-md"><p>Visit <a href="https://example.com/path" target="_blank" rel="noopener noreferrer">https://example.com/path</a>. Or (<a href="http://example.com/a" target="_blank" rel="noopener noreferrer">http://example.com/a</a>)</p></div>',
    );
  });

  it('keeps javascript:, data:, and relative links as plain text', () => {
    const html = render('[bad](javascript:alert(1)) [d](data:text/html,hi) [rel](/local)');
    expect(html).not.toContain('<a ');
    expect(html).toContain('[bad](javascript:alert(1))');
    expect(html).toContain('[d](data:text/html,hi)');
    expect(html).toContain('[rel](/local)');
  });

  it('escapes raw HTML such as <script> tags', () => {
    const html = render('<script>alert("xss")</script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  });

  it('handles unclosed bold markers without throwing', () => {
    const html = render('Streaming **partial bold');
    expect(html).toBe('<div class="va-md"><p>Streaming **partial bold</p></div>');
  });

  it('handles unclosed fenced code blocks without throwing', () => {
    const html = render('```ts\nconst **x** = 1;\nlet y = 2;');
    expect(html).toBe('<div class="va-md"><pre class="va-md-pre"><code>const **x** = 1;\nlet y = 2;</code></pre></div>');
  });

  it('renders #, ##, ### headings as <p><strong>…</strong></p>', () => {
    const html = render('# One\n## Two\n### Three');
    expect(html).toBe('<div class="va-md"><p><strong>One</strong></p><p><strong>Two</strong></p><p><strong>Three</strong></p></div>');
    expect(html).not.toMatch(/<h[1-6]/);
  });

  it('keeps fenced code block contents verbatim without inline parsing', () => {
    const html = render('```\n**not bold** and https://example.com\n```');
    expect(html).toBe('<div class="va-md"><pre class="va-md-pre"><code>**not bold** and https://example.com</code></pre></div>');
  });
});
