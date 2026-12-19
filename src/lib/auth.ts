import { DEMO_LENDER, DEMO_MERCHANT } from "./demo";
import type { DemoUser } from "./types";

export interface AuthSession {
  id: string;
  name: string;
  email: string;
  role: DemoUser["role"];
  trust_tier: number;
  localOnly: boolean;
}

export interface DemoCredential {
  name: string;
  email: string;
  password: string;
  role: DemoUser["role"];
  user: DemoUser;
}

interface LocalAccount extends Omit<AuthSession, "localOnly"> {
  salt: string;
  passwordHash: string;
}

export const SESSION_KEY = "paytm-setu.session";
const ACCOUNTS_KEY = "paytm-setu.local-accounts";
export const PLEDGES_KEY_PREFIX = "paytm-setu.pledges.";

export const DEMO_CREDENTIALS: DemoCredential[] = [
  {
    name: "Sharma Chai & Kirana",
    email: "sharma@paytmsetu.demo",
    password: "demo123",
    role: "merchant",
    user: DEMO_MERCHANT,
  },
  {
    name: "Rohan Mehta — P2P Lender",
    email: "rohan@paytmsetu.demo",
    password: "demo123",
    role: "lender",
    user: DEMO_LENDER,
  },
  {
    name: "Patel Medical & General",
    email: "patel@paytmsetu.demo",
    password: "demo123",
    role: "merchant",
    user: {
      id: "10000000-0000-0000-0000-000000000002",
      role: "merchant",
      name: "Patel Medical & General",
      upi_handle: "patel.demo@paytm",
      trust_tier: 2,
    },
  },
  {
    name: "Desai Tiffin & Snacks",
    email: "desai@paytmsetu.demo",
    password: "demo123",
    role: "merchant",
    user: {
      id: "10000000-0000-0000-0000-000000000004",
      role: "merchant",
      name: "Desai Tiffin & Snacks",
      upi_handle: "desai.demo@paytm",
      trust_tier: 1,
    },
  },
  {
    name: "Ananya Kulkarni",
    email: "ananya@paytmsetu.demo",
    password: "demo123",
    role: "lender",
    user: {
      id: "10000000-0000-0000-0000-000000000005",
      role: "lender",
      name: "Ananya Kulkarni",
      upi_handle: "ananya.demo@paytm",
      trust_tier: 1,
    },
  },
  {
    name: "Vikram Joshi",
    email: "vikram@paytmsetu.demo",
    password: "demo123",
    role: "lender",
    user: {
      id: "10000000-0000-0000-0000-000000000006",
      role: "lender",
      name: "Vikram Joshi",
      upi_handle: "vikram.demo@paytm",
      trust_tier: 1,
    },
  },
];

export function readSession(): AuthSession | null {
  try {
    const stored = localStorage.getItem(SESSION_KEY);
    if (!stored) return null;
    const value: unknown = JSON.parse(stored);
    if (
      !isRecord(value) ||
      typeof value.id !== "string" ||
      typeof value.name !== "string" ||
      typeof value.email !== "string" ||
      (value.role !== "merchant" && value.role !== "lender") ||
      typeof value.trust_tier !== "number" ||
      typeof value.localOnly !== "boolean"
    ) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return {
      id: value.id,
      name: value.name,
      email: value.email,
      role: value.role,
      trust_tier: value.trust_tier,
      localOnly: value.localOnly,
    };
  } catch (error) {
    console.warn("Could not read the saved Paytm Setu session.", error);
    return null;
  }
}

export function persistSession(session: AuthSession): void {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY);
}

export async function signIn(email: string, password: string): Promise<AuthSession> {
  const normalizedEmail = email.trim().toLowerCase();
  const demo = DEMO_CREDENTIALS.find(
    (credential) => credential.email === normalizedEmail,
  );
  if (demo) {
    if (password !== demo.password) throw new Error("Email or password is incorrect.");
    return {
      id: demo.user.id,
      name: demo.name,
      email: demo.email,
      role: demo.role,
      trust_tier: demo.user.trust_tier,
      localOnly: false,
    };
  }

  const account = readLocalAccounts().find((item) => item.email === normalizedEmail);
  if (!account || await hashPassword(password, account.salt) !== account.passwordHash) {
    throw new Error("Email or password is incorrect.");
  }
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    role: account.role,
    trust_tier: account.trust_tier,
    localOnly: true,
  };
}

export async function signUpLocal(input: {
  name: string;
  email: string;
  password: string;
  role: DemoUser["role"];
}): Promise<AuthSession> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name || !email || !input.password) {
    throw new Error("Name, email, and password are required.");
  }
  if (input.password.length < 6) {
    throw new Error("Use a password with at least 6 characters.");
  }
  if (
    DEMO_CREDENTIALS.some((credential) => credential.email === email) ||
    readLocalAccounts().some((account) => account.email === email)
  ) {
    throw new Error("An account with this email already exists.");
  }

  const id = crypto.randomUUID();
  const salt = crypto.randomUUID();
  const account: LocalAccount = {
    id,
    name,
    email,
    role: input.role,
    trust_tier: 1,
    salt,
    passwordHash: await hashPassword(input.password, salt),
  };
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify([...readLocalAccounts(), account]));
  return {
    id,
    name,
    email,
    role: input.role,
    trust_tier: account.trust_tier,
    localOnly: true,
  };
}

export function readPledgedLoanIds(lenderId: string): string[] {
  try {
    const stored = localStorage.getItem(`${PLEDGES_KEY_PREFIX}${lenderId}`);
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch (error) {
    console.warn("Could not read saved pledged loans.", error);
    return [];
  }
}

export function savePledgedLoanIds(lenderId: string, loanIds: string[]): void {
  localStorage.setItem(
    `${PLEDGES_KEY_PREFIX}${lenderId}`,
    JSON.stringify(Array.from(new Set(loanIds))),
  );
}

function readLocalAccounts(): LocalAccount[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is LocalAccount =>
        isRecord(item) &&
        typeof item.id === "string" &&
        typeof item.name === "string" &&
        typeof item.email === "string" &&
        (item.role === "merchant" || item.role === "lender") &&
        typeof item.trust_tier === "number" &&
        typeof item.salt === "string" &&
        typeof item.passwordHash === "string",
    );
  } catch (error) {
    console.warn("Could not read local demo accounts.", error);
    return [];
  }
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
