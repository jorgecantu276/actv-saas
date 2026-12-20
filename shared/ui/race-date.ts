const raceDateFormatter = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'long', timeZone: 'UTC',
});

export function raceDate(date: string) {
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) ? raceDateFormatter.format(timestamp) : date;
}
