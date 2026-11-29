/** コーポレートサイト静的画像（web-assets 同期後の public パス） */
export const brandLogo = '/images/brand/shigotoku-logo.png';

export const siteImages = {
  hero: '/images/site/hero.jpg',
  speed: '/images/site/speed.png',
  ai: '/images/site/ai.png',
  exit: '/images/site/exit.png',
} as const;

export const productImages = {
  runwith: '/images/products/runwith-logo.png',
  clipit: '/images/products/clipit-icon.png',
  shapeit: '/images/products/shapeit-icon.png',
  raiseit: '/images/products/raiseit-icon.png',
} as const;

/** 製品カード用カバー画像（各 LP の画像から web-assets/corporate/products/cards に生成） */
export const cardImages = {
  runwith: '/images/products/cards/runwith.webp',
  buzzit: '/images/products/cards/buzzit.webp',
  clipit: '/images/products/cards/clipit.webp',
  shapeit: '/images/products/cards/shapeit.webp',
  deckit: '/images/products/cards/deckit.webp',
  predeck: '/images/products/cards/predeck.webp',
  raiseit: '/images/products/cards/raiseit.webp',
} as const;

/** web-assets/corporate/videos（AI 生成のイメージ動画） */
export const videos = {
  hero: '/videos/shigotoku-hero-bg.mp4',
  predeck: '/videos/predeck-card.mp4',
  wrapitTeam: '/videos/wrapit-hero-team.mp4',
  wrapitMascot: '/videos/wrapit-anime-mascot.mp4',
  wrapitRecruit: '/videos/wrapit-recruit-short.mp4',
} as const;
