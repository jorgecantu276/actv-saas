function normalize(value: string) {
  return value.toLocaleLowerCase('es-MX').normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/(\d+)\s*k(?:m)?\b/g, '$1k');
}

export function calendarSearchTerms(search: string) {
  return normalize(search).split(/\s+/).filter(Boolean);
}

export function calendarMatches(terms: string[], ...fields: (string | null | undefined)[]) {
  if (!terms.length) return true;
  const searchable = normalize(fields.filter(Boolean).join(' '));
  const words = searchable.split(/[^a-z0-9]+/);
  return terms.every(term => /^\d+k$/.test(term) ? words.includes(term) : searchable.includes(term));
}
