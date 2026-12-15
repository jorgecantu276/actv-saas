import { redirect } from 'next/navigation';
import { wordpressOrigin } from '@/features/legacy-store/wordpress-origin';

export default function ExistingStorePage() {
  redirect(wordpressOrigin + '/finalizar-compra/');
}

