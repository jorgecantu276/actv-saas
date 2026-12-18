import { wordpressOrigin as wordpressSite } from '@/lib/wordpress-origin.mjs';

import { legacyStoryPaths } from '@/lib/legacy-story-paths.mjs';

export { wordpressSite };
export { storyHref, storyRouteSlug, storySlug } from '@/lib/legacy-story-paths.mjs';

export const wordpressPaths = {
  archive: '/eventos/',
  calendar: '/calendario/',
  clubs: '/clubs/',
  services: '/nosotros/',
  account: '/mi-cuenta-2/',
  accountSettings: '/ajustes/',
  accountDashboard: '/dashboard/',
  passwordReset: '/ajustes/lost-password/',
} as const;

export const eventProducts = [
  { title: 'Inscripciones Online de tus eventos', file: 'Registro-Online-de-tus-eventos.jpg' },
  { title: 'Playera Dry-Fit Neon Luz Negra', file: 'Whisk_87ecc8838c0b3c8be1f45abcb586b9afdr.jpeg' },
  { title: 'Playera Dry Fit', file: 'Playera-Dry-Fit.jpeg' },
  { title: 'Medalla para carrera', file: 'Medalla-para-carrera.jpeg' },
  { title: 'Dorsal Deportivo', file: 'Dorsal-Deportivo.jpeg' },
  { title: 'Arco Inflable Meta', file: 'Arco-Inflable-Meta.jpeg' },
] as const;

export const legacyRacePages = [
  { slug: 'carrera-5k-rigo-tovar', title: 'Rigo Tovar 5K' },
  { slug: 'carrera-10k-roadrunners-5ta-edicion', title: '5.ª edición RoadRunners 10K' },
  { slug: 'carrera-5k-bennigans-8va-edicion', title: '8.ª edición Bennigans 5K' },
  { slug: 'carrera-5k-8m-matamoros-2da-edicion', title: '2.ª edición 5K 8M Matamoros' },
  { slug: 'atleta-playero-5k', title: 'Atleta Playero 5K' },
  { slug: 'carrera-10k-medanos-5ta-edicion', title: '5.ª edición Médanos 10K' },
  { slug: 'carrera-5k-cts-norteno-run', title: 'CTS 5K Norteño Run' },
  { slug: 'carrera-6k-uat-corre-por-la-copa', title: 'UAT 6K Corre por la Copa' },
  { slug: 'carrera-10k-super-xhab-2026', title: 'Súper XHAB 10K 2026' },
] as const;

export const raceArchive = [
  {
    title: '10.ª edición del 5K de los Contas',
    date: '2026-05-24',
    image: '/historico/contas-5k.jpg',
    alt: 'Corredores en ruta cerca del arco azul del 5K de los Contas',
    path: legacyStoryPaths.contas,
  },
  {
    title: 'FACONSA 5K',
    date: '2026-05-10',
    image: '/historico/faconsa-5k.jpg',
    alt: 'Participantes de FACONSA reunidos con sus playeras de la carrera',
    path: legacyStoryPaths.faconsa,
  },
  {
    title: '10.ª Carrera 5K YAGEO Kemet',
    date: '2026-05-09',
    image: '/historico/yageo-kemet-5k.jpg',
    alt: 'Un corredor saluda a la cámara durante el 5K de YAGEO Kemet',
    path: legacyStoryPaths.yageo,
  },
  {
    title: 'Rigo Tovar 5K',
    date: '2026-03-29',
    image: '/historico/rigo-tovar-5k.jpg',
    alt: 'Atletas reunidos antes de la salida del Rigo Tovar 5K',
    path: legacyStoryPaths.rigo,
  },
  {
    title: '5.ª edición RoadRunners 10K',
    date: '2026-03-22',
    image: '/historico/roadrunners-salida.jpg',
    alt: 'Corredores en la línea de salida del RoadRunners 10K',
    path: legacyStoryPaths.roadrunners,
  },
  {
    title: 'Bennigans 5K',
    date: '2026-03-15',
    image: '/historico/bennigans-5k.jpg',
    alt: 'Grupo de participantes con sus dorsales antes del Bennigans 5K',
    path: legacyStoryPaths.bennigans,
  },
] as const;

const nortenoArticle = { title: 'CTS 5K Norteño Run', date: '2026-04-18', path: legacyStoryPaths.norteno };
const atletaPlayeroArticle = { title: 'Atleta Playero 5K', date: '2026-04-08', path: legacyStoryPaths.atletaPlayero };

export const additionalRaceArticles = [
  nortenoArticle,
  atletaPlayeroArticle,
  {
    title: '1.ª Expo Carreras y Runners Matamoros',
    date: '2026-03-28',
    path: legacyStoryPaths.expo,
  },
] as const;

// Match the archived registration route to coverage of the same event.
export const legacyRaceCoverage: Partial<Record<(typeof legacyRacePages)[number]['slug'], {
  title: string; path: string; image: string; alt: string; date: string;
}>> = {
  'carrera-5k-rigo-tovar': raceArchive.find(story => story.path === legacyStoryPaths.rigo),
  'carrera-10k-roadrunners-5ta-edicion': raceArchive.find(story => story.path === legacyStoryPaths.roadrunners),
  'carrera-5k-bennigans-8va-edicion': raceArchive.find(story => story.path === legacyStoryPaths.bennigans),
  'atleta-playero-5k': {
    ...atletaPlayeroArticle,
    image: '/historico/atleta-playero-podio-varonil.jpg',
    alt: 'Corredores celebran en el podio del 5K Atleta Playero',
  },
  'carrera-5k-cts-norteno-run': {
    ...nortenoArticle,
    image: '/historico/cts-norteno-ruta.jpg',
    alt: 'Corredores se preparan para la salida del CTS 5K Norteño Run',
  },
};

export const wordpressResources = [
  {
    title: 'Calendario de Matamoros',
    description: 'Consulta las sedes y distancias publicadas en el calendario local.',
    href: wordpressSite + wordpressPaths.calendar,
  },
  {
    title: 'Running Clubs',
    description: 'Visita la sección de clubes de ACTV.',
    href: wordpressSite + wordpressPaths.clubs,
  },
  {
    title: 'Servicios para eventos',
    description: 'Inscripciones, playeras, medallas, dorsales y logística de ruta.',
    href: wordpressSite + wordpressPaths.services,
  },
];

export const wordpressAccountLinks = [
  { title: 'Mi Cuenta', path: wordpressPaths.account },
  { title: 'Dashboard', path: wordpressPaths.accountDashboard },
  { title: 'Ajustes', path: wordpressPaths.accountSettings },
  { title: 'Recuperar contraseña', path: wordpressPaths.passwordReset },
];
