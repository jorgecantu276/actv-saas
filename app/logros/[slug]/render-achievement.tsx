import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { raceDate } from '../../_pagos/race-date';
import { getAchievement } from './achievement-data';

const portrait = { width: 1080, height: 1350 };
const headers = { 'Cache-Control': 'private, no-store' };

export async function renderAchievementImage(slug: string, format: 'feed' | 'story' | 'preview' = 'feed') {
  let achievement;
  try {
    achievement = await getAchievement(slug);
  } catch {
    return new Response(null, { status: 503, headers });
  }
  if (!achievement) return new Response(null, { status: 404, headers });

  const [logo, displayFont] = await Promise.all([
    readFile(join(process.cwd(), 'public/icon-public.png')).catch(() => null),
    readFile(join(process.cwd(), 'public/fonts/BarlowCondensed-ExtraBoldItalic.ttf')).catch(() => null),
  ]);
  const dimensions = format === 'story' ? { width: 1080, height: 1920 } : format === 'preview' ? { width: 1200, height: 630 } : portrait;
  const compact = format === 'preview';
  const story = format === 'story';
  const display = displayFont ? 'Barlow Condensed' : 'Geist';
  const nameLength = achievement.event_name.length;
  const nameSize = compact ? (nameLength > 85 ? 45 : nameLength > 48 ? 60 : 88) : (nameLength > 100 ? 60 : nameLength > 60 ? 83 : 122);
  const padding = compact ? 48 : 72;

  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', padding, background: '#202022', color: 'white', position: 'relative', overflow: 'hidden' }}>
      <div style={{ display: 'flex', position: 'absolute', right: compact ? -120 : -240, bottom: compact ? -360 : -300, width: compact ? 500 : 740, height: compact ? 850 : 1200, background: '#414143', transform: 'rotate(28deg)' }} />
      {[0, 1, 2].map(index => <div key={index} style={{ display: 'flex', position: 'absolute', right: -175 + index * 58, bottom: compact ? -50 : 65, width: 320, height: story ? 940 : 660, border: '2px solid #d6d6d8', borderRadius: 220, opacity: .55, transform: 'rotate(28deg)' }} />)}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, paddingBottom: compact ? 14 : 26, borderBottom: '2px solid #88888a', fontSize: compact ? 23 : 34 }}>
        {logo ?
          // eslint-disable-next-line @next/next/no-img-element
          <img src={'data:image/png;base64,' + logo.toString('base64')} alt="" width={compact ? 70 : 115} height={compact ? 70 : 115} style={{ objectFit: 'contain' }} />
          : <span>ACTV</span>}
        <span style={{ color: '#eeeeef' }}>MI PASAPORTE DE CARRERAS</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', flex: 1, maxWidth: compact ? 950 : 865 }}>
        <div style={{ display: 'flex', alignSelf: 'flex-start', background: '#d6d6d8', color: '#202022', borderRadius: 4, fontSize: compact ? 18 : 29, padding: compact ? '9px 16px' : '14px 22px', marginBottom: compact ? 12 : 30 }}>ASISTENCIA CONFIRMADA</div>
        <div style={{ display: 'flex', fontFamily: display, fontWeight: 800, fontStyle: 'italic', fontSize: compact ? 48 : 78, color: '#d6d6d8', lineHeight: .95 }}>ESTUVE EN</div>
        <div style={{ display: 'flex', fontFamily: display, fontWeight: 800, fontStyle: 'italic', fontSize: nameSize, lineHeight: .92, wordBreak: 'break-word', marginBlock: compact ? 5 : 12 }}>{achievement.event_name.toLocaleUpperCase('es-MX')}</div>
        <div style={{ display: 'flex', fontSize: compact ? 25 : 40, marginTop: compact ? 10 : 32 }}>{raceDate(achievement.event_date)}</div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '2px solid #88888a', paddingTop: compact ? 12 : 25, fontSize: compact ? 22 : 34 }}>
        <span>actv.mx</span><span style={{ fontFamily: display, fontWeight: 800, fontStyle: 'italic', color: 'white', fontSize: compact ? 32 : 52 }}>CADA CARRERA CUENTA.</span>
      </div>
    </div>,
    { ...dimensions, headers, ...(displayFont && { fonts: [{ name: 'Barlow Condensed', data: displayFont, weight: 800, style: 'italic' }] }) },
  );
}
