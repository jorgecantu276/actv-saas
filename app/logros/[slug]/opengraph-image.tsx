import { renderAchievementImage } from '@/features/runner-account/render-achievement';

export const dynamic = 'force-dynamic';
export const alt = 'Tarjeta ACTV de asistencia confirmada';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function AchievementImage({ params }: { params: Promise<{ slug: string }> }) {
  return renderAchievementImage((await params).slug, 'preview');
}
