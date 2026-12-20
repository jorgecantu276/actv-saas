export type QuoteRequest = {
  id: string;
  name: string;
  company: string;
  email: string;
  phone: string;
  event_name: string;
  event_date: string | null;
  attendees: number;
  details: string;
  created_at: string;
  archived_at?: string | null;
  archive_reason?: string | null;
};
