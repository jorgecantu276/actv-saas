export const calendarFlyerBucket = 'calendar-flyers';

export const calendarStatuses = {
  scheduled: 'Programada',
  tentative: 'Por confirmar',
  postponed: 'Aplazada',
  cancelled: 'Cancelada',
} as const;

export type CommunityEvent = {
  id: string;
  name: string;
  event_date: string;
  organizer: string | null;
  venue: string | null;
  distance: string | null;
  status: keyof typeof calendarStatuses;
  flyer_path: string | null;
  linked_event_id: string | null;
};
