import { redirect } from 'next/navigation';
import { wordpressOrigin } from '@/lib/wordpress-origin.mjs';

export default function ExistingStorePage() {
  redirect(wordpressOrigin + '/finalizar-compra/');
}

