import { redirect } from 'next/navigation';
import { wordpressOrigin } from '@/features/legacy-store/wordpress-origin.mjs';

export default async function ExistingProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(wordpressOrigin + '/producto/' + encodeURIComponent(slug) + '/');
}
