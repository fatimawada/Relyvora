# Supabase Hosted Auth Email Templates & Configuration Parity Checklist

Relyvora Nigeria uses a **hybrid authentication architecture**:
- **Ordinary seller sign-in:** Email + password (`signInWithPassword`) — sends **zero** routine sign-in emails.
- **Email ownership verification, password recovery & existing OTP-only migration:** Six-digit numerical verification codes (`{{ .Token }}`) ONLY. **Magic sign-in links (`{{ .ConfirmationURL }}`) are NOT used.**
- **Security notifications:** Password changed, authenticator MFA enabled/removed, and MFA recovery alerts sent via Resend (`no-reply@relyvora.com`).

---

## 1. Staging vs Production Hosted Supabase Parity Checklist

> **Never modify Production (`mxkoazidkhktqrnhrgyh`) settings silently.** Apply and verify every setting in **Staging (`bepvqjqjybhhpsfbblqk`)** first.

| Hosted Supabase Setting (Dashboard Path) | Staging (`bepvqjqjybhhpsfbblqk`) | Production (`mxkoazidkhktqrnhrgyh`) | Approved Target Value |
| :--- | :--- | :--- | :--- |
| **Email Provider** (`Authentication → Providers → Email`) | Enabled | Enabled | Enabled (`Confirm email = ON`) |
| **Email OTP Length** (`Authentication → Providers → Email`) | Currently `8` *(MUST update)* | Currently `6` | **`6` digits** |
| **Email OTP Expiration** (`Authentication → Providers → Email`) | Verify | Verify | **`600` seconds** (10 minutes) |
| **Minimum Password Length** (`Authentication → Providers → Email`) | Verify | Verify | **`15` characters** (no arbitrary symbol rule) |
| **Leaked Password Protection (HIBP)** (`Authentication → Providers → Email`) | Plan-dependent | Plan-dependent | Enable if on **Supabase Pro (\$25/mo) or higher** *(server-side blocklist in `lib/passwordPolicy.ts` runs on all plans)* |
| **TOTP Multi-Factor Authentication** (`Authentication → Multi-Factor`) | Enabled | Enabled | **Enabled (`TOTP = ON`)** |
| **Session Timeouts** (`Authentication → Sessions`) | Verify | Verify | **Time-box: `7` days**; **Inactivity timeout: `1` hour (`60` min)**; **Refresh token reuse interval: `10`s** *(Pro plan feature if custom timeouts gated)* |
| **Custom SMTP** (`Authentication → SMTP Settings`) | `smtp.resend.com` | `smtp.resend.com` | **ON**, sender `"Relyvora" <no-reply@relyvora.com>`, min interval **`60`s** |
| **Captcha Protection** (`Authentication → Attack Protection`) | Turnstile ON | Turnstile ON | **Cloudflare Turnstile ON** |
| **Confirm Signup Template** | Update below | Update below | Branded 6-digit `{{ .Token }}` ONLY (zero links) |
| **Reset Password Template** | Update below | Update below | Branded 6-digit `{{ .Token }}` ONLY (zero links) |
| **Change Email Template** | Update below | Update below | Branded 6-digit `{{ .Token }}` ONLY (zero links) |
| **Magic Link Template** *(existing seller migration OTP)* | Currently link-only *(MUST update)* | Update subject & remove fallback link | Branded 6-digit `{{ .Token }}` ONLY (zero links) |

---

## 2. Hosted Supabase Email Templates (`Authentication → Email Templates`)

### 2A. Confirm Signup (New Seller Email Verification)
- **Subject:** `Confirm your Relyvora email`
- **Body (HTML):**

```html
<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F4F6F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0A1B3D;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#FFFFFF;border:1px solid #E2E7EF;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #E2E7EF;background-color:#0A1B3D;">
          <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">Relyvora</span>
          <span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background-color:rgba(15,163,107,0.2);color:#7AF0BE;font-size:11px;font-weight:600;">Email Verification</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h2 style="margin:0 0 12px;font-size:20px;line-height:1.3;font-weight:700;color:#0A1B3D;">
            Confirm your Relyvora email
          </h2>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#5A6880;">
            Enter this six-digit verification code on Relyvora to confirm your email address and finish creating your seller account:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#F4F6F9;border:1px solid #E2E7EF;border-radius:12px;text-align:center;">
            <span style="font-size:32px;font-weight:700;letter-spacing:8px;color:#0B6E55;font-variant-numeric:tabular-nums;">{{ .Token }}</span>
          </div>
          <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#5A6880;">
            This verification code expires shortly and can only be used once. Do not share this code with anyone.
          </p>
          <p style="margin:0;font-size:12px;line-height:1.6;color:#5A6880;">
            If you did not create a Relyvora seller account, you can safely ignore this email.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #E2E7EF;background-color:#F4F6F9;font-size:11px;color:#5A6880;">
          Relyvora Technologies Limited (RC 9982218) · Need help? Contact support@relyvora.com
        </td>
      </tr>
    </table>
  </body>
</html>
```

---

### 2B. Reset Password (Password Recovery — `type: 'recovery'`)
- **Subject:** `Your Relyvora password recovery code`
- **Body (HTML):**

