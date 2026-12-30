import { legacyStoryPaths, storyHref } from './legacy-story-paths.mjs';

export const publicOrigin = 'https://actv.mx';
export const editorialPaths = ['/inicio', '/carreras', '/eventos', '/clubs', '/nosotros', ...Object.values(legacyStoryPaths).map(storyHref)];

export function isPublicHost(host, environment) {
  return environment === 'production' && host?.toLowerCase() === 'actv.mx';
}

export function isIndexablePath(path, confirmedEdition = false) {
  return editorialPaths.includes(path) || path === '/icon-public.png' ||
    (confirmedEdition && /^\/carreras\/edicion\/[a-z0-9-]+$/.test(path));
}
