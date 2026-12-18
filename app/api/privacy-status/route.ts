import { publicCaptureAllowed } from '@/lib/server-privacy-policy';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json({allowed:await publicCaptureAllowed()},{headers:{'Cache-Control':'no-store'}});
}
