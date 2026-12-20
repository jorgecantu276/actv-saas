import sanitizeHtml from 'sanitize-html';
import { BodyTooLarge, boundedJson } from '@/shared/http/bounded-json';
import { wordpressOrigin } from '@/features/legacy-store/wordpress-origin.mjs';
import { publicCaptureAllowed } from '@/shared/auth/server-privacy-policy';
import { publicAdmission } from '@/shared/auth/server-public-admission';

type ElementorResponse = {
  success?: boolean;
  data?: { message?: unknown; redirect_url?: unknown };
};

const consentText = 'Estoy de acuerdo en recibir información a través de WhatsApp';

function safeDestination(value: unknown, referrer: URL) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const target = URL.parse(value, referrer);
  if (target?.protocol !== 'https:' || target.username || target.password) return undefined;
  return target.href;
}

export async function POST(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site'
    || !request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ success: false }, { status: 415 });
  }
  if (!await publicCaptureAllowed()) return Response.json({ success: false, code: 'privacy_unavailable' }, { status: 503 });

  let input: { firstName?: unknown; lastName?: unknown; email?: unknown; consent?: unknown; challengeToken?: unknown } | null;
  try {
    input = await boundedJson(request, 4096) as typeof input;
  } catch (error) {
    return Response.json({ success: false }, { status: error instanceof BodyTooLarge ? 413 : 400 });
  }

  const firstName = typeof input?.firstName === 'string' ? input.firstName.trim() : '';
  const lastName = typeof input?.lastName === 'string' ? input.lastName.trim() : '';
  const email = typeof input?.email === 'string' ? input.email.trim() : '';
  if (!firstName || firstName.length > 120 || !lastName || lastName.length > 120
    || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email) || input?.consent !== true) {
    return Response.json({ success: false }, { status: 422 });
  }

  const admission = await publicAdmission(request, input?.challengeToken, 'whatsapp');
  if (admission) return admission;

  // The retained WordPress site is shared with the old live operation. A
  // synthetic pilot must exercise validation without sending real leads.
  if (process.env.ACTV_PUBLIC_RACE_MODE !== 'live') {
    return Response.json({ success: true, messageHtml: '<p>Suscripción simulada. No se enviaron tus datos al canal de WhatsApp.</p>' });
  }

  const referrer = new URL('/', wordpressOrigin);
  const form = new FormData();
  form.set('action', 'elementor_pro_forms_send_form');
  form.set('post_id', '204');
  form.set('form_id', '1bf7079');
  form.set('referer_title', 'Eventos');
  form.set('referrer', referrer.href);
  form.set('form_fields[name]', firstName);
  form.set('form_fields[field_fee82c4]', lastName);
  form.set('form_fields[email]', email);
  form.set('form_fields[field_7bc78d9]', consentText);

  try {
    const response = await fetch(new URL('/wp-admin/admin-ajax.php', referrer), {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: form,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return Response.json({ success: false }, { status: 502 });
    const result: ElementorResponse = await response.json();
    if (result.success !== true) return Response.json({ success: false }, { status: 422 });

    const message = typeof result.data?.message === 'string' ? result.data.message : '';
    const messageHtml = sanitizeHtml(message, {
      allowedTags: ['p', 'br', 'a', 'strong', 'em'],
      allowedAttributes: { a: ['href'] },
      allowedSchemes: ['https'],
      transformTags: {
        a: (tagName, attributes) => {
          const href = safeDestination(attributes.href, referrer);
          if (href) attributes.href = href;
          else delete attributes.href;
          return { tagName, attribs: attributes };
        },
      },
    }).trim();

    return Response.json({
      success: true,
      messageHtml,
      redirectUrl: safeDestination(result.data?.redirect_url, referrer),
    });
  } catch {
    return Response.json({ success: false }, { status: 502 });
  }
}
