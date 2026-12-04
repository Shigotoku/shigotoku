import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { signInWithCustomToken } from 'firebase/auth';
import { auth } from '../lib/firebase';

/** Shigotoku OS からの SSO の最後の画面。URL の断片(#token=…)で受け取ったトークンでログインし、断片は即座に消す。 */
export default function SsoCompletePage() {
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token');
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) {
      setFailed(true);
      return;
    }
    signInWithCustomToken(auth, token)
      .then(() => navigate('/', { replace: true }))
      .catch(() => setFailed(true));
  }, [navigate]);

  if (!failed) return <div className="p-6 text-sm text-neutral-500">ログインしています…</div>;
  return (
    <div className="p-6 text-sm">
      <p>シゴトクOSからのログインを完了できませんでした。</p>
      <a className="underline" href="/login">ログイン画面へ</a>
    </div>
  );
}
