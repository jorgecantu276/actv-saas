import { actvPhotography } from '@/features/race-discovery/race-photography';

export const runnerCovers = {
  salida: { label: 'Línea de salida', photo: actvPhotography.roadRunners },
  ruta: { label: 'En la ruta', photo: actvPhotography.contas },
  comunidad: { label: 'Comunidad ACTV', photo: actvPhotography.community },
} as const;

export type CoverTheme = keyof typeof runnerCovers;
