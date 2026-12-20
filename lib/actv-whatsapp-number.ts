/** Format contact numbers for WhatsApp using the existing ACTV local MX convention. */
export function whatsappNumber(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (phone.trim().startsWith('+') && digits.length >= 8 && digits.length <= 15) return digits;
  if (digits.length === 10) return '52' + digits;
  if ((digits.length === 12 && digits.startsWith('52')) || (digits.length === 11 && digits.startsWith('1'))) return digits;
  return null;
}
