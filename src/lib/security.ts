export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export interface PanKyc {
  maskedPan: string;
  panHash: string;
  verifiedAt: string;
}

export function maskPan(pan: string): string {
  return `${pan.slice(0, 5)}****${pan.slice(-1)}`;
}

export async function hashPan(pan: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pan));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function readDefaultCount(merchantId: string): number {
  try {
    const value = Number(localStorage.getItem(`paytm-setu.default-count.${merchantId}`));
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  } catch {
    return 0;
  }
}

export function saveDefaultCount(merchantId: string, count: number): void {
  try {
    localStorage.setItem(`paytm-setu.default-count.${merchantId}`, String(Math.max(0, count)));
  } catch {
    // Local demo state remains available in React even if storage is unavailable.
  }
}

export function readPanKyc(merchantId: string): PanKyc | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(`paytm-setu.pan-kyc.${merchantId}`) ?? "null");
    if (
      parsed &&
      typeof parsed.maskedPan === "string" &&
      typeof parsed.panHash === "string" &&
      typeof parsed.verifiedAt === "string"
    ) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

export function savePanKyc(merchantId: string, kyc: PanKyc): void {
  try {
    localStorage.setItem(`paytm-setu.pan-kyc.${merchantId}`, JSON.stringify(kyc));
  } catch {
    // The KYC state remains available in React for the active session.
  }
}

export function readDefaultCountMap(): Record<string, number> {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem("paytm-setu.default-counts") ?? "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return Object.fromEntries(
        Object.entries(parsed).filter(([, value]) =>
          typeof value === "number" && Number.isFinite(value) && value >= 0,
        ),
      );
    } catch {
      return {};
    }
  }

export function saveDefaultCountMap(counts: Record<string, number>): void {
    try {
      localStorage.setItem("paytm-setu.default-counts", JSON.stringify(counts));
    } catch {
      // The in-memory map remains available for this session.
    }
  }

export function readPanKycMap(): Record<string, PanKyc> {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem("paytm-setu.pan-kycs") ?? "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return Object.fromEntries(
        Object.entries(parsed).filter(([, value]) =>
          Boolean(value && typeof value === "object" &&
            typeof (value as PanKyc).maskedPan === "string" &&
            typeof (value as PanKyc).panHash === "string"),
        ),
      ) as Record<string, PanKyc>;
    } catch {
      return {};
    }
  }

export function savePanKycMap(kycs: Record<string, PanKyc>): void {
    try {
      localStorage.setItem("paytm-setu.pan-kycs", JSON.stringify(kycs));
    } catch {
      // The in-memory map remains available for this session.
    }
  }

export function penaltyForCount(count: number): {
  percent: number;
  label: string;
  tone: "green" | "amber" | "orange" | "red" | "blocked";
} {
  if (count <= 0) return { percent: 0, label: "Eligible · Standard tier", tone: "green" };
  if (count === 1) return { percent: 10, label: "Penalty Level 1 (+10%)", tone: "amber" };
  if (count === 2) return { percent: 20, label: "Penalty Level 2 (+20%)", tone: "orange" };
  if (count === 3) return { percent: 30, label: "Penalty Level 3 (+30%)", tone: "red" };
  return { percent: 30, label: "Blocked — No New Loans", tone: "blocked" };
}
