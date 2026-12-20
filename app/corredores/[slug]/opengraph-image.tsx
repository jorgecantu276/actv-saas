import { renderProfileImage } from '@/features/runner-account/render-profile';

export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'Perfil de corredor Mi ACTV';
export const dynamic = 'force-dynamic';

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  return renderProfileImage((await params).slug, 'preview');
}
