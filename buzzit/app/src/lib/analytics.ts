/**
 * GA4 計測（gtag.js のみ。getAnalytics() / Firebase Analytics SDK は使わない＝二重計測しない）。
 *
 * - 測定ID: VITE_GA_MEASUREMENT_ID（BuzzIt 専用。未設定なら何もしない）
 * - 正式ホスト名（PRODUCTION_HOSTS）でのみ計測。それ以外は VITE_GA_DEBUG=true の時のみ（debug_mode 付き）
 * - page_view は SPA 遷移ごとに 1 回だけ手動送信（send_page_view: false）
 * - page_location / page_title / page_referrer にクエリ・ハッシュ・トークン・ID を載せない
 */

const MEASUREMENT_ID = (import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined)?.trim() ?? '';
const DEBUG = import.meta.env.VITE_GA_DEBUG === 'true';
const PRODUCTION_HOSTS = new Set(['app.buzzit.shigotoku.com']);

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

/** 動的セグメントをルートテンプレートへ置換（招待トークン・各種IDを送らない） */
export function sanitizePath(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length >= 2 && (parts[0] === 'invite' || parts[0] === 'account-invite')) {
    return `/${parts[0]}/:token`;
  }
  if (parts[0] === 'oauth') return '/oauth/*';
  // 長い英数字（ID・トークン）らしいセグメントは伏せる
  const safe = parts.map((s) => (/^[A-Za-z0-9_-]{16,}$/.test(s) || /^\d{6,}$/.test(s) ? ':id' : s));
  return `/${safe.join('/')}`;
}

export function isAnalyticsEnabled(hostname: string = window.location.hostname): boolean {
  if (!/^G-[A-Z0-9]+$/.test(MEASUREMENT_ID)) return false;
  if (PRODUCTION_HOSTS.has(hostname)) return true;
  return DEBUG;
}

let initialized = false;
let lastSent = '';

function init(): boolean {
  if (!isAnalyticsEnabled()) return false;
  if (initialized) return true;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    // gtag.js は Arguments オブジェクトを要求する
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', MEASUREMENT_ID, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    ...(DEBUG ? { debug_mode: true } : {}),
  });
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(MEASUREMENT_ID)}`;
  document.head.appendChild(s);
  initialized = true;
  return true;
}

/** SPA 遷移ごとに呼ぶ。同一パスの連続呼び出し（StrictMode の二重実行等）は 1 回に丸める */
export function trackPageView(pathname: string): void {
  if (!init()) return;
  const path = sanitizePath(pathname);
  if (path === lastSent) return;
  const referrerPath = lastSent;
  lastSent = path;
  const origin = window.location.origin;
  window.gtag?.('event', 'page_view', {
    page_location: `${origin}${path}`,
    page_path: path,
    page_title: 'BuzzIt',
    ...(referrerPath ? { page_referrer: `${origin}${referrerPath}` } : {}),
  });
}
