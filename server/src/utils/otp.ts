import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { EmailPurpose } from './mailer';

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds
const MAX_OTP_ATTEMPTS = 5;

const usedChallengeTokens = new Map<string, number>();

const getOtpSecret = (): string =>
  process.env.JWT_SECRET || 'fallback-secret';

export const normalizeEmail = (email: string): string =>
  email.trim().toLowerCase();

export const isValidEmail = (email: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const hashOtp = (email: string, purpose: EmailPurpose, otp: string): string =>
  crypto
    .createHmac('sha256', getOtpSecret())
    .update(`${normalizeEmail(email)}:${purpose}:${otp.trim()}`)
    .digest('hex');

const hashesMatch = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
};

const pruneUsedChallenges = () => {
  const now = Date.now();
  for (const [jti, exp] of usedChallengeTokens.entries()) {
    if (exp <= now) {
      usedChallengeTokens.delete(jti);
    }
  }
};

const isMissingTableError = (error: unknown): boolean => {
  const err = error as { code?: string; message?: string };
  return (
    err?.code === 'P2021' ||
    Boolean(err?.message && err.message.includes('email_otps'))
  );
};

interface ChallengePayload {
  type: 'otp_challenge';
  jti: string;
  email: string;
  purpose: EmailPurpose;
  otpHash: string;
  iat?: number;
  exp?: number;
}

interface ResetTokenPayload {
  type: 'password_reset';
  userId: string;
  email: string;
}

export interface IssueOtpResult {
  otp: string;
  challengeToken: string;
  expiresInSeconds: number;
}

export const issueOtp = async (
  rawEmail: string,
  purpose: EmailPurpose
): Promise<IssueOtpResult> => {
  const email = normalizeEmail(rawEmail);
  const otp = crypto.randomInt(100000, 1000000).toString();
  const otpHash = hashOtp(email, purpose, otp);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  try {
    const latest = await prisma.emailOtp.findFirst({
      where: { email, purpose, usedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    if (latest && now.getTime() - latest.createdAt.getTime() < RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil(
        (RESEND_COOLDOWN_MS - (now.getTime() - latest.createdAt.getTime())) / 1000
      );
      const err = new Error(
        `Please wait ${waitSeconds} seconds before requesting another code`
      ) as Error & { status?: number };
      err.status = 429;
      throw err;
    }

    await prisma.emailOtp.updateMany({
      where: { email, purpose, usedAt: null },
      data: { usedAt: now },
    });

    await prisma.emailOtp.create({
      data: {
        email,
        otpHash,
        purpose,
        expiresAt,
      },
    });
  } catch (error) {
    if ((error as { status?: number })?.status === 429) {
      throw error;
    }
    if (!isMissingTableError(error)) {
      throw error;
    }
    // Fall through to signed challengeToken when email_otps table has not been migrated yet
  }

  const jti = crypto.randomUUID();
  const challengeToken = jwt.sign(
    {
      type: 'otp_challenge',
      jti,
      email,
      purpose,
      otpHash,
    } satisfies ChallengePayload,
    getOtpSecret(),
    { expiresIn: '10m' }
  );

  return {
    otp,
    challengeToken,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
  };
};

export const verifyOtp = async ({
  email: rawEmail,
  purpose,
  otp,
  challengeToken,
}: {
  email: string;
  purpose: EmailPurpose;
  otp: string;
  challengeToken?: string;
}): Promise<{ valid: boolean; message?: string }> => {
  const email = normalizeEmail(rawEmail);
  const cleanedOtp = otp.trim();

  if (!/^\d{6}$/.test(cleanedOtp)) {
    return { valid: false, message: 'Please enter a valid 6-digit verification code' };
  }

  const candidateHash = hashOtp(email, purpose, cleanedOtp);

  try {
    const record = await prisma.emailOtp.findFirst({
      where: { email, purpose },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      return {
        valid: false,
        message: 'No verification code found. Please request a new code.',
      };
    }

    if (record.usedAt) {
      return {
        valid: false,
        message: 'Verification code is no longer valid. Please request a new code.',
      };
    }

    if (record.expiresAt <= new Date()) {
      return {
        valid: false,
        message: 'Verification code has expired. Please request a new code.',
      };
    }

    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      await prisma.emailOtp.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      });
      return {
        valid: false,
        message: 'Too many invalid attempts. Please request a new code.',
      };
    }

    if (!hashesMatch(record.otpHash, candidateHash)) {
      const nextAttempts = record.attempts + 1;
      await prisma.emailOtp.update({
        where: { id: record.id },
        data: {
          attempts: nextAttempts,
          ...(nextAttempts >= MAX_OTP_ATTEMPTS ? { usedAt: new Date() } : {}),
        },
      });
      return {
        valid: false,
        message:
          nextAttempts >= MAX_OTP_ATTEMPTS
            ? 'Too many invalid attempts. Please request a new code.'
            : 'Invalid verification code',
      };
    }

    await prisma.emailOtp.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    });

    return { valid: true };
  } catch (error) {
    if (!isMissingTableError(error)) {
      throw error;
    }
    // Fall back to stateless signed challengeToken below only if email_otps table is absent
  }

  if (!challengeToken) {
    return {
      valid: false,
      message: 'Verification code expired or not found. Please request a new code.',
    };
  }

  try {
    pruneUsedChallenges();
    const decoded = jwt.verify(challengeToken, getOtpSecret()) as ChallengePayload;

    if (
      decoded.type !== 'otp_challenge' ||
      decoded.email !== email ||
      decoded.purpose !== purpose ||
      usedChallengeTokens.has(decoded.jti)
    ) {
      return {
        valid: false,
        message: 'Verification code expired or invalid. Please request a new code.',
      };
    }

    if (!hashesMatch(decoded.otpHash, candidateHash)) {
      return { valid: false, message: 'Invalid verification code' };
    }

    const expMs = decoded.exp ? decoded.exp * 1000 : Date.now() + OTP_TTL_MS;
    usedChallengeTokens.set(decoded.jti, expMs);
    return { valid: true };
  } catch {
    return {
      valid: false,
      message: 'Verification code expired or invalid. Please request a new code.',
    };
  }
};

export const generatePasswordResetToken = (
  userId: string,
  email: string
): string =>
  jwt.sign(
    {
      type: 'password_reset',
      userId,
      email: normalizeEmail(email),
    } satisfies ResetTokenPayload,
    getOtpSecret(),
    { expiresIn: '15m' }
  );

export const verifyPasswordResetToken = (
  token: string,
  expectedEmail: string
): ResetTokenPayload | null => {
  try {
    const decoded = jwt.verify(token, getOtpSecret()) as ResetTokenPayload;
    if (
      decoded.type !== 'password_reset' ||
      decoded.email !== normalizeEmail(expectedEmail)
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
};
