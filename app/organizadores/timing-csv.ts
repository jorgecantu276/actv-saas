const columns = ['folio', 'dorsal', 'estado', 'tiempo_chip', 'tiempo_oficial', 'lugar_general', 'lugar_categoria'] as const;

export const timingTemplate = columns.join(',') + '\r\n';
export const maxTimingRows = 2000;
export const maxTimingFileBytes = 512 * 1024;
export const maxTimingRevision = 2_147_483_647;

const resultStatuses = {
  finalizo: 'finished',
  no_inicio: 'dns',
  no_termino: 'dnf',
  descalificado: 'dsq',
  sin_tiempo: 'no_time',
} as const;

export type TimingInputRow = {
  folio: string;
  bib: string;
  revision: number;
  status: (typeof resultStatuses)[keyof typeof resultStatuses];
  chip_ms: number | null;
  gun_ms: number | null;
  overall_place: number | null;
  category_place: number | null;
  gender_place: null;
};

type RowIssue = { line: number; message: string };

export class TimingCsvError extends Error {}

function readRows(text: string) {
  const firstLine = text.split(/[\r\n]/, 1)[0];
  const token = firstLine.includes(';')
    ? /(?:"((?:[^"]|"")*)"|([^";\r\n]*))(\r\n|\r|\n|;|$)/y
    : /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(\r\n|\r|\n|,|$)/y;
  const delimiter = firstLine.includes(';') ? ';' : ',';
  const records: { line: number; values: string[] }[] = [];
  let position = 0;
  let current: string[] = [];
  let line = 1;
  let rowLine = 1;
  while (position < text.length || current.length) {
    token.lastIndex = position;
    const match = token.exec(text);
    if (!match) throw new TimingCsvError('Revisa las comillas en la fila ' + rowLine + ' del CSV.');
    const [, quoted, plain, separator] = match;
    const value = quoted === undefined ? plain : quoted.replaceAll('""', '"');
    current.push(value.trim());
    line += (value.match(/\r\n|\r|\n/g) ?? []).length;
    position = token.lastIndex;
    if (separator === delimiter) continue;
    if (current.some(Boolean) || records.length === 0) records.push({ line: rowLine, values: current });
    if (records.length > maxTimingRows + 1) throw new TimingCsvError('El archivo admite hasta 2,000 resultados.');
    current = [];
    rowLine = ++line;
  }
  return records;
}

function positiveInteger(value: string) {
  if (!/^\d{1,10}$/.test(value)) return null;
  const number = Number(value);
  return number > 0 && number <= maxTimingRevision ? number : null;
}

function milliseconds(value: string) {
  const parsed = /^(\d{2}):([0-5]\d):([0-5]\d)(?:[.,](\d{3}))?$/.exec(value);
  if (!parsed) return null;
  const [, hours, minutes, seconds, fraction = '0'] = parsed;
  const total = ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(fraction);
  return total > 0 ? total : null;
}

export function parseTimingCsv(text: string, revision: number) {
  if (!Number.isInteger(revision) || revision < 0 || revision > maxTimingRevision) {
    throw new TimingCsvError('Escribe un número de revisión válido.');
  }
  const records = readRows(text.replace(/^\uFEFF/, ''));
  const header = records.shift()?.values.map((column) => column.toLowerCase()) ?? [];
  if (header.length !== columns.length || !columns.every((column) => header.includes(column))) {
    throw new TimingCsvError('Las columnas del archivo no coinciden con la plantilla.');
  }
  if (!records.length) throw new TimingCsvError('Agrega al menos un resultado al archivo.');

  const rows: TimingInputRow[] = [];
  const issues: RowIssue[] = [];
  const lineNumbers: number[] = [];
  const seenFolios = new Map<string, number>();
  const seenBibs = new Map<string, number>();
  for (const { line, values } of records) {
    const issue = (message: string) => issues.push({ line, message });
    if (values.length !== columns.length) {
      issue('Revisa el número de columnas.');
      continue;
    }
    const csv = Object.fromEntries(header.map((name, index) => [name, values[index]]));
    const folio = csv.folio;
    const bib = csv.dorsal;
    const statusKey = csv.estado.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, '_');
    const status = Object.hasOwn(resultStatuses, statusKey)
      ? resultStatuses[statusKey as keyof typeof resultStatuses] : null;
    const chipMs = milliseconds(csv.tiempo_chip);
    const gunMs = milliseconds(csv.tiempo_oficial);
    const overallPlace = positiveInteger(csv.lugar_general);
    const categoryPlace = positiveInteger(csv.lugar_categoria);
    const initialIssueCount = issues.length;
    if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/.test(folio)) issue('El folio ACTV no tiene un formato válido.');
    if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/.test(bib)) issue('El dorsal no tiene un formato válido.');
    if (seenFolios.has(folio)) issue('El folio está repetido en la fila ' + seenFolios.get(folio) + '.');
    if (seenBibs.has(bib)) issue('El dorsal está repetido en la fila ' + seenBibs.get(bib) + '.');
    if (folio && !seenFolios.has(folio)) seenFolios.set(folio, line);
    if (bib && !seenBibs.has(bib)) seenBibs.set(bib, line);
    if (!status) issue('El estado no figura en la plantilla.');
    if (csv.tiempo_chip && chipMs === null) issue('El tiempo de chip no es válido.');
    if (csv.tiempo_oficial && gunMs === null) issue('El tiempo oficial no es válido.');
    if (status === 'finished' && chipMs === null && gunMs === null) issue('Un resultado finalizado necesita al menos un tiempo.');
    if (csv.lugar_general && overallPlace === null) issue('El lugar general debe ser un entero positivo.');
    if (csv.lugar_categoria && categoryPlace === null) issue('El lugar en categoría debe ser un entero positivo.');
    if (issues.length > initialIssueCount || !status) continue;
    rows.push({
      folio, bib, status, revision, chip_ms: chipMs, gun_ms: gunMs,
      overall_place: overallPlace, category_place: categoryPlace, gender_place: null,
    });
    lineNumbers.push(line);
  }
  return { rows, lineNumbers, issues };
}
