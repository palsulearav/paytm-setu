import { useEffect, useRef, useState, type FormEvent } from "react";
import { KeyRound, RefreshCw, ShieldCheck, X } from "lucide-react";
import { DEMO_OTP, markOtpVerified, otpProvidersConfigured, verifyOtp, type OtpAction } from "../lib/otp";

interface OtpModalProps {
  action: OtpAction;
  title: string;
  description: string;
  accountEmail?: string;
  onCancel: () => void;
  onVerified: () => void | Promise<void>;
}

export default function OtpModal({ action, title, description, accountEmail, onCancel, onVerified }: OtpModalProps) {
  const [digits, setDigits] = useState("");
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(30);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [busy, onCancel]);

  useEffect(() => {
    if (seconds <= 0) return;
    const timer = window.setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!/^\d{6}$/.test(digits)) {
      setError("Enter the complete 6-digit OTP.");
      return;
    }
    if (!verifyOtp(digits)) {
      setError("The OTP is incorrect. Check the Sandbox Demo OTP.");
      return;
    }
    setBusy(true);
    markOtpVerified(action, accountEmail);
    await onVerified();
  }

  function resend(): void {
    setSeconds(30);
    setDigits("");
    setError("");
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="otp-modal" role="dialog" aria-modal="true" aria-labelledby="otp-modal-title">
        <button className="modal-close" type="button" aria-label="Close OTP verification" onClick={onCancel} disabled={busy}>
          <X size={17} />
        </button>
        <div className="otp-modal-icon"><KeyRound size={21} /></div>
        <span className="section-kicker">HIGH-TRUST ACTION</span>
        <h2 id="otp-modal-title">{title}</h2>
        <p>{description}</p>
        <form onSubmit={(event) => void submit(event)} className="otp-form">
          <label>
            <span>6-digit OTP</span>
            <input
              ref={inputRef}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={digits}
              onChange={(event) => {
                setDigits(event.target.value.replace(/\D/g, "").slice(0, 6));
                setError("");
              }}
              placeholder="••••••"
              aria-label="6-digit OTP"
            />
          </label>
          {error && <div className="otp-error" role="alert">{error}</div>}
          {!otpProvidersConfigured() && (
            <div className="otp-demo-pill">
              <ShieldCheck size={12} />
              Sandbox Demo Mode · Demo OTP <b>{DEMO_OTP}</b>
            </div>
          )}
          <div className="otp-actions">
            <button type="button" className="button button-outline" onClick={resend} disabled={seconds > 0}>
              <RefreshCw size={14} />
              {seconds > 0 ? `Resend in ${seconds}s` : "Resend OTP"}
            </button>
            <button type="submit" className="button button-primary" disabled={busy || digits.length !== 6}>
              {busy ? <RefreshCw size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
              Verify &amp; Continue
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
