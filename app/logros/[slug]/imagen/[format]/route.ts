import { renderAchievementImage } from '@/features/runner-account/render-achievement';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; format: string }> }) {
  const { slug, format } = await params;
  if (format !== 'feed' && format !== 'story') return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  return renderAchievementImage(slug, format);
}
