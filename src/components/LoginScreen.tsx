import { useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  KeyRound,
  Landmark,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
  Store,
  UserRound,
} from "lucide-react";
import {
  DEMO_CREDENTIALS,
  signIn,
  signUpLocal,
  type AuthSession,
} from "../lib/auth";
import type { DemoUser } from "../lib/types";
import { isOtpVerified } from "../lib/otp";
import { PAN_REGEX, hashPan, maskPan, savePanKyc } from "../lib/security";
import OtpModal from "./OtpModal";

type AuthMode = "signin" | "signup";

export default function LoginScreen({
  onAuthenticated,
}: {
  onAuthenticated: (session: AuthSession) => void;
}) {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<DemoUser["role"]>("merchant");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pan, setPan] = useState("");
  const [otpOpen, setOtpOpen] = useState(false);

  async function completeSignup(): Promise<void> {
    setBusy(true);
    try {
      const session = await signUpLocal({ name, email, password, role });
      if (role === "merchant") {
        const normalizedPan = pan.trim().toUpperCase();
        savePanKyc(session.id, {
          maskedPan: maskPan(normalizedPan),
          panHash: await hashPan(normalizedPan),
          verifiedAt: new Date().toISOString(),
        });
      }
      setOtpOpen(false);
      onAuthenticated(session);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create account.");
      setOtpOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError("");
    if (mode === "signup") {
      if (role === "merchant") {
        const normalizedPan = pan.trim().toUpperCase();
        if (!PAN_REGEX.test(normalizedPan)) {
          setError("Enter a valid Indian PAN in the format ABCDE1234F.");
          return;
        }
      }
      if (!isOtpVerified("signup", email)) {
        setOtpOpen(true);
        return;
      }
    }
    setBusy(true);
    try {
      const session = mode === "signin"
        ? await signIn(email, password)
        : await signUpLocal({ name, email, password, role });
      if (mode === "signup" && role === "merchant") {
        savePanKyc(session.id, {
          maskedPan: maskPan(pan.trim().toUpperCase()),
          panHash: await hashPan(pan.trim().toUpperCase()),
          verifiedAt: new Date().toISOString(),
        });
      }
      onAuthenticated(session);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not authenticate.");
    } finally {
      setBusy(false);
    }
  }

  function useCredential(credential: typeof DEMO_CREDENTIALS[number]): void {
    setMode("signin");
    setName(credential.name);
    setEmail(credential.email);
    setPassword(credential.password);
    setRole(credential.role);
    setError("");
  }

  async function demoLogin(credential: typeof DEMO_CREDENTIALS[number]): Promise<void> {
    setError("");
    setBusy(true);
    try {
      onAuthenticated(await signIn(credential.email, credential.password));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not sign in to the demo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-hero">
        <div className="auth-hero-glow auth-hero-glow-one" />
        <div className="auth-hero-glow auth-hero-glow-two" />
        <div className="auth-hero-content">
          <div className="auth-brand">
            <div className="auth-brand-mark"><span /><i /></div>
            <span>PAYTM <b>SETU</b></span>
          </div>
          <div className="auth-hero-copy">
            <span className="auth-kicker"><i /> CREDIT, CONNECTED</span>
            <h1>Small business deserves credit that moves at its pace.</h1>
            <p>
              Turning DPDP-consented QR cash flows into proactive, flexible working capital
            </p>
          </div>
          <div className="auth-trust-list">
            <TrustBadge icon={<Landmark size={17} />} label="RBI NBFC-P2P Partner Route" />
            <TrustBadge icon={<ShieldCheck size={17} />} label="DPDP Act Compliant" />
            <TrustBadge icon={<Sparkles size={17} />} label="AI-Core Zero-Hallucination Math" />
          </div>
          <div className="auth-hero-footer">
            <div className="auth-hero-stat"><b>01</b><span>Consent first</span></div>
            <div className="auth-hero-stat"><b>02</b><span>Auditable math</span></div>
            <div className="auth-hero-stat"><b>03</b><span>Individual P2P</span></div>
          </div>
        </div>
      </section>

      <section className="auth-main">
        <div className="auth-card">
          <div className="auth-mobile-brand">
            <div className="auth-brand-mark"><span /><i /></div>
            <span>PAYTM <b>SETU</b></span>
          </div>
          <div className="auth-card-heading">
            <span className="auth-card-eyebrow">WELCOME TO YOUR SETU</span>
            <h2>{mode === "signin" ? "Sign in to continue" : "Create your account"}</h2>
            <p>
              {mode === "signin"
                ? "Choose your portal and pick up where you left off."
                : "Set up a local demo profile to explore your portal."}
            </p>
          </div>

          <div className="auth-tabs" role="tablist" aria-label="Account access">
            <button
              type="button"
              className={mode === "signin" ? "auth-tab auth-tab-active" : "auth-tab"}
              role="tab"
              aria-selected={mode === "signin"}
              onClick={() => { setMode("signin"); setError(""); }}
            >
              Sign In
            </button>
            <button
              type="button"
              className={mode === "signup" ? "auth-tab auth-tab-active" : "auth-tab"}
              role="tab"
              aria-selected={mode === "signup"}
              onClick={() => { setMode("signup"); setError(""); }}
            >
              Create Account
            </button>
          </div>

          <form className="auth-form" onSubmit={(event) => void submit(event)}>
            {mode === "signup" && (
              <label className="auth-field">
                <span>Full name</span>
                <div className="auth-input-wrap">
                  <UserRound size={16} />
                  <input
                    autoComplete="name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Your name"
                    required
                  />
                </div>
              </label>
            )}
            <label className="auth-field">
              <span>Email address</span>
              <div className="auth-input-wrap">
                <Mail size={16} />
                <input
                  autoComplete="email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  required
                />
              </div>
            </label>
            <label className="auth-field">
              <span>Password</span>
              <div className="auth-input-wrap">
                <KeyRound size={16} />
                <input
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={mode === "signup" ? "At least 6 characters" : "Enter your password"}
                  minLength={mode === "signup" ? 6 : undefined}
                  required
                />
              </div>
            </label>
            {mode === "signup" && role === "merchant" && (
              <label className="auth-field">
                <span>PAN Card</span>
                <div className="auth-input-wrap">
                  <ShieldCheck size={16} />
                  <input
                    value={pan}
                    onChange={(event) => setPan(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10))}
                    placeholder="ABCDE1234F"
                    autoComplete="off"
                    maxLength={10}
                    required
                  />
                </div>
                <small className={PAN_REGEX.test(pan) ? "pan-valid" : "pan-format"}>
                  {PAN_REGEX.test(pan) ? "PAN format valid" : "Format: 5 letters · 4 digits · 1 letter"}
                </small>
              </label>
            )}
            <label className="auth-field">
              <span>Portal role</span>
              <div className="auth-input-wrap auth-select-wrap">
                {role === "merchant" ? <Store size={16} /> : <Landmark size={16} />}
                <select
                  value={role}
                  onChange={(event) => setRole(event.target.value as DemoUser["role"])}
                  aria-label="Choose portal role"
                >
                  <option value="merchant">Merchant</option>
                  <option value="lender">Lender</option>
                </select>
              </div>
            </label>

            {error && <div className="auth-error" role="alert">{error}</div>}
            <button className="auth-submit" type="submit" disabled={busy}>
              {busy ? <span className="auth-spinner" /> : mode === "signin" ? <LockKeyhole size={16} /> : <CheckCircle2 size={16} />}
              {busy ? "One moment…" : mode === "signin" ? "Sign In" : "Create Account"}
              {!busy && <ArrowRight className="auth-submit-arrow" size={16} />}
            </button>
          </form>

          <div className="auth-demo-panel">
            <div className="auth-demo-heading">
              <div>
                <span className="auth-card-eyebrow">JUDGE-FRIENDLY ACCESS</span>
                <h3>Jump into the live demo</h3>
              </div>
              <span className="auth-demo-ready"><i /> READY</span>
            </div>
            <div className="auth-demo-list">
              {DEMO_CREDENTIALS.map((credential) => (
                <div className="auth-demo-account" key={credential.email}>
                  <div className={`auth-demo-avatar ${credential.role === "lender" ? "auth-demo-avatar-lender" : ""}`}>
                    {credential.role === "merchant" ? <Store size={16} /> : <Landmark size={16} />}
                  </div>
                  <div className="auth-demo-info">
                    <b>{credential.name}</b>
                    <span>{credential.role === "merchant" ? "Merchant portal" : "Lender portal"}</span>
                    <code>{credential.email} <i /> {credential.password}</code>
                  </div>
                  <div className="auth-demo-actions">
                    <button type="button" className="auth-use-button" onClick={() => useCredential(credential)}>Use</button>
                    <button
                      type="button"
                      className="auth-demo-login"
                      onClick={() => void demoLogin(credential)}
                      disabled={busy}
                    >
                      Demo Login
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="auth-local-note">
              <BadgeCheck size={13} />
              Local demo sign-in · Supabase data loads when project credentials are configured
            </div>
          </div>

          <div className="auth-legal-note">
            <LockKeyhole size={12} /> No pooled funds <i /> No guaranteed returns <i /> Partner-led KYC
          </div>
        </div>
      </section>
      {otpOpen && (
        <OtpModal
          action="signup"
          accountEmail={email}
          title="Verify your sign-up"
          description="Confirm the high-trust sign-up action with a one-time 6-digit code."
          onCancel={() => setOtpOpen(false)}
          onVerified={() => void completeSignup()}
        />
      )}
    </main>
  );
}

function TrustBadge({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div className="auth-trust-badge">
      <span>{icon}</span>
      <b>{label}</b>
      <CheckCircle2 size={14} className="auth-trust-check" />
    </div>
  );
}
