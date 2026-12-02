// Minimal helpers for Atlassian Document Format (Jira v3 descriptions/comments).

/** Flatten an ADF document to plain text (paragraphs separated by newlines). */
export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'mention') return node.attrs?.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const inner = (node.content ?? []).map(adfToText).join(node.type === 'doc' || node.type?.endsWith('List') ? '\n' : '');
  return ['paragraph', 'heading', 'listItem', 'codeBlock'].includes(node.type) ? `${inner}\n` : inner;
}

/** Build an ADF doc from plain text; blank-line separated paragraphs, "- " lines become a bullet list. */
export function textToAdf(text = '') {
  const content = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n').filter(Boolean);
    if (lines.length && lines.every((l) => l.startsWith('- '))) {
      content.push({
        type: 'bulletList',
        content: lines.map((l) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: l.slice(2) }] }] })),
      });
    } else if (lines.length) {
      content.push({ type: 'paragraph', content: [{ type: 'text', text: lines.join(' ') }] });
    }
  }
  return { type: 'doc', version: 1, content };
}

/** ADF paragraph mentioning a user followed by text. */
export function mentionAdf(accountId, displayName, text) {
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { id: accountId, text: `@${displayName}` } },
          { type: 'text', text: ` ${text}` },
        ],
      },
    ],
  };
}
