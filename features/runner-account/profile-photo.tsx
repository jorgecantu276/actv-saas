'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, UserRound } from 'lucide-react';
import { supabase } from '@/shared/supabase/client';
import styles from './runner-space.module.css';

const bucket = 'actv-runner-photos';

async function resizePhoto(file: File): Promise<Blob> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error('Selecciona una imagen JPG, PNG o WebP de hasta 10 MB.');
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No pudimos preparar la imagen.');
    const side = Math.min(image.width, image.height);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 512, 512);
    context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 512, 512);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob =>
      blob ? resolve(blob) : reject(new Error('No pudimos preparar la imagen.')), 'image/jpeg', .85));
  } finally {
    image.close();
  }
}

export function ProfilePhoto({ userId }: { userId: string }) {
  const path = userId + '/profile.jpg';
  const [photo, setPhoto] = useState<Blob>();
  const imageElement = useRef<HTMLImageElement>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void supabase.storage.from(bucket).download(path).then(({ data }) => {
      if (!active) return;
      if (data) setPhoto(data);
      setLoading(false);
    }, () => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path]);

  useEffect(() => {
    if (!photo || !imageElement.current) return;
    const next = URL.createObjectURL(photo);
    imageElement.current.src = next;
    return () => URL.revokeObjectURL(next);
  }, [photo]);

  async function upload(file: File) {
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const image = await resizePhoto(file);
      const { error: uploadError } = await supabase.storage.from(bucket).upload(path, image, {
        contentType: 'image/jpeg', upsert: true, cacheControl: '0',
      });
      if (uploadError) throw new Error('No pudimos guardar tu foto. Inténtalo de nuevo.');
      setPhoto(image);
      setNotice('Foto de perfil actualizada.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar tu foto. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  }

  return <div className={styles.profilePhoto}>
    <button type="button" className={styles.profilePhotoButton} onClick={() => input.current?.click()}
      disabled={loading || saving} aria-label={photo ? 'Cambiar foto de perfil' : 'Subir foto de perfil'}
      aria-describedby="profile-photo-hint">
      {photo ? (
        // Kept local to the authenticated browser via a revocable object URL.
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={imageElement} alt="" />
      ) : <UserRound size={44} aria-hidden="true" />}
      <span className={styles.profileCamera}><Camera size={18} aria-hidden="true" /></span>
    </button>
    <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file && !saving) void upload(file);
    }} />
    <span id="profile-photo-hint" className={styles.profilePhotoHint}>{saving ? 'Guardando…' : loading ? 'Cargando…' : photo ? 'Cambiar foto' : 'Agregar foto'}</span>
    {notice && <span role="status" className="sr-only">{notice}</span>}
    {error && <span role="alert" className={styles.profilePhotoError}>{error}</span>}
  </div>;
}
