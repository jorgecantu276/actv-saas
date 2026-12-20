import { renderProfileImage } from '@/features/runner-account/render-profile';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; format: string }> }) {
  const { slug, format } = await params;
  if (format !== 'feed' && format !== 'story') return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  return renderProfileImage(slug, format);
}
