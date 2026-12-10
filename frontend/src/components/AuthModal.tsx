import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, LogIn, UserPlus, X } from 'lucide-react';
import {
  loginAccount,
  registerAccount,
  requestPasswordReset,
  resetPasswordWithToken,
} from '../services/apiClient';
import type { AuthUser } from '../services/apiClient';
import { LogoMark } from './LogoMark';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'register';
  initialInviteCode?: string;
  initialResetToken?: string;
  reason?: string | null;
  inviteRequired?: boolean;
  onSuccess: (user: AuthUser) => void;
  onResetComplete?: () => void;
  onClose: () => void;
}

export function AuthModal({
  open,
  initialMode = 'login',
  initialInviteCode = '',
  initialResetToken = '',
  reason,
  inviteRequired = false,
  onSuccess,
  onResetComplete,
  onClose,
}: AuthModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerDownOutsideRef = useRef(false);

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (initialResetToken) {
      setMode('reset');
      setResetToken(initialResetToken);
    } else if (initialInviteCode) {
      setMode('register');
      setInviteCode(initialInviteCode);
    } else {
      setMode(initialMode);
    }
    setError(null);
    setInfo(null);
  }, [initialMode, initialInviteCode, initialResetToken, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      if (mode === 'forgot') {
        const res = await requestPasswordReset(email);
        setInfo(res.message);
        return;
      }
      if (mode === 'reset') {
        await resetPasswordWithToken({ token: resetToken, newPassword: password });
        setPassword('');
        setResetToken('');
        onResetComplete?.();
        setMode('login');
        setInfo('Password updated! You can now sign in with your new password.');
        return;
      }
      const user =
        mode === 'register'
          ? await registerAccount({
              email,
              password,
              displayName,
              inviteCode: inviteRequired ? inviteCode : undefined,
            })
          : await loginAccount({ email, password });
      setPassword('');
      setInviteCode('');
      onSuccess(user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const heading =
    mode === 'login'
      ? 'Sign in to London Mapper'
      : mode === 'register'
        ? 'Create your account'
        : mode === 'forgot'
          ? 'Reset your password'
          : 'Choose a new password';

  const subtitle =
    mode === 'forgot'
      ? 'Enter your email and we will send you a one-time reset link.'
      : mode === 'reset'
        ? 'Your one-time reset link is ready. Enter a new password below.'
        : reason || 'Save commute & rental filters and manage your own shortlist groups.';

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="auth-modal-title"
      onClose={onClose}
      onPointerDown={(e) => {
        pointerDownOutsideRef.current = e.target === e.currentTarget && isOutsideDialog(e);
      }}
      onPointerUp={(e) => {
        if (pointerDownOutsideRef.current && e.target === e.currentTarget && isOutsideDialog(e)) {
          e.currentTarget.close();
        }
        pointerDownOutsideRef.current = false;
      }}
      className="m-auto w-[min(92vw,410px)] rounded-panel border border-line bg-surface p-0 text-ink shadow-popover"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <LogoMark className="h-8 w-8 shrink-0 shadow-surface" />
          <div>
            <h2 id="auth-modal-title" className="text-base font-bold text-ink">
              {heading}
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-line text-ink-muted hover:border-line-strong hover:bg-canvas hover:text-ink"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Mode switcher (Sign in / Create account) */}
      {(mode === 'login' || mode === 'register') && (
        <div className="px-5 pt-4">
          <div className="grid grid-cols-2 rounded-control border border-line bg-surface-subtle p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setInfo(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-[6px] py-1.5 transition ${
                mode === 'login'
                  ? 'bg-surface text-ink shadow-surface'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
                setInfo(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-[6px] py-1.5 transition ${
                mode === 'register'
                  ? 'bg-surface text-ink shadow-surface'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Create account
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5 px-5 py-4">
        {mode === 'register' && (
          <div>
            <label htmlFor="auth-display-name" className="mb-1 block text-xs font-semibold text-ink">
              Name
            </label>
            <input
              id="auth-display-name"
              name="name"
              type="text"
              autoComplete="name"
              enterKeyHint="next"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Alex"
              className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
            />
          </div>
        )}

        {mode !== 'reset' && (
          <div>
            <label htmlFor="auth-email" className="mb-1 block text-xs font-semibold text-ink">
              Email address
            </label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              enterKeyHint={mode === 'forgot' ? 'done' : 'next'}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
            />
          </div>
        )}

        {mode !== 'forgot' && (
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="auth-password" className="block text-xs font-semibold text-ink">
                {mode === 'reset' ? 'New password' : 'Password'}
              </label>
              {mode === 'login' ? (
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot');
                    setError(null);
                    setInfo(null);
                  }}
                  className="text-[11px] font-semibold text-accent hover:underline"
                >
                  Forgot password?
                </button>
              ) : (
                <span className="text-[11px] text-ink-subtle">At least 8 characters</span>
              )}
            </div>
            <div className="relative">
              <input
                id="auth-password"
                name={mode === 'login' ? 'current-password' : 'new-password'}
                type={showPassword ? 'text' : 'password'}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                enterKeyHint="done"
                minLength={mode === 'login' ? undefined : 8}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-control border border-line bg-surface py-2 pr-10 pl-3 text-sm text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-control text-ink-subtle hover:bg-surface-subtle hover:text-ink"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        )}

        {mode === 'register' && inviteRequired && (
          <div>
            <label htmlFor="auth-invite-code" className="mb-1 block text-xs font-semibold text-ink">
              Beta invite code
            </label>
            <input
              id="auth-invite-code"
              name="invite-code"
              type="text"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              required
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Enter invite code"
              className="w-full rounded-control border border-line bg-surface px-3 py-2 font-mono text-sm text-ink placeholder:font-sans placeholder:text-ink-subtle focus:border-accent focus:outline-none"
            />
          </div>
        )}

        {info && (
          <div className="rounded-control border border-signal-new/30 bg-signal-new-soft px-3 py-2 text-xs font-medium text-signal-new">
            {info}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-control border border-signal-saved/30 bg-signal-saved-soft px-3 py-2 text-xs font-medium text-signal-saved"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-control bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink shadow-surface transition hover:bg-accent-hover disabled:opacity-50"
        >
          {mode === 'reset' && <KeyRound className="h-4 w-4" aria-hidden="true" />}
          {submitting
            ? mode === 'login'
              ? 'Signing in…'
              : mode === 'register'
                ? 'Creating account…'
                : mode === 'forgot'
                  ? 'Sending…'
                  : 'Updating password…'
            : mode === 'login'
              ? 'Sign in'
              : mode === 'register'
                ? 'Create account'
                : mode === 'forgot'
                  ? 'Send reset link'
                  : 'Set new password'}
        </button>

        {(mode === 'forgot' || mode === 'reset') && (
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
              setInfo(null);
            }}
            className="inline-flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to sign in
          </button>
        )}
      </form>
    </dialog>
  );
}