```html
<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F4F6F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0A1B3D;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#FFFFFF;border:1px solid #E2E7EF;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #E2E7EF;background-color:#0A1B3D;">
          <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">Relyvora</span>
          <span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background-color:rgba(15,163,107,0.2);color:#7AF0BE;font-size:11px;font-weight:600;">Password Recovery</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h2 style="margin:0 0 12px;font-size:20px;line-height:1.3;font-weight:700;color:#0A1B3D;">
            Reset your Relyvora password
          </h2>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#5A6880;">
            Enter this six-digit recovery code on Relyvora to verify your request and create a new password:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#F4F6F9;border:1px solid #E2E7EF;border-radius:12px;text-align:center;">
            <span style="font-size:32px;font-weight:700;letter-spacing:8px;color:#0B6E55;font-variant-numeric:tabular-nums;">{{ .Token }}</span>
          </div>
          <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#5A6880;">
            This recovery code expires shortly and can only be used once. If two-factor authentication is enabled on your account, you will still be asked for your authenticator app code.
          </p>
          <p style="margin:0;font-size:12px;line-height:1.6;color:#5A6880;">
            If you did not request a password reset, ignore this email and keep your account secure.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #E2E7EF;background-color:#F4F6F9;font-size:11px;color:#5A6880;">
          Relyvora Technologies Limited (RC 9982218) · Security Support: support@relyvora.com
        </td>
      </tr>
    </table>
  </body>
</html>
```

---

### 2C. Magic Link (Existing Seller Password-Setup Migration OTP)
- **Subject:** `Your Relyvora account verification code`
- **Body (HTML):**

```html
<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F4F6F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0A1B3D;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#FFFFFF;border:1px solid #E2E7EF;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #E2E7EF;background-color:#0A1B3D;">
          <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">Relyvora</span>
          <span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background-color:rgba(15,163,107,0.2);color:#7AF0BE;font-size:11px;font-weight:600;">Account Verification</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h2 style="margin:0 0 12px;font-size:20px;line-height:1.3;font-weight:700;color:#0A1B3D;">
            Verify your Relyvora account
          </h2>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#5A6880;">
            Enter this six-digit verification code on Relyvora to verify ownership of your existing seller account and set up your password:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#F4F6F9;border:1px solid #E2E7EF;border-radius:12px;text-align:center;">
            <span style="font-size:32px;font-weight:700;letter-spacing:8px;color:#0B6E55;font-variant-numeric:tabular-nums;">{{ .Token }}</span>
          </div>
          <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#5A6880;">
            This code expires shortly and can only be used once. Do not share this code with anyone.
          </p>
          <p style="margin:0;font-size:12px;line-height:1.6;color:#5A6880;">
            If you did not request this code, you can safely ignore this email.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #E2E7EF;background-color:#F4F6F9;font-size:11px;color:#5A6880;">
          Relyvora Technologies Limited (RC 9982218) · Security Support: support@relyvora.com
        </td>
      </tr>
    </table>
  </body>
</html>
```

---

### 2D. Change Email Address
- **Subject:** `Confirm your new Relyvora email address`
- **Body (HTML):**

```html
<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F4F6F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0A1B3D;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#FFFFFF;border:1px solid #E2E7EF;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #E2E7EF;background-color:#0A1B3D;">
          <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">Relyvora</span>
          <span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background-color:rgba(15,163,107,0.2);color:#7AF0BE;font-size:11px;font-weight:600;">Email Update</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h2 style="margin:0 0 12px;font-size:20px;line-height:1.3;font-weight:700;color:#0A1B3D;">
            Confirm your new email address
          </h2>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#5A6880;">
            Enter this six-digit verification code on Relyvora to confirm updating your registered email address:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#F4F6F9;border:1px solid #E2E7EF;border-radius:12px;text-align:center;">
            <span style="font-size:32px;font-weight:700;letter-spacing:8px;color:#0B6E55;font-variant-numeric:tabular-nums;">{{ .Token }}</span>
          </div>
          <p style="margin:0;font-size:12px;line-height:1.6;color:#5A6880;">
            If you did not request an email change, sign out of all devices immediately and contact support@relyvora.com.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #E2E7EF;background-color:#F4F6F9;font-size:11px;color:#5A6880;">
          Relyvora Technologies Limited (RC 9982218) · Security Support: support@relyvora.com
        </td>
      </tr>
    </table>
  </body>
</html>
```

---

## 3. Security Notification Emails (Delivered Automatically via Resend in `lib/securityAudit.ts`)

These branded security notifications are automatically dispatched through Resend (`RESEND_API_KEY` / `no-reply@relyvora.com`) with zero secrets or codes in the email body:
1. **Password Changed / Set:** Subject `"Your Relyvora password was changed"` / `"Your Relyvora password is now set"` (triggered by `POST /api/vendor/security/password`).
2. **MFA Enrolled:** Subject `"Authenticator app two-factor authentication enabled"` (triggered by `POST /api/vendor/security/mfa` `audit_enrolled`).
3. **MFA Removed:** Subject `"Authenticator app removed from your Relyvora account"` (triggered by `POST /api/vendor/security/mfa` `remove_factor`).
4. **MFA Recovery Requested:** Subject `"Relyvora authenticator recovery request received"` (triggered by `POST /api/vendor/security/mfa` `request_recovery`).
