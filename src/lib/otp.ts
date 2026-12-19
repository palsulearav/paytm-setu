export type OtpAction = "signup" | "pan" | "pledge" | "request";

export const DEMO_OTP = "123456";

export function otpProvidersConfigured(): boolean {
  return Boolean(
    import.meta.env.VITE_SUPABASE_SMS ||
    import.meta.env.VITE_FIREBASE_PHONE_AUTH,
  );
}

function otpIdentity(accountEmail?: string): string {
  return `${accountEmail?.trim().toLowerCase() || "anonymous"}:${globalThis.sessionStorage ? "session" : "session"}`;
}

export function isOtpVerified(action: OtpAction, accountEmail?: string): boolean {
  try {
    return sessionStorage.getItem(`paytm-setu.otp.${otpIdentity(accountEmail)}.${action}`) === "verified";
  } catch {
    return false;
  }
}

export function markOtpVerified(action: OtpAction, accountEmail?: string): void {
  try {
    sessionStorage.setItem(`paytm-setu.otp.${otpIdentity(accountEmail)}.${action}`, "verified");
  } catch {
    // The OTP can still complete in-memory for this render if storage is unavailable.
  }
}

export function verifyOtp(digits: string): boolean {
  if (!/^\d{6}$/.test(digits)) return false;
  if (otpProvidersConfigured()) return false;
  return digits === DEMO_OTP;
}
