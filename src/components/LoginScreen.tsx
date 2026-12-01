import React, { useState } from 'react';
import {
  User,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
} from 'firebase/auth';
import { auth, FIREBASE_PROJECT_ID } from '../firebase';
import { CompanySettings } from '../types';
import {
  Lock,
  Mail,
  ShieldCheck,
  ArrowRight,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  LogOut,
  Clock,
} from 'lucide-react';
import officialMainLogo from '../assets/images/touch_of_wood_logo_1788191099643.png';

interface LoginScreenProps {
  settings: CompanySettings;
  pendingUser?: User | null;
  needsEmailVerification?: boolean;
  needsAdminApproval?: boolean;
  onRefreshVerification?: () => Promise<void>;
}

function mapFirebaseAuthError(code?: string, fallback?: string): string {
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Make sure your account has been created in Firebase Authentication and double-check your password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a minute and try again.';
    case 'auth/operation-not-allowed':
      return `Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method → Email/Password) for project "${FIREBASE_PROJECT_ID}".`;
    default:
      return fallback || 'Authentication failed. Please try again.';
  }
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  settings,
  pendingUser,
  needsEmailVerification = false,
  needsAdminApproval = false,
  onRefreshVerification,
}) => {
  const [mode, setMode] = useState<'signin' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const logoSrc =
    !settings.logoUrl ||
    settings.logoUrl === '/touch_of_wood_logo.jpg' ||
    settings.logoUrl === '/logo.jpg'
      ? officialMainLogo
      : settings.logoUrl;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setIsLoading(true);

    const cleanEmail = email.trim().toLowerCase();

    try {
      if (mode === 'reset') {
        await sendPasswordResetEmail(auth, cleanEmail);
        setInfo(`Password reset link sent to ${cleanEmail}. Check your inbox.`);
        setMode('signin');
      } else {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        if (!cred.user.emailVerified) {
          await sendEmailVerification(cred.user).catch(() => {});
        }
      }
    } catch (err: any) {
      setError(mapFirebaseAuthError(err?.code, err?.message));
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!pendingUser) return;
    setError(null);
    setInfo(null);
    setIsLoading(true);
    try {
      await sendEmailVerification(pendingUser);
      setInfo(`Verification email resent to ${pendingUser.email}. Please check inbox and spam.`);
    } catch (err: any) {
      setError(mapFirebaseAuthError(err?.code, err?.message));
    } finally {
      setIsLoading(false);
    }
  };

  const handleCheckVerification = async () => {
    setError(null);
    setInfo(null);
    setIsLoading(true);
    try {
      if (onRefreshVerification) {
        await onRefreshVerification();
      }
    } catch (err: any) {
      setError(err?.message || 'Could not verify status yet. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignOutPending = async () => {
    setError(null);
    setInfo(null);
    await signOut(auth);
  };

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col justify-center items-center p-4 relative overflow-hidden select-none">
      <div className="absolute top-1/4 -left-32 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 -right-32 w-96 h-96 bg-amber-600/10 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden relative z-10">
        {/* Brand Header */}
        <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-blue-950 p-6 text-white text-center border-b border-slate-800">
          <div className="w-24 h-24 mx-auto mb-3 rounded-2xl bg-white p-2 border border-white/30 flex items-center justify-center shadow-lg">
            <img
              src={logoSrc}
              alt={settings.name}
              className="max-h-full max-w-full object-contain"
            />
          </div>
          <div className="flex items-center justify-center gap-2">
            <h1 className="text-lg font-extrabold tracking-wide">DocuSuit</h1>
            <span className="px-2 py-0.5 text-[10px] font-black tracking-wider uppercase rounded bg-amber-500/20 text-amber-300 border border-amber-400/40">
              V2
            </span>
          </div>
          <p className="text-xs text-slate-300 font-medium mt-0.5">
            Touch Of Wood — Contracts, Quotations &amp; Documentation Suite
          </p>
          <div className="inline-flex items-center gap-1.5 mt-2.5 px-2.5 py-0.5 rounded-full bg-white/10 text-[10px] text-amber-300 font-semibold border border-white/15">
            <ShieldCheck className="w-3 h-3 text-emerald-400" /> Staff Sign-In Portal
          </div>
        </div>

        {/* State 1: One-Time Email Verification Required */}
        {needsEmailVerification && pendingUser ? (
          <div className="p-6 sm:p-7 space-y-4">
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
              <Mail className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Verify Your Email Address (One-Time)</div>
                <p className="mt-1 text-amber-800 leading-relaxed">
                  A verification link was sent to <strong>{pendingUser.email}</strong>. Click the
                  link in your inbox, then press the button below to enter DocuSuit V2.
                </p>
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {info && (
              <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{info}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleCheckVerification}
              disabled={isLoading}
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
              <span>I&apos;ve Verified My Email — Continue</span>
            </button>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={isLoading}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
              >
                Resend Verification Email
              </button>
              <button
                type="button"
                onClick={handleSignOutPending}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        ) : needsAdminApproval && pendingUser ? (
          /* State 2: Account Access Pending or Revoked */
          <div className="p-6 sm:p-7 space-y-4">
            <div className="flex items-start gap-3 p-4 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 text-xs">
              <Clock className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Workspace Access Pending</div>
                <p className="mt-1 text-blue-900 leading-relaxed">
                  Your account (<strong>{pendingUser.email}</strong>) is awaiting activation by the
                  workspace administrator. Once enabled, this screen will unlock automatically.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSignOutPending}
              className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out &amp; Switch Account</span>
            </button>
          </div>
        ) : (
          /* State 3: Clean Email & Password Only Sign-In */
          <div className="p-6 sm:p-7 space-y-4">
            {mode === 'reset' && (
              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
                Enter your work email below to receive a password reset link.
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{error}</span>
              </div>
            )}
            {info && (
              <div className="flex items-start gap-2 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{info}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@touchofwood.ae"
                    className="w-full pl-9 pr-3 py-2.5 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-all placeholder:text-slate-400"
                  />
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                </div>
              </div>

              {mode !== 'reset' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-slate-700">Password</label>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('reset');
                        setError(null);
                        setInfo(null);
                      }}
                      className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password..."
                      className="w-full pl-9 pr-10 py-2.5 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-all placeholder:text-slate-400"
                    />
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="p-1 text-slate-400 hover:text-slate-600 absolute right-3 top-2.5 cursor-pointer"
                      title={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={isLoading || !email.trim() || (mode !== 'reset' && !password.trim())}
                className="w-full mt-1 py-2.5 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs font-bold rounded-xl shadow-md shadow-blue-500/20 flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? (
                  <span>Please wait...</span>
                ) : mode === 'reset' ? (
                  <span>Send Password Reset Link</span>
                ) : (
                  <>
                    <span>Sign In</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              {mode === 'reset' && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                    setInfo(null);
                  }}
                  className="w-full py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Back to Sign In
                </button>
              )}
            </form>

            <p className="text-[11px] text-slate-400 text-center pt-1">
              Staff accounts are issued by your administrator.
            </p>
          </div>
        )}
      </div>

      <p className="text-[11px] text-slate-500 mt-6 text-center">
        Touch of Wood Decoration Works LLC &bull; Abu Dhabi, UAE
      </p>
    </div>
  );
};
