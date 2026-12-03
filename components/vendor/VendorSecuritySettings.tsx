'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { evaluatePasswordPolicy } from '@/lib/passwordPolicy';
import { sanitizeOtpDigits } from '@/lib/emailOtpAuth';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import { TurnstileWidget } from '@/components/common/TurnstileWidget';

interface SecurityOverviewPayload {
  email: string;
  emailConfirmed: boolean;
  passwordConfigured: boolean;
  passwordUpdatedAt: string | null;
  mfa: {
    enrolled: boolean;
    currentAal: 'aal1' | 'aal2';
    nextAal: 'aal1' | 'aal2';
    factors: Array<{
      id: string;
      friendlyName: string | null;
      status: string;
      createdAt: string | null;
    }>;
  };
  session: {
    sessionIdSuffix: string;
    issuedAt: string | null;
    expiresAt: string | null;
    inactivityTimeoutMinutes: number;
    maxSessionDays: number;
  };
  notifications: {
    passwordChangeAlerts: boolean;
    mfaChangeAlerts: boolean;
    settlementChangeAlerts: boolean;
  };
  recentActivity: Array<{
    id: string;
    eventType: string;
    status: string;
    deviceSummary: string | null;
    createdAt: string;
  }>;
}

const EVENT_LABELS: Record<string, string> = {
  AUTH_LOGIN_SUCCESS: 'Signed in',
  AUTH_LOGIN_FAILED: 'Failed sign-in attempt',
  AUTH_SIGNUP_INITIATED: 'Account registration started',
  AUTH_PASSWORD_SET: 'Password set up on account',
  AUTH_PASSWORD_CHANGED: 'Password changed',
  AUTH_PASSWORD_RECOVERY_REQUESTED: 'Password recovery requested',
  AUTH_PASSWORD_RECOVERY_COMPLETED: 'Password reset completed',
  MFA_ENROLLED: 'Authenticator app enabled',
  MFA_CHALLENGE_SUCCESS: 'Authenticator verified',
  MFA_CHALLENGE_FAILED: 'Failed authenticator verification',
  MFA_REMOVED: 'Authenticator app removed',
  MFA_RECOVERY_REQUESTED: 'Support-assisted MFA recovery requested',
  STEP_UP_ISSUED: 'Sensitive action verified',
  STEP_UP_DENIED: 'Sensitive action verification denied',
  SESSION_REVOKED_ALL: 'Signed out of all devices',
  SESSION_REVOKED_OTHERS: 'Signed out of other devices',
  SETTLEMENT_CHANGE_BLOCKED_UNAUTH: 'Blocked unverified settlement change',
};

export interface VendorSecuritySettingsProps {
  storeName?: string | null;
  onSecurityChanged?: () => Promise<void> | void;
  onSignedOutAll?: () => Promise<void> | void;
}

