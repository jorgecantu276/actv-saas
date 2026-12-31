export const organizerPaneHashes = {
  summary: '#resumen',
  details: '#datos',
  publish: '#inscripcion',
  stripe: '#cobros',
} as const;

export type OrganizerPane = keyof typeof organizerPaneHashes;
export type PublicationPane = Exclude<OrganizerPane, 'summary'>;

export const organizerNavigationEvent = 'actv-organizer-navigation';

export function organizerPaneFromHash(hash: string, fallback: OrganizerPane): OrganizerPane {
  const selected = (Object.keys(organizerPaneHashes) as OrganizerPane[]).find(pane => organizerPaneHashes[pane] === hash);
  return selected ?? fallback;
}
