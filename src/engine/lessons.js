// Deterministic lesson extraction from Confluence storage-format (XHTML) postmortems.
// Collects list items under headings like "Lessons learned", "Action items", "Prevention", "What we'll do differently".

const HEADING_RE = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi;
const LESSON_HEADING = /lessons?\s*learn|action\s*items?|prevent|follow[- ]?ups?|do\s+differently|takeaways?/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–' };

export function stripTags(html) {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCharCode(+e.slice(1)) : ENTITIES[e.toLowerCase()] ?? m))
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

/** @returns {string[]} lesson texts in document order, deduplicated */
export function extractLessons(storageXhtml) {
  if (!storageXhtml) return [];
  const headings = [...storageXhtml.matchAll(HEADING_RE)].map((m) => ({
    level: +m[1],
    text: stripTags(m[2]),
    start: m.index,
    end: m.index + m[0].length,
  }));

  const out = [];
  headings.forEach((h, i) => {
    if (!LESSON_HEADING.test(h.text)) return;
    const next = headings.slice(i + 1).find((n) => n.level <= h.level);
    const section = storageXhtml.slice(h.end, next ? next.start : undefined);
    for (const li of section.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
      // drop nested lists' text duplication by taking text before a nested <ul>/<ol>
      const own = li[1].split(/<(?:ul|ol)[\s>]/i)[0];
      const text = stripTags(own).replace(/^\[\s?[x ]?\s?\]\s*/i, '');
      if (text.length >= 8 && !out.includes(text)) out.push(text);
    }
  });
  return out;
}