export function VendorSecuritySettings({
  storeName,
  onSecurityChanged,
  onSignedOutAll,
}: VendorSecuritySettingsProps) {
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<SecurityOverviewPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Password form state
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [stepUpTotpForPassword, setStepUpTotpForPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [pwStepUpCaptchaToken, setPwStepUpCaptchaToken] = useState('');
  const [pwStepUpCaptchaResetKey, setPwStepUpCaptchaResetKey] = useState(0);
  const turnstileSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();

  // TOTP MFA enrollment state
  const [enrollingMfa, setEnrollingMfa] = useState(false);
  const [enrollFactorId, setEnrollFactorId] = useState<string | null>(null);
  const [enrollQrSvg, setEnrollQrSvg] = useState<string | null>(null);
  const [enrollSecret, setEnrollSecret] = useState<string | null>(null);
  const [enrollCode, setEnrollCode] = useState('');
  const [secretCopied, setSecretCopied] = useState(false);
  const [verifyingEnroll, setVerifyingEnroll] = useState(false);

  // Factor removal state (strictly AAL2 step-up gated)
  const [removingFactorId, setRemovingFactorId] = useState<string | null>(null);
  const [removeStepUpCode, setRemoveStepUpCode] = useState('');
  const [isRemovingFactor, setIsRemovingFactor] = useState(false);

  // Recovery & session revocation state
  const [requestingRecovery, setRequestingRecovery] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState<'others' | 'global' | null>(null);

  const getAuthHeaders = async (): Promise<Record<string, string>> => {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/vendor/security/overview', {
        cache: 'no-store',
        credentials: 'include',
        headers,
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && json.security) {
        setOverview(json.security);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overview) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const policy = evaluatePasswordPolicy(newPassword, {
      email: overview.email,
      storeName,
    });
    if (!policy.valid) {
      setErrorMsg(policy.errors[0]);
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Password confirmation does not match.');
      return;
    }

    setSavingPassword(true);
    try {
      const headers = await getAuthHeaders();
      let stepUpToken: string | undefined;

      if (overview.passwordConfigured) {
        const useTotp = overview.mfa.enrolled;
        if (useTotp && sanitizeOtpDigits(stepUpTotpForPassword).length !== 6) {
          setErrorMsg('Enter a fresh 6-digit code from your authenticator app to change your password.');
          return;
        }
        if (!useTotp && !currentPassword) {
          setErrorMsg('Enter your current password to verify this change.');
          return;
        }

        const stepUpRes = await fetch('/api/vendor/security/step-up', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            action: 'password_change',
            targetParams: { scope: 'self_password' },
            method: useTotp ? 'totp' : 'password',
            totpCode: useTotp ? sanitizeOtpDigits(stepUpTotpForPassword) : undefined,
            password: !useTotp ? currentPassword : undefined,
            captchaToken: !useTotp && pwStepUpCaptchaToken.trim() ? pwStepUpCaptchaToken.trim() : undefined,
          }),
        });
        setPwStepUpCaptchaToken('');
        setPwStepUpCaptchaResetKey((k) => k + 1);
        const stepUpJson = await stepUpRes.json().catch(() => ({}));
        if (!stepUpRes.ok || !stepUpJson.stepUpToken) {
          setErrorMsg(stepUpJson.error || 'Fresh verification failed. Please try again.');
          return;
        }
        stepUpToken = stepUpJson.stepUpToken;
      }

      const saveRes = await fetch('/api/vendor/security/password', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
          ...(stepUpToken ? { 'x-relyvora-step-up': stepUpToken } : {}),
        },
        body: JSON.stringify({
          mode: overview.passwordConfigured ? 'change' : 'migration_setup',
          newPassword,
          confirmPassword,
        }),
      });
      const saveJson = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok || !saveJson.success) {
        setErrorMsg(saveJson.error || 'Could not update password.');
        return;
      }

      setCurrentPassword('');
      setStepUpTotpForPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordForm(false);
      setSuccessMsg(
        overview.passwordConfigured
          ? 'Your password was updated and other active sessions were signed out.'
          : 'Password sign-in is now set up on your existing seller account.'
      );
      await loadOverview();
      await onSecurityChanged?.();
    } catch {
      setErrorMsg('Network error while saving password. Please try again.');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleStartMfaEnrollment = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setEnrollingMfa(true);
    try {
      const { data: existing } = await supabase.auth.mfa.listFactors();
      const stale = (existing?.all || []).filter(
        (f: any) => f.factor_type === 'totp' && f.status === 'unverified'
      );
      for (const f of stale) {
        await supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => {});
      }

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `Relyvora Seller (${new Date().toISOString().slice(0, 10)})`,
      });
      if (error || !data) {
        setErrorMsg(error?.message || 'Unable to start authenticator setup.');
        return;
      }

      setEnrollFactorId(data.id);
      setEnrollQrSvg(data.totp.qr_code);
      setEnrollSecret(data.totp.secret);
      setEnrollCode('');
    } catch {
      setErrorMsg('Unable to start authenticator app enrollment.');
    } finally {
      setEnrollingMfa(false);
    }
  };

  const handleConfirmMfaEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollFactorId) return;
    const clean = sanitizeOtpDigits(enrollCode);
    if (clean.length !== 6) {
      setErrorMsg('Enter the 6-digit code shown in your authenticator app.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setVerifyingEnroll(true);
    try {
      const challenge = await supabase.auth.mfa.challenge({ factorId: enrollFactorId });
      if (challenge.error || !challenge.data?.id) {
        setErrorMsg('Could not start verification challenge. Try again.');
        return;
      }

      const verify = await supabase.auth.mfa.verify({
        factorId: enrollFactorId,
        challengeId: challenge.data.id,
        code: clean,
      });
      if (verify.error) {
        setErrorMsg('That 6-digit code was not accepted. Check your device time and try the next code.');
        return;
      }

      const headers = await getAuthHeaders();
      await fetch('/api/vendor/security/mfa', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ action: 'audit_enrolled' }),
      }).catch(() => {});

      setEnrollFactorId(null);
      setEnrollQrSvg(null);
      setEnrollSecret(null);
      setEnrollCode('');
      setSuccessMsg('Authenticator app two-factor authentication is now enabled on your account.');
      await loadOverview();
      await onSecurityChanged?.();
    } catch {
      setErrorMsg('Unable to verify authenticator code right now.');
    } finally {
      setVerifyingEnroll(false);
    }
  };

  const handleConfirmRemoveFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!removingFactorId) return;
    const clean = sanitizeOtpDigits(removeStepUpCode);
    if (clean.length !== 6) {
      setErrorMsg('Enter a fresh 6-digit authenticator code to remove this factor.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setIsRemovingFactor(true);
    try {
      const headers = await getAuthHeaders();
      const stepUpRes = await fetch('/api/vendor/security/step-up', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          action: 'mfa_remove',
          targetParams: { factorId: removingFactorId },
          method: 'totp',
          totpCode: clean,
          factorId: removingFactorId,
        }),
      });
      const stepUpJson = await stepUpRes.json().catch(() => ({}));
      if (!stepUpRes.ok || !stepUpJson.stepUpToken) {
        setErrorMsg(stepUpJson.error || 'Fresh authenticator verification failed.');
        return;
      }

      const remRes = await fetch('/api/vendor/security/mfa', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
          'x-relyvora-step-up': stepUpJson.stepUpToken,
        },
        body: JSON.stringify({
          action: 'remove_factor',
          factorId: removingFactorId,
        }),
      });
      const remJson = await remRes.json().catch(() => ({}));
      if (!remRes.ok || !remJson.success) {
        setErrorMsg(remJson.error || 'Could not remove authenticator factor.');
        return;
      }

      setRemovingFactorId(null);
      setRemoveStepUpCode('');
      setSuccessMsg('Authenticator factor removed. Enroll a new authenticator app before live payments.');
      await loadOverview();
      await onSecurityChanged?.();
    } catch {
      setErrorMsg('Network error removing authenticator factor.');
    } finally {
      setIsRemovingFactor(false);
    }
  };

  const handleRequestMfaRecovery = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setRequestingRecovery(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/vendor/security/mfa', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          action: 'request_recovery',
          reason: 'Seller requested support-assisted authenticator recovery from Account Security settings.',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Could not submit MFA recovery request.');
        return;
      }
      setSuccessMsg(json.message);
      await loadOverview();
    } catch {
      setErrorMsg('Unable to submit MFA recovery request right now.');
    } finally {
      setRequestingRecovery(false);
    }
  };

  const handleRevokeSessions = async (scope: 'others' | 'global') => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setRevokingSessions(scope);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/vendor/security/sessions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ scope }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Could not revoke sessions.');
        return;
      }

      if (scope === 'global') {
        await supabase.auth.signOut({ scope: 'global' }).catch(() => {});
        await onSignedOutAll?.();
        return;
      }

      setSuccessMsg('All other active sessions have been signed out.');
      await loadOverview();
    } catch {
      setErrorMsg('Unable to update session state right now.');
    } finally {
      setRevokingSessions(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="bg-surface border border-border rounded-2xl p-6 text-center space-y-2">
        <Loader2 className="w-5 h-5 animate-spin text-accent mx-auto" aria-hidden="true" />
        <p className="text-xs text-muted">Loading account security settings...</p>
      </div>
    );
  }

  return (
    <div data-testid="account-security-settings" className="space-y-5">
      {errorMsg && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div role="status" className="p-3.5 rounded-xl bg-accent/10 border border-accent/25 text-xs text-main flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* 1. PASSWORD & ACCOUNT MIGRATION */}
      <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
          <div className="space-y-1">
            <h3 className="text-base font-heading font-semibold text-main flex items-center gap-2">
              <Lock className="w-4 h-4 text-accent" aria-hidden="true" />
              <span>Password sign-in</span>
            </h3>
            <p className="text-xs text-muted">
              {overview?.passwordConfigured
                ? 'Your account uses a password for everyday sign-in. Changing it requires fresh verification and signs out other sessions.'
                : 'Set up a password on your existing seller account so you no longer need an email code on every sign-in.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowPasswordForm((prev) => !prev);
              setErrorMsg(null);
              setSuccessMsg(null);
            }}
            className="shrink-0 px-3.5 py-2 rounded-xl bg-site hover:bg-border/30 border border-border text-xs font-semibold text-main cursor-pointer"
          >
            {showPasswordForm
              ? 'Cancel'
              : overview?.passwordConfigured
                ? 'Change password'
                : 'Set up password'}
          </button>
        </div>

        <div className="flex items-center justify-between text-xs">
          <span className="text-muted">Status</span>
          <span
            className={`font-semibold inline-flex items-center gap-1 ${
              overview?.passwordConfigured ? 'text-accent' : 'text-amber-800'
            }`}
          >
            {overview?.passwordConfigured ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Password configured</span>
              </>
            ) : (
              <>
                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Not yet set up</span>
              </>
            )}
          </span>
        </div>

        {showPasswordForm && (
          <form onSubmit={handleSavePassword} noValidate className="pt-3 border-t border-border space-y-4 max-w-md">
            {overview?.passwordConfigured && (
              overview.mfa.enrolled ? (
                <div className="space-y-1.5">
                  <label htmlFor="sec-pw-totp" className="block text-xs font-semibold text-main">
                    Fresh 6-digit authenticator code
                  </label>
                  <input
                    id="sec-pw-totp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={stepUpTotpForPassword}
                    onChange={(e) => setStepUpTotpForPassword(sanitizeOtpDigits(e.target.value))}
                    placeholder="000000"
                    className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm font-heading tabular-nums tracking-[0.2em] text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label htmlFor="sec-current-pw" className="block text-xs font-semibold text-main">
                    Current password
                  </label>
                  <input
                    id="sec-current-pw"
                    type={showPasswords ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter your current password"
                    className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                  />
                </div>
              )
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="sec-new-pw" className="block text-xs font-semibold text-main">
                  New password
                </label>
                <button
                  type="button"
                  onClick={() => setShowPasswords((p) => !p)}
                  className="text-[11px] font-medium text-muted hover:text-main inline-flex items-center gap-1 cursor-pointer"
                >
                  {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showPasswords ? 'Hide' : 'Show'}</span>
                </button>
              </div>
              <input
                id="sec-new-pw"
                type={showPasswords ? 'text' : 'password'}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 15 characters"
                className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
              />
              <PasswordStrengthMeter
                password={newPassword}
                email={overview?.email}
                storeName={storeName}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sec-confirm-pw" className="block text-xs font-semibold text-main">
                Confirm new password
              </label>
              <input
                id="sec-confirm-pw"
                type={showPasswords ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className="w-full bg-site border border-border rounded-xl px-3.5 py-2.5 text-sm text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
              />
            </div>

            {overview?.passwordConfigured && !overview.mfa.enrolled && (
              <TurnstileWidget
                siteKey={turnstileSiteKey}
                resetKey={pwStepUpCaptchaResetKey}
                theme="light"
                appearance="interaction-only"
                onVerify={(token) => setPwStepUpCaptchaToken(token)}
                onExpire={() => setPwStepUpCaptchaToken('')}
              />
            )}

            <button
              type="submit"
              disabled={savingPassword}
              className="px-4 py-2.5 rounded-xl bg-accent hover:opacity-95 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {savingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              <span>{overview?.passwordConfigured ? 'Update password' : 'Save password'}</span>
            </button>
          </form>
        )}
      </div>

      {/* 2. TWO-FACTOR AUTHENTICATION (AUTHENTICATOR APP TOTP) */}
      <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
          <div className="space-y-1">
            <h3 className="text-base font-heading font-semibold text-main flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-accent" aria-hidden="true" />
              <span>Two-factor authentication (Authenticator app)</span>
            </h3>
            <p className="text-xs text-muted">
              Protect your seller account and settlement details using an authenticator app (Google Authenticator, Authy, 1Password, or Apple Passwords). Required before live financial operations.
            </p>
          </div>
          {!enrollQrSvg && (
            <button
              type="button"
              disabled={enrollingMfa}
              onClick={handleStartMfaEnrollment}
              className="shrink-0 px-3.5 py-2 rounded-xl bg-accent hover:opacity-95 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {enrollingMfa ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{overview?.mfa.enrolled ? 'Add another authenticator' : 'Set up authenticator app'}</span>
            </button>
          )}
        </div>

        {/* Enrolled factors */}
        {overview && overview.mfa.factors.length > 0 ? (
          <div className="space-y-2.5">
            {overview.mfa.factors.map((factor) => (
              <div
                key={factor.id}
                className="p-3.5 rounded-xl bg-site border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-main flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                    <span>{factor.friendlyName || 'Authenticator app'}</span>
                  </p>
                  <p className="text-[11px] text-muted">
                    Status: Verified · Current session assurance: {overview.mfa.currentAal.toUpperCase()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRemovingFactorId(removingFactorId === factor.id ? null : factor.id);
                    setRemoveStepUpCode('');
                    setErrorMsg(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-center"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
            No authenticator app is enrolled yet. Enroll one now to protect settlement bank changes and meet live launch requirements.
          </div>
        )}

        {/* Factor removal AAL2 confirmation */}
        {removingFactorId && (
          <form onSubmit={handleConfirmRemoveFactor} className="p-4 rounded-xl bg-rose-50/70 border border-rose-200 space-y-3 max-w-md">
            <p className="text-xs font-semibold text-rose-900">
              Confirm authenticator removal with a fresh 6-digit code
            </p>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={removeStepUpCode}
              onChange={(e) => setRemoveStepUpCode(sanitizeOtpDigits(e.target.value))}
              placeholder="Enter 6-digit authenticator code"
              className="w-full bg-surface border border-rose-200 rounded-xl px-3.5 py-2 text-sm tabular-nums tracking-[0.2em] text-main"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isRemovingFactor || removeStepUpCode.length !== 6}
                className="px-3.5 py-2 rounded-xl bg-rose-700 hover:opacity-95 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isRemovingFactor ? 'Removing...' : 'Verify and remove'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRemovingFactorId(null);
                  setRemoveStepUpCode('');
                }}
                className="px-3 py-2 rounded-xl text-xs font-semibold text-muted hover:text-main cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* QR Code & Manual Secret Enrollment Flow */}
        {enrollQrSvg && enrollFactorId && (
          <form onSubmit={handleConfirmMfaEnrollment} className="p-4 sm:p-5 rounded-2xl bg-site border border-border space-y-4">
            <div className="space-y-1">
              <h4 className="text-sm font-heading font-semibold text-main">
                Scan QR code with your authenticator app
              </h4>
              <p className="text-xs text-muted">
                Open your authenticator app, scan this QR code (or copy the manual setup key below), then enter the 6-digit code it generates.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-start gap-5">
              <div className="p-3 bg-surface border border-border rounded-2xl shrink-0">
                <img
                  src={enrollQrSvg}
                  alt="Authenticator app QR code"
                  className="w-40 h-40"
                />
              </div>

              <div className="space-y-3 flex-1 min-w-0">
                {enrollSecret && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Manual setup key
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="px-3 py-2 rounded-xl bg-surface border border-border text-xs font-mono text-main break-all select-all">
                        {enrollSecret}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(enrollSecret);
                          setSecretCopied(true);
                          setTimeout(() => setSecretCopied(false), 2000);
                        }}
                        className="px-3 py-2 rounded-xl bg-surface border border-border text-xs font-semibold text-main hover:bg-border/20 inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        {secretCopied ? <Check className="w-3.5 h-3.5 text-accent" /> : <Copy className="w-3.5 h-3.5 text-muted" />}
                        <span>{secretCopied ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5 max-w-xs">
                  <label htmlFor="mfa-enroll-code" className="block text-xs font-semibold text-main">
                    Enter first 6-digit code
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="mfa-enroll-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={enrollCode}
                      onChange={(e) => setEnrollCode(sanitizeOtpDigits(e.target.value))}
                      placeholder="000000"
                      className="w-full bg-surface border border-border rounded-xl pl-9 pr-3 py-2.5 text-sm font-heading tabular-nums font-bold tracking-[0.25em] text-main focus:outline-none focus:ring-2 focus:border-accent focus:ring-accent/20"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={verifyingEnroll || enrollCode.length !== 6}
                    className="px-4 py-2 rounded-xl bg-accent hover:opacity-95 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {verifyingEnroll ? 'Verifying...' : 'Verify and enable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEnrollFactorId(null);
                      setEnrollQrSvg(null);
                      setEnrollSecret(null);
                      setEnrollCode('');
                    }}
                    className="px-3 py-2 rounded-xl text-xs font-semibold text-muted hover:text-main cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </form>
        )}

        {/* Lost Device Recovery Guidance */}
        <div className="pt-3 border-t border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-main">Lost authenticator device recovery</p>
            <p className="text-[11px] text-muted leading-relaxed">
              Supabase Auth does not issue native TOTP backup codes. For your protection, email-only MFA resets are never allowed—recovery requires identity verification with Relyvora Security Support.
            </p>
          </div>
          {overview?.mfa.enrolled && (
            <button
              type="button"
              disabled={requestingRecovery}
              onClick={handleRequestMfaRecovery}
              className="shrink-0 px-3 py-2 rounded-xl bg-site hover:bg-border/30 border border-border text-xs font-semibold text-main cursor-pointer disabled:opacity-50"
            >
              {requestingRecovery ? 'Submitting...' : 'Request support recovery'}
            </button>
          )}
        </div>
      </div>

      {/* 3. ACTIVE SESSION & SIGN OUT OF ALL DEVICES */}
      <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="border-b border-border pb-3">
          <h3 className="text-base font-heading font-semibold text-main">
            Active session &amp; devices
          </h3>
          <p className="text-xs text-muted mt-0.5">
            Sessions stay active for convenient daily access with automatic refresh, {overview?.session.inactivityTimeoutMinutes || 60}-minute inactivity review guidance, and {overview?.session.maxSessionDays || 7}-day maximum lifetime.
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-site border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div>
            <p className="font-semibold text-main">Current authenticated session</p>
            <p className="text-[11px] text-muted">
              Session ref …{overview?.session.sessionIdSuffix || 'active'}
              {overview?.session.issuedAt
                ? ` · Signed in ${new Date(overview.session.issuedAt).toLocaleString('en-NG', {
                    timeZone: 'Africa/Lagos',
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })} WAT`
                : ''}
            </p>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-accent/10 text-accent text-[11px] font-semibold self-start sm:self-center">
            Active now
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={revokingSessions !== null}
            onClick={() => handleRevokeSessions('others')}
            className="px-3.5 py-2 rounded-xl bg-site hover:bg-border/30 border border-border text-xs font-semibold text-main cursor-pointer disabled:opacity-50"
          >
            {revokingSessions === 'others' ? 'Signing out others...' : 'Sign out of other devices'}
          </button>
          <button
            type="button"
            disabled={revokingSessions !== null}
            onClick={() => handleRevokeSessions('global')}
            className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{revokingSessions === 'global' ? 'Signing out all...' : 'Sign out of all devices'}</span>
          </button>
        </div>
      </div>

      {/* 4. VERIFIED EMAIL & SECURITY NOTIFICATIONS */}
      <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-3">
        <h3 className="text-base font-heading font-semibold text-main">
          Verified email &amp; security notifications
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-site border border-border space-y-1">
            <p className="text-muted">Verified sign-in email</p>
            <p className="font-semibold text-main">{overview?.email}</p>
            <p className="text-[11px] text-accent font-medium">
              {overview?.emailConfirmed ? 'Verified' : 'Pending verification'}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-site border border-border space-y-1">
            <p className="text-muted">Security email alerts</p>
            <p className="font-semibold text-main">Always enabled</p>
            <p className="text-[11px] text-muted">
              Sent for password updates, authenticator changes, and settlement bank changes.
            </p>
          </div>
        </div>
      </div>

      {/* 5. RECENT SECURITY ACTIVITY (AUTHORITATIVE ONLY) */}
      <div className="bg-surface border border-border rounded-2xl p-5 sm:p-6 space-y-3">
        <div>
          <h3 className="text-base font-heading font-semibold text-main">
            Recent security activity
          </h3>
          <p className="text-xs text-muted mt-0.5">
            Recorded security changes and verification events on your account.
          </p>
        </div>

        {overview && overview.recentActivity.length > 0 ? (
          <div className="divide-y divide-border border border-border rounded-xl overflow-hidden">
            {overview.recentActivity.map((item) => (
              <div
                key={item.id}
                className="px-4 py-3 bg-surface flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
              >
                <div>
                  <p className="font-semibold text-main">
                    {EVENT_LABELS[item.eventType] || item.eventType}
                  </p>
                  {item.deviceSummary && (
                    <p className="text-[11px] text-muted">{item.deviceSummary}</p>
                  )}
                </div>
                <div className="text-[11px] text-muted tabular-nums">
                  {new Date(item.createdAt).toLocaleString('en-NG', {
                    timeZone: 'Africa/Lagos',
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}{' '}
                  WAT
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted bg-site border border-border rounded-xl p-4">
            No security changes recorded yet. Password changes, authenticator setup, and session revocations will appear here.
          </p>
        )}
      </div>
    </div>
  );
}
