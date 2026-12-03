'use client';

import React from 'react';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import {
  PASSWORD_MAX_UTF8_BYTES,
  PASSWORD_MIN_LENGTH,
  evaluatePasswordPolicy,
} from '@/lib/passwordPolicy';

export interface PasswordStrengthMeterProps {
  password: string;
  email?: string | null;
  storeName?: string | null;
}

export function PasswordStrengthMeter({
  password,
  email,
  storeName,
}: PasswordStrengthMeterProps) {
  if (!password) {
    return (
      <p className="text-[11px] text-muted leading-relaxed">
        Use at least {PASSWORD_MIN_LENGTH} characters (up to {PASSWORD_MAX_UTF8_BYTES} bytes). A passphrase or password manager works best.
      </p>
    );
  }

  const result = evaluatePasswordPolicy(password, { email, storeName });
  const barColors = ['bg-rose-500', 'bg-amber-500', 'bg-emerald-500', 'bg-accent'];
  const activeColor = barColors[Math.max(0, Math.min(result.score - 1, 3))];
  const labelMap = {
    weak: 'Needs strengthening',
    fair: 'Fair',
    strong: 'Strong',
    very_strong: 'Very strong',
  };

  return (
    <div className="space-y-1.5" aria-live="polite">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span
          className={`font-semibold inline-flex items-center gap-1 ${
            result.valid ? 'text-accent' : 'text-amber-800'
          }`}
        >
          {result.valid ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
          )}
          <span>{labelMap[result.strength]}</span>
        </span>
        <span className="text-muted tabular-nums">
          {result.length} chars · {result.utf8Bytes}/{PASSWORD_MAX_UTF8_BYTES} bytes
        </span>
      </div>

      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
        {[1, 2, 3, 4].map((segment) => (
          <div
            key={segment}
            className={`h-1.5 rounded-full transition-colors ${
              result.score >= segment ? activeColor : 'bg-border'
            }`}
          />
        ))}
      </div>

      <p className={`text-[11px] leading-snug ${result.valid ? 'text-muted' : 'text-amber-900'}`}>
        {result.feedback}
      </p>
    </div>
  );
}
