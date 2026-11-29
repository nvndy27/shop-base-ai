import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/context';
import { loginDestination } from '../auth/onboarding';
import { authMessage, authRetryDelay } from '../auth/service';
import './LoginRegister.css';

export default function LoginRegister() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const { user, authService, refreshSession, error: sessionError, loading: checkingSession } = useAuth();
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const requestPending = useRef(false);

  useEffect(() => {
    if (user) navigate(loginDestination(state?.returnTo, window.location.origin), { replace: true });
  }, [user, navigate, state]);

  const coolingDown = retryCountdown > 0;
  useEffect(() => {
    if (!coolingDown) return;
    const interval = setInterval(() => setRetryCountdown(value => Math.max(0, value - 1)), 1000);
    return () => clearInterval(interval);
  }, [coolingDown]);

  const busy = loading || checkingSession || Boolean(user);
  const signingUp = mode === 'signup';
  const visibleError = error || sessionError;

  const changeMode = next => {
    setMode(next);
    setPassword('');
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async event => {
    event.preventDefault();
    if (busy || requestPending.current || coolingDown) return;
    requestPending.current = true;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      if (signingUp) {
        const result = await authService.signupWithPassword(email, password, window.location.origin);
        if (result.confirmationRequired) {
          setMode('login');
          setNotice('Nếu nhận được email xác nhận, hãy mở liên kết trên trình duyệt này để hoàn tất đăng ký.');
        }
      } else {
        await authService.loginWithPassword(email, password);
      }
      setPassword('');
    } catch (failure) {
      setRetryCountdown(authRetryDelay(failure));
      setError(authMessage(failure));
    } finally {
      requestPending.current = false;
      setLoading(false);
    }
  };

  const handleRestoreSession = async () => {
    if (busy || requestPending.current) return;
    requestPending.current = true;
    setLoading(true);
    setError(null);
    try {
      await refreshSession();
    } catch {
      setError('Chưa kiểm tra được phiên đăng nhập. Vui lòng chờ rồi kiểm tra lại.');
    } finally {
      requestPending.current = false;
      setLoading(false);
    }
  };

  if (checkingSession || user) return <div className="container"><div className="auth-form" role="status">
    <p>{user ? 'Đã đăng nhập. Đang chuyển trang...' : 'Đang kiểm tra phiên đăng nhập...'}</p>
  </div></div>;

  return (
    <div className="container">
      <Link to="/" className="page-back-link"><span aria-hidden="true">←</span> Về trang chủ</Link>
      <div className="auth-form">
        <div className="auth-modes" role="group" aria-label="Đăng nhập hoặc đăng ký">
          <button type="button" aria-pressed={mode === 'login'} disabled={busy} onClick={() => changeMode('login')}>
            <strong>Đăng nhập</strong><span>Đã có tài khoản</span>
          </button>
          <button type="button" aria-pressed={signingUp} disabled={busy} onClick={() => changeMode('signup')}>
            <strong>Đăng ký</strong><span>Tự tạo tài khoản</span>
          </button>
        </div>
        <h1>{signingUp ? 'Tạo tài khoản' : 'Chào mừng trở lại'}</h1>
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="auth-email">Email</label>
            <input id="auth-email" type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} disabled={busy} maxLength={254} required />
          </div>
          <div className="form-group">
            <label htmlFor="auth-password">Mật khẩu</label>
            <input id="auth-password" type="password" autoComplete={signingUp ? 'new-password' : 'current-password'} aria-describedby={signingUp ? 'auth-password-hint' : undefined} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} minLength={signingUp ? 8 : 1} maxLength={1024} required />
            {signingUp && <small id="auth-password-hint">Mật khẩu cần ít nhất 8 ký tự.</small>}
          </div>
          <button type="submit" className="button-primary" disabled={busy || coolingDown}>
            {loading ? 'Đang xử lý...' : coolingDown ? `Thử lại sau ${retryCountdown}s` : signingUp ? 'Tạo tài khoản' : 'Đăng nhập'}
          </button>
        </form>
        {notice && <p role="status">{notice}</p>}
        {visibleError && <div className="alert alert-error" role="alert"><p>{visibleError}</p></div>}
        {sessionError && <button type="button" className="auth-change-contact" disabled={busy} onClick={handleRestoreSession}>Kiểm tra lại phiên đăng nhập</button>}
        <p className="auth-device-note">Tự động ghi nhớ đăng nhập trên trình duyệt này. Bạn có thể đăng xuất trong Cài đặt.</p>
      </div>
    </div>
  );
}
