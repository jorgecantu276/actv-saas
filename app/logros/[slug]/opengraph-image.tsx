import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { raceDate } from '../../_pagos/race-date';
import { getAchievement } from './achievement-data';

export const dynamic = 'force-dynamic';
export const alt = 'Tarjeta ACTV de asistencia confirmada';
export const size = { width: 1080, height: 1350 };
export const contentType = 'image/png';

const headers = { 'Cache-Control': 'private, no-store' };

export default async function AchievementImage({ params }: { params: Promise<{ slug: string }> }) {
  const achievement = await getAchievement((await params).slug);
  if (!achievement) return new Response(null, { status: 404, headers });
  const archive = await readFile(join(process.cwd(), 'public/historico/atleta-playero-podio-varonil.jpg')).catch(() => null);
  const photo = archive ? 'data:image/jpeg;base64,' + archive.toString('base64') : null;

  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: 64, background: '#423b46', color: '#f1eaf1' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 34, fontWeight: 700 }}>
        <span>ACTV</span><span style={{ color: '#ead6ff' }}>Asistencia confirmada</span>
      </div>
      {photo && <div style={{ position: 'relative', display: 'flex', marginTop: 36, borderRadius: 20, overflow: 'hidden' }}>
        {/* ImageResponse renders the embedded photo directly into the share card. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo} alt="" width={952} height={510} style={{ objectFit: 'cover' }} />
        <span style={{ position: 'absolute', bottom: 0, right: 0, padding: '10px 18px', background: '#423b46', fontSize: 24 }}>Archivo ACTV · 5K Atleta Playero</span>
      </div>}
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', flex: 1, padding: '28px 0' }}>
        <div style={{ display: 'flex', color: '#ead6ff', fontSize: 42, fontWeight: 700, marginBottom: 18 }}>Estuve en</div>
        <div style={{ display: 'flex', fontSize: achievement.event_name.length > 48 ? 63 : 80, fontWeight: 700, lineHeight: 1.08, wordBreak: 'break-word' }}>
          {achievement.event_name}
        </div>
        <div style={{ display: 'flex', fontSize: 36, marginTop: 24 }}>{raceDate(achievement.event_date)}</div>
      </div>
      <div style={{ display: 'flex', paddingTop: 22, borderTop: '3px solid #e74152', fontSize: 30 }}>Mi pasaporte de carreras</div>
    </div>,
    { ...size, headers },
  );
}
