import { HeyzineError } from './client.mjs';
export const FACETS = ['purpose', 'course', 'link', 'source', 'published-by'];
// Heyzine stores at most 200 characters of private note (probed 2026-09-15 - 200 is accepted,
// 201 answers HTTP 500 on flipbook-design, and the async convert silently drops the title,
// tags, note and template when the note is over the cap).
export const NOTE_MAX = 200;
// Lines dropped first when a generated note would not fit, least valuable first.
export const NOTE_DROP_ORDER = ['published_by', 'source_url', 'source_name'];
export const PURPOSES = ['lead-magnet', 'course-material', 'review', 'event', 'catalog', 'other'];

export function slugValue(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function parseTags(text) {
  const list = Array.isArray(text) ? text : String(text ?? '').split(',');
  return list.map((t) => String(t).trim()).filter(Boolean);
}

export function formatTags(tags) {
  const seen = new Set();
  const out = [];
  for (const raw of parseTags(tags)) {
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out.join(',');
}

const FACET_TAG = /^([a-z0-9-]+):(.+)$/;

export function tagFacets(tags) {
  const facets = {};
  const plain = [];
  for (const tag of parseTags(tags)) {
    const m = tag.match(FACET_TAG);
    if (m && FACETS.includes(m[1])) (facets[m[1]] ||= []).push(m[2]);
    else plain.push(tag);
  }
  return { facets, plain };
}

export function mergeTags(existing, additions, { replaceFacets = [] } = {}) {
  const keep = parseTags(existing).filter((tag) => {
    const m = tag.match(FACET_TAG);
    return !(m && replaceFacets.includes(m[1]));
  });
  return formatTags([...keep, ...parseTags(additions)]);
}

// A new tag list that keeps the register's own facets, unless it names the same facet itself.
// "course:" with nothing after it takes that facet out. The plain tags are replaced by the new
// ones, and they stay when only facets are taken out, or when `extra` says that the new ones are added.
export function keepFacets(existing, tags, { extra = false } = {}) {
  const facetOf = (tag) => { const m = tag.match(/^([a-z0-9-]+):/); return m && FACETS.includes(m[1]) ? m[1] : null; };
  const typed = parseTags(tags);
  const given = new Set(typed.map(facetOf));
  const added = typed.filter((tag) => !(facetOf(tag) && tag.endsWith(':')));
  const plain = extra || (typed.length > 0 && added.length === 0);
  return formatTags([...parseTags(existing).filter((tag) => (facetOf(tag) ? !given.has(facetOf(tag)) : plain)), ...added]);
}

const NOTE_LINE = /^([a-z][a-z0-9_]*)\s*=\s*(.*)$/;

export function parseNote(text) {
  const fields = {};
  const other = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    const m = line.match(NOTE_LINE);
    if (m) fields[m[1]] = m[2].trim();
    else other.push(line);
  }
  return { fields, other };
}

export function formatNote({ fields = {}, other = [] } = {}) {
  const lines = Object.entries(fields)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .map(([k, v]) => `${k} = ${String(v).replace(/\r?\n/g, ' ').trim()}`);
  return [...lines, ...other].join('\n');
}

export function assertNote(text, where = 'private note') {
  const len = String(text ?? '').length;
  if (len > NOTE_MAX) throw new HeyzineError('validation', `${where} is ${len} characters, Heyzine keeps at most ${NOTE_MAX} - shorten it (the register trims source_url, source_name and published_by on its own)`);
  return text;
}

// Build the note and drop optional lines (NOTE_DROP_ORDER) until it fits NOTE_MAX. Returns the
// note and the names of the lines dropped so the caller can say so.
export function fitNote({ fields = {}, other = [] } = {}) {
  const kept = { ...fields };
  const dropped = [];
  let note = formatNote({ fields: kept, other });
  for (const key of NOTE_DROP_ORDER) {
    if (note.length <= NOTE_MAX) break;
    if (kept[key] === undefined) continue;
    delete kept[key];
    dropped.push(key);
    note = formatNote({ fields: kept, other });
  }
  return { note, dropped };
}

export function mergeNote(existingText, newFields = {}) {
  const { fields, other } = parseNote(existingText);
  return formatNote({ fields: { ...fields, ...newFields }, other });
}

export function buildRegister({ purpose, course, iddTo, sourceDriveId, sourceName, sourceUrl, embedded, today, extraTags = '' } = {}) {
  if (!PURPOSES.includes(purpose)) throw new Error(`purpose must be one of ${PURPOSES.join(', ')}`);
  if (!sourceDriveId && !sourceUrl) throw new Error('buildRegister needs sourceDriveId or sourceUrl');
  const tags = [`purpose:${purpose}`];
  if (course) tags.push(`course:${slugValue(course)}`);
  if (iddTo) tags.push(`link:${slugValue(iddTo)}`);
  tags.push(sourceDriveId ? 'source:drive' : 'source:url');
  tags.push('published-by:heyzine-plugin');
  const fields = {
    source_drive_id: sourceDriveId,
    source_name: sourceName,
    source_url: sourceDriveId ? undefined : sourceUrl,
    idd_to: iddTo ? slugValue(iddTo) : undefined,
    embedded: Array.isArray(embedded) ? embedded.join('; ') : embedded,
    published: today,
    published_by: 'heyzine-plugin',
  };
  const { note, dropped } = fitNote({ fields });
  return { tags: mergeTags(extraTags, tags), private_note: note, note_dropped: dropped };
}
