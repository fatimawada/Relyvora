# Supabase Hosted Email Templates — 6-Digit OTP Configuration

Relyvora Nigeria uses **six-digit numerical email verification codes (`{{ .Token }}`)** for seller registration and sign-in. **Magic sign-in links (`{{ .ConfirmationURL }}`) are NOT used.**

Supabase Auth (`supabase.auth.signInWithOtp`) always renders the email template configured inside each hosted Supabase project under **Authentication → Email Templates**:

- **Existing seller sign-in (`shouldCreateUser: false`)** renders the **Magic Link** template.
- **New seller registration (`shouldCreateUser: true`)** renders the **Confirm signup** template.

---

## Target Supabase Projects

| Environment | Application URL | Supabase Project Ref | Current Hosted Config Observed | Required Dashboard Changes |
| :--- | :--- | :--- | :--- | :--- |
| **Staging** | `https://staging.relyvora.com` | `bepvqjqjybhhpsfbblqk` | `Email OTP Length = 8`; `Magic Link` template renders `{{ .ConfirmationURL }}` only (zero `{{ .Token }}`) | 1. Set **Authentication → Providers → Email → Email OTP Length = `6`**.<br>2. Update **both** `Magic Link` and `Confirm signup` templates below (`{{ .Token }}` only, zero `{{ .ConfirmationURL }}`). |
| **Production** | `https://ng.relyvora.com` | `mxkoazidkhktqrnhrgyh` | `Email OTP Length = 6`; templates render `{{ .Token }}`, but `Magic Link` subject says `"Your sign-in link"` and both templates include a secondary `{{ .ConfirmationURL }}` link | Update **both** `Magic Link` and `Confirm signup` templates below so subject is `"Your Relyvora sign-in code"` and neither template contains a magic sign-in link (`{{ .ConfirmationURL }}`). |

> **Dashboard Navigation:**
> 1. **OTP Length (Staging required):** Open `bepvqjqjybhhpsfbblqk` in Supabase Dashboard → **Authentication** → **Providers** → **Email** → set **Email OTP Length** from `8` to **`6`** → click **Save**.
> 2. **Email Templates (Staging & Production):** Open the target project → **Authentication** → **Email Templates** → edit **Magic Link** and **Confirm signup** → click **Save**.
> 3. **SMTP Settings:** Keep **Authentication → SMTP Settings** enabled with `smtp.resend.com`, sender `"Relyvora" <no-reply@relyvora.com>`, and `Minimum interval per user = 60` seconds.

---

## 1. Magic Link Template (Existing Seller Sign-In)

- **Subject:** `Your Relyvora sign-in code`
- **Body (HTML):**

```html
<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F4F6F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0A1B3D;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#FFFFFF;border:1px solid #E2E7EF;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #E2E7EF;background-color:#0A1B3D;">
          <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">Relyvora</span>
          <span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background-color:rgba(15,163,107,0.2);color:#7AF0BE;font-size:11px;font-weight:600;">Nigeria</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h2 style="margin:0 0 12px;font-size:20px;line-height:1.3;font-weight:700;color:#0A1B3D;">
            Your Relyvora sign-in code
          </h2>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#5A6880;">
            Enter this six-digit verification code on Relyvora to sign in to your seller account:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#F4F6F9;border:1px solid #E2E7EF;border-radius:12px;text-align:center;">
            <span style="font-size:32px;font-weight:700;letter-spacing:8px;color:#0B6E55;font-variant-numeric:tabular-nums;">{{ .Token }}</span>
          </div>
          <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#5A6880;">
            This code expires shortly and can only be used once. Do not share this code with anyone.
          </p>
          <p style="margin:0;font-size:12px;line-height:1.6;color:#5A6880;">
            If you did not request this sign-in code, you can safely ignore this email.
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

## 2. Confirm Signup Template (New Seller Registration)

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
          <span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background-color:rgba(15,163,107,0.2);color:#7AF0BE;font-size:11px;font-weight:600;">Nigeria</span>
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
            This code expires shortly and can only be used once. Do not share this code with anyone.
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
