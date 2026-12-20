import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getRunnerProfile } from './profile-data';

const headers = { 'Cache-Control': 'private, no-store' };

export async function renderProfileImage(slug: string, format: 'preview' | 'feed' | 'story') {
  let profile;
  try { profile = await getRunnerProfile(slug); }
  catch { return new Response(null, { status: 503, headers }); }
  if (!profile) return new Response(null, { status: 404, headers });
  const [logo, font, bodyFont] = await Promise.all([
    readFile(join(process.cwd(), 'public/icon-public.png')).catch(() => null),
    readFile(join(process.cwd(), 'public/fonts/BarlowCondensed-ExtraBoldItalic.ttf')).catch(() => null),
    readFile(join(process.cwd(), 'node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf')).catch(() => null),
  ]);
  const compact = format === 'preview';
  const dimensions = compact ? { width: 1200, height: 630 } : { width: 1080, height: format === 'story' ? 1920 : 1350 };
  const avatar = compact ? 230 : format === 'story' ? 510 : 360;
  const display = font ? 'Barlow Condensed' : 'Geist';
  const fonts = [...(bodyFont ? [{ name: 'Geist', data: bodyFont, weight: 400 as const, style: 'normal' as const }] : []), ...(font ? [{ name: 'Barlow Condensed', data: font, weight: 800 as const, style: 'italic' as const }] : [])];
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: compact ? 52 : 72, color: 'white', background: '#202022', overflow: 'hidden', fontFamily: bodyFont ? 'Geist' : display }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: compact ? 26 : 32, borderBottom: '2px solid #858587', paddingBottom: 24 }}>
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={'data:image/png;base64,' + logo.toString('base64')} alt="" width={compact ? 70 : 105} height={compact ? 70 : 105} style={{ objectFit: 'contain' }} />
        ) : <b>ACTV</b>}
        <span>COMUNIDAD CORREDORA</span>
      </div>
      <div style={{ display: 'flex', flex: 1, flexDirection: compact ? 'row' : 'column', alignItems: 'center', justifyContent: 'center', gap: compact ? 40 : 56 }}>
        {profile.photo_jpeg && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={'data:image/jpeg;base64,' + profile.photo_jpeg} alt="" width={avatar} height={avatar} style={{ borderRadius: avatar / 2, objectFit: 'cover' }} />
        )}
        <div style={{ display: 'flex', flexDirection: 'column', width: compact ? (profile.photo_jpeg ? 760 : 1060) : 920, flexShrink: 0, gap: compact ? 12 : 26, alignItems: compact ? 'flex-start' : 'center', textAlign: compact ? 'left' : 'center' }}>
          <div style={{ color: '#d6d6d8', fontSize: compact ? 30 : 42 }}>MI ACTV</div>
          <div style={{ fontFamily: display, fontStyle: 'italic', fontSize: compact ? (profile.display_name.length > 32 ? 58 : 90) : (profile.display_name.length > 32 ? 80 : 120), fontWeight: 800, lineHeight: 1.1, wordBreak: 'break-word', textTransform: 'uppercase' }}>{profile.display_name}</div>
          {!compact && profile.bio && <div style={{ display: 'flex', fontSize: 36, color: '#d6d6d8', lineHeight: 1.35, maxWidth: 870, wordBreak: 'break-word' }}>{profile.bio}</div>}
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 20, borderTop: '2px solid #858587', paddingTop: 24, fontSize: compact ? 28 : 36 }}><span>{profile.achievements.length} {profile.achievements.length === 1 ? 'logro compartido' : 'logros compartidos'}</span><span>actv.mx</span></div>
    </div>, { ...dimensions, headers, ...(fonts.length && { fonts }) },
  );
}
