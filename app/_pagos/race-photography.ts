export type EditorialPhoto = { src: string; alt: string; caption: string };

export const actvPhotography = {
  startingLine: {
    src: '/historico/contas-salida.jpg',
    alt: 'Corredores saliendo juntos en el 5K de los Contas, en Matamoros',
    caption: 'Salida del 5K de los Contas · Archivo ACTV',
  },
  runners: {
    src: '/actv-corredores-matamoros.jpg',
    alt: 'Dos corredores en ruta durante una carrera en Matamoros',
    caption: 'Matamoros, Tamaulipas · Archivo ACTV',
  },
  community: {
    src: '/historico/faconsa-5k.jpg',
    alt: 'Participantes reunidos con sus playeras del 5K FACONSA',
    caption: 'Comunidad del 5K FACONSA · Archivo ACTV',
  },
  podium: {
    src: '/historico/atleta-playero-podio.jpg',
    alt: 'Tres corredoras celebran en el podio del 5K Atleta Playero',
    caption: 'Podio del 5K Atleta Playero · Archivo ACTV',
  },
  expo: {
    src: '/historico/expo-runners-stand.jpg',
    alt: 'Participantes en la Expo Carreras y Runners en Matamoros',
    caption: 'Expo Carreras y Runners · Archivo ACTV',
  },
  norteno: {
    src: '/historico/cts-norteno-ruta.jpg',
    alt: 'Participantes calentando juntos antes del CTS 5K Norteño Run',
    caption: 'CTS 5K Norteño Run · Archivo ACTV',
  },
  roadRunners: {
    src: '/historico/roadrunners-salida.jpg',
    alt: 'Participantes en la salida del RoadRunners 10K',
    caption: 'RoadRunners 10K · Archivo ACTV',
  },
  beachRun: {
    src: '/historico/atleta-playero-podio-varonil.jpg',
    alt: 'Tres corredores levantan los brazos en el podio del 5K Atleta Playero',
    caption: 'Podio del 5K Atleta Playero · Archivo ACTV',
  },
  contas: {
    src: '/historico/contas-ruta.jpg',
    alt: 'Corredores en ruta durante el 5K de los Contas',
    caption: 'Ruta del 5K de los Contas · Archivo ACTV',
  },
} satisfies Record<string, EditorialPhoto>;
