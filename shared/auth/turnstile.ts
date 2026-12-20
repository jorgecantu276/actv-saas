type Turnstile = {
  ready: (callback: () => void) => void;
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  execute: (widget: string) => void;
  remove: (widget: string) => void;
};
let loadingScript: Promise<Turnstile> | undefined;
const api = () => (window as Window & { turnstile?: Turnstile }).turnstile;

function loadTurnstile(): Promise<Turnstile> {
  if (loadingScript) return loadingScript;
  if (api()) return new Promise(resolve => api()!.ready(() => resolve(api()!)));
  if (!loadingScript) {
    loadingScript = new Promise<Turnstile>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      const fail = () => { clearTimeout(timer); script.remove(); reject(Error('Security verification unavailable')); };
      const timer = setTimeout(fail, 15000);
      script.onload = () => { const client = api(); if (client) client.ready(() => { clearTimeout(timer); resolve(client); }); else fail(); };
      script.onerror = fail;
      document.head.append(script);
    }).catch(error => { loadingScript = undefined; throw error; });
  }
  return loadingScript;
}

export async function requestTurnstileToken(container: HTMLElement | null, action: 'checkout' | 'quote' | 'whatsapp') {
  const sitekey = process.env.NEXT_PUBLIC_ACTV_TURNSTILE_SITE_KEY;
  if (!sitekey && ['localhost', '127.0.0.1'].includes(window.location.hostname)) return undefined;
  if (!sitekey || !container) throw Error('Security verification unavailable');
  const client = await loadTurnstile();
  return new Promise<string>((resolve, reject) => {
    let widget: string | undefined;
    const finish = (token?: string) => {
      clearTimeout(timer);
      if (widget !== undefined) client.remove(widget);
      if (token) resolve(token); else reject(Error('Security verification unavailable'));
    };
    const timer = setTimeout(() => finish(), 120000);
    try {
      widget = client.render(container, { sitekey, action, execution: 'execute', appearance: 'interaction-only', size: 'flexible',
        callback: (token: string) => finish(token), 'error-callback': () => finish(), 'expired-callback': () => finish(),
        'timeout-callback': () => finish(), retry: 'never', 'refresh-expired': 'never' });
      client.execute(widget);
    } catch { finish(); }
  });
}
