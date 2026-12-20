import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { raceDate } from '../../_pagos/race-date';
import { getAchievement } from './achievement-data';

const size = { width: 1080, height: 1350 };

const headers = { 'Cache-Control': 'private, no-store' };

export async function renderAchievementImage(slug: string, format: 'feed' | 'story' | 'preview' = 'feed') {
  let achievement;
  try {
    achievement = await getAchievement(slug);
  } catch {
    return new Response(null, { status: 503, headers });
  }
  if (!achievement) return new Response(null, { status: 404, headers });
  const logo = await readFile(join(process.cwd(), 'public/icon-public.png')).catch(() => null);

  const dimensions = format === 'story' ? { width: 1080, height: 1920 } : format === 'preview' ? { width: 1200, height: 630 } : size;
  const compact = format === 'preview';
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding: compact ? 40 : 72, background: '#151515', color: 'white', borderTop: '28px solid #fdd94a', position: 'relative', overflow: 'hidden' }}>
      <div style={{ display: 'flex', position: 'absolute', right: -220, bottom: -140, width: 360, height: 650, background: '#fdd94a', transform: 'rotate(32deg)' }} />
      <div style={{ display: 'flex', position: 'absolute', right: 55, bottom: -180, width: 36, height: 650, background: '#fdd94a', transform: 'rotate(32deg)' }} />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 18, paddingBottom: compact ? 12 : 35, borderBottom: '2px solid #777', fontSize: 32, fontWeight: 700 }}>
        {logo ?
          // The share image renderer accepts embedded image data directly.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={'data:image/png;base64,' + logo.toString('base64')} alt="" width={compact ? 64 : 112} height={compact ? 64 : 112} style={{ objectFit: 'contain' }} />
          : <span>ACTV</span>}
        <span style={{ color: '#fdd94a' }}>Mi pasaporte de carreras</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 17, marginBottom: compact ? 12 : 38 }}>
          <div style={{ display: 'flex', background: '#fdd94a', color: '#151515', fontSize: compact ? 22 : 36, fontWeight: 700, padding: '14px 25px', borderRadius: 4 }}>ASISTENCIA CONFIRMADA</div>
        </div>
        <div style={{ display: 'flex', fontSize: compact ? 32 : 62, fontWeight: 700, marginBottom: 14, color: '#fdd94a' }}>Estuve en</div>
        <div style={{ display: 'flex', fontSize: compact ? (achievement.event_name.length > 80 ? 35 : 54) : achievement.event_name.length > 100 ? 49 : achievement.event_name.length > 48 ? 70 : 96, fontWeight: 700, lineHeight: 1.05, wordBreak: 'break-word' }}>
          {achievement.event_name}
        </div>
        <div style={{ display: 'flex', fontSize: compact ? 25 : 39, marginTop: compact ? 12 : 30, color: '#dedede' }}>{raceDate(achievement.event_date)}</div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: compact ? 12 : 27, borderTop: '2px solid #777', fontSize: 31 }}>
        <span>actv.mx</span>
      </div>
    </div>,
    { ...dimensions, headers },
  );
}
