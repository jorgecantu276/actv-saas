import { flyerCalendar2027 } from './flyer-calendar';
import archive from './legacy-calendar-2026.json';
import { legacyStoryPaths } from './legacy-story-paths.mjs';

export const editionHref = (id: string) => '/carreras/edicion/' + encodeURIComponent(id);
export const communityEditionId = (id: string) => 'comunidad-' + id;
export const eventEditionId = (id: string) => 'evento-' + id;

function slug(text: string) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function flyerEditionId(date: string, name: string) {
  return 'cartel-' + date + '-' + slug(name);
}

export const flyerEditions = flyerCalendar2027.flatMap(({events}, month) => events.map(([day,title]) => {
  const date = '2027-' + String(month + 1).padStart(2, '0') + '-' + day;
  return { id: flyerEditionId(date, title), date, name: title.replace(/\*$/, ''), tentative: title.endsWith('*') };
}));

const archivedStories: Record<string, string> = {
  'Carrera-5k-Bennigans.jpg': legacyStoryPaths.bennigans,
  'RoadRunners-10k.jpg': legacyStoryPaths.roadrunners,
  'Carrera-5K-Rigo-Es-Amor.jpg': legacyStoryPaths.rigo,
  'Atleta-Playero-5k-Matamoros.jpg': legacyStoryPaths.atletaPlayero,
  'Carrera-5K-CTS-.jpg': legacyStoryPaths.norteno,
};

export const archivedEditions = archive.months.flatMap(month => month.races.map(race => {
  const file = race.poster.split('/').at(-1)!;
  return { ...race, id: 'archivo-2026-' + slug(file.replace(/\.jpg$/i, '')), story: archivedStories[file] };
}));
export const staticEditionIds = [...archivedEditions, ...flyerEditions].map(edition => edition.id);
