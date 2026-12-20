function civilParts(value?: string) {
  const parts = value?.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/);
  if (!parts) return null;
  const [, yearText, monthText, dayText] = parts;
  const date = new Date(yearText + '-' + monthText + '-' + dayText + 'T00:00:00Z');
  const [year, month, day] = [Number(yearText), Number(monthText), Number(dayText)];
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day
    ? { year, month, day } : null;
}

export function ageOnCivilDate(birthDate?: string, eventDate?: string) {
  const birth = civilParts(birthDate);
  const event = civilParts(eventDate);
  if (!birth || !event) return null;
  const beforeBirthday = event.month < birth.month || (event.month === birth.month && event.day < birth.day);
  const age = event.year - birth.year - Number(beforeBirthday);
  return age >= 0 ? age : null;
}
