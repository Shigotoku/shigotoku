import { useEffect, useState } from 'react';
import type { ImgHTMLAttributes, VideoHTMLAttributes } from 'react';
import { authFetch } from '../lib/api';

/**
 * 非公開メディア（/api/media/a/{assetId}）は Bearer 認証が必要なため <img src> では直接表示できない。
 * 認証付き fetch → Blob URL に変換して表示する。それ以外の URL（blob:, data:, 公開URL等）はそのまま使う。
 */
const PRIVATE_MEDIA = /\/api\/media\/a\/([A-Za-z0-9_-]{8,64})(?:[?#].*)?$/;
const cache = new Map<string, Promise<string>>();

function isPrivate(src: string | undefined): string | null {
  if (!src) return null;
  const m = PRIVATE_MEDIA.exec(src);
  return m ? m[1] : null;
}

function loadBlobUrl(id: string): Promise<string> {
  let p = cache.get(id);
  if (!p) {
    p = authFetch(`/media/a/${id}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`media ${res.status}`);
        return URL.createObjectURL(await res.blob());
      })
      .catch((e) => {
        cache.delete(id);
        throw e;
      });
    cache.set(id, p);
  }
  return p;
}

function useResolvedSrc(src: string | undefined): { src: string | undefined; failed: boolean } {
  const id = isPrivate(src);
  const [state, setState] = useState<{ id: string; url?: string; failed?: boolean } | null>(null);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    loadBlobUrl(id)
      .then((url) => alive && setState({ id, url }))
      .catch(() => alive && setState({ id, failed: true }));
    return () => {
      alive = false;
    };
  }, [id]);
  if (!id) return { src, failed: false };
  if (state?.id === id) return { src: state.url, failed: !!state.failed };
  return { src: undefined, failed: false };
}

export function AuthImg({ src, alt = '', ...rest }: ImgHTMLAttributes<HTMLImageElement>) {
  const r = useResolvedSrc(src);
  if (r.failed || !r.src) return <span aria-hidden className={rest.className} style={rest.style} />;
  return <img src={r.src} alt={alt} {...rest} />;
}

export function AuthVideo({ src, ...rest }: VideoHTMLAttributes<HTMLVideoElement>) {
  const r = useResolvedSrc(src);
  if (r.failed || !r.src) return <span aria-hidden className={rest.className} style={rest.style} />;
  return <video src={r.src} {...rest} />;
}
