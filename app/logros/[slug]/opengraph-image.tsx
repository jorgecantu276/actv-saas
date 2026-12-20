import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { raceDate } from '../../../shared/ui/race-date';
import { getAchievement } from '../../../features/runner-account/achievement-data';

export const dynamic = 'force-dynamic';
export const alt = 'Tarjeta ACTV de asistencia confirmada';
export const size = { width: 1080, height: 1350 };
export const contentType = 'image/png';

const headers = { 'Cache-Control': 'private, no-store' };

export default async function AchievementImage({ params }: { params: Promise<{ slug: string }> }) {
  let achievement;
  try {
    achievement = await getAchievement((await params).slug);
  } catch {
    return new Response(null, { status: 503, headers });
  }
  if (!achievement) return new Response(null, { status: 404, headers });
  const logo = await readFile(join(process.cwd(), 'public/icon-public.png')).catch(() => null);

  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: 72, background: '#151515', color: 'white', borderTop: '10px solid #fdd94a' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 18, paddingBottom: 35, borderBottom: '2px solid #777', fontSize: 34, fontWeight: 700 }}>
        {logo ?
          // The share image renderer accepts embedded image data directly.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={'data:image/png;base64,' + logo.toString('base64')} alt="" width={112} height={112} style={{ objectFit: 'contain' }} />
          : <span>ACTV</span>}
        <span style={{ color: '#fdd94a' }}>Asistencia confirmada</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', flex: 1 }}>
        <div style={{ display: 'flex', fontSize: 54, fontWeight: 750, marginBottom: 14 }}>Estuve en</div>
        <div style={{ display: 'flex', fontSize: achievement.event_name.length > 48 ? 74 : 102, fontWeight: 800, lineHeight: 1.05, wordBreak: 'break-word' }}>
          {achievement.event_name}
        </div>
        <div style={{ display: 'flex', fontSize: 39, marginTop: 30, color: '#dedede' }}>{raceDate(achievement.event_date)}</div>
      </div>
      <div style={{ display: 'flex', paddingTop: 27, borderTop: '2px solid #777', fontSize: 32 }}>Mi pasaporte de carreras</div>
    </div>,
    { ...size, headers },
  );
}
