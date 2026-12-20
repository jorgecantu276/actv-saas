export const legacyStoryPaths = {
  contas: '/5k-10a-contas/',
  faconsa: '/2026-faconsa/',
  yageo: '/%F0%9F%8F%81-exito-total-en-la-decima-carrera-5k-yageo-kemet-2026-en-matamoros/',
  rigo: '/carrera-rigo-tovar-5k/',
  roadrunners: '/carrera-roadrunners-10k/',
  bennigans: '/carrera-bennigans-5k/',
  norteno: '/carrera-cts-5k-norteno-run/',
  atletaPlayero: '/carrera-atleta-playero-2026-5k/',
  expo: '/1er-expo-carreras-y-runners-matamoros-2026-active-tu-aliado-para-la-carrera-perfecta/',
};

export function storySlug(path) {
  return decodeURIComponent(path.split('/').filter(Boolean).at(-1) ?? '');
}

export function storyRouteSlug(path) {
  return storySlug(path).replace(/^[^\p{L}\p{N}]+/u, '');
}

export function storyHref(path) {
  return '/cronicas/' + encodeURIComponent(storyRouteSlug(path));
}
