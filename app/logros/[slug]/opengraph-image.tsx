import { ImageResponse } from 'next/og';
import { raceDate } from '@/shared/ui/race-date';
import { getAchievement } from '@/features/runner-account/achievement-data';

export const dynamic = 'force-dynamic';
export const alt = 'Tarjeta ACTV de asistencia confirmada';
export const size = { width: 1080, height: 1350 };
export const contentType = 'image/png';

const headers = { 'Cache-Control': 'private, no-store' };

export default async function AchievementImage({ params }: { params: Promise<{ slug: string }> }) {
  const achievement = await getAchievement((await params).slug);
  if (!achievement) return new Response(null, { status: 404, headers });

  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: 88, background: '#202d29', color: '#f5f3ed' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 34, fontWeight: 700 }}>
        <span>ACTV</span><span style={{ color: '#ff8c6c' }}>Asistencia confirmada</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', flex: 1, padding: '48px 0' }}>
        <div style={{ display: 'flex', color: '#ff8c6c', fontSize: 44, fontWeight: 700, marginBottom: 24 }}>Estuve en</div>
        <div style={{ display: 'flex', fontSize: achievement.event_name.length > 48 ? 76 : 94, fontWeight: 700, lineHeight: 1.08, wordBreak: 'break-word' }}>
          {achievement.event_name}
        </div>
        <div style={{ display: 'flex', fontSize: 40, marginTop: 36 }}>{raceDate(achievement.event_date)}</div>
      </div>
      <div style={{ display: 'flex', paddingTop: 28, borderTop: '2px solid #80918a', fontSize: 30 }}>Mi pasaporte de carreras</div>
    </div>,
    { ...size, headers },
  );
}
