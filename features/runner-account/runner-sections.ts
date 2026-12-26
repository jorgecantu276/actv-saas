export const runnerSections = [
  { id: 'actividad', label: 'Mi actividad' },
  { id: 'comunidad', label: 'Comunidad' },
  { id: 'marcas', label: 'Mis marcas' },
  { id: 'inscripciones', label: 'Próximos folios' },
  { id: 'pedidos', label: 'Pedidos en línea' },
  { id: 'invitaciones', label: 'Invitaciones' },
  { id: 'pasaporte', label: 'Pasaporte' },
  { id: 'folios-anteriores', label: 'Historial' },
] as const;

export type RunnerSection = typeof runnerSections[number]['id'];

export const runnerNavigationEvent = 'actv-runner-navigation';

export function runnerSectionFromHash(hash: string, recoverOrders: boolean): RunnerSection {
  const identifier = hash.slice(1);
  const section = runnerSections.find(item => item.id === identifier);
  if (section) return section.id;
  if (identifier === 'recuperar-pedido') return 'pedidos';
  if (identifier === 'perfil') return 'comunidad';
  if (identifier.startsWith('logro-')) return 'pasaporte';
  const fragment = new URLSearchParams(identifier);
  if (fragment.has('vincular')) return 'invitaciones';
  if (fragment.has('pedido')) return 'pedidos';
  return recoverOrders ? 'pedidos' : 'comunidad';
}
