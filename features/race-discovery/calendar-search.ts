function normalize(value: string) {
  return value.toLocaleLowerCase('es-MX').normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

export function calendarSearchTerms(search: string) {
  return normalize(search).split(/\s+/).filter(Boolean);
}

export function calendarMatches(terms: string[], ...fields: (string | null | undefined)[]) {
  if (!terms.length) return true;
  const searchable = normalize(fields.filter(Boolean).join(' '));
  return terms.every(term => searchable.includes(term));
}
