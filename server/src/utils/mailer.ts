import axios from 'axios';
import nodemailer from 'nodemailer';

export type EmailPurpose = 'SIGNUP' | 'PASSWORD_RESET';

export interface SendOtpEmailOptions {
  to: string;
  otp: string;
  purpose: EmailPurpose;
  userName?: string;
}

export interface SendOtpEmailResult {
  delivered: boolean;
  provider: 'resend' | 'smtp' | 'console';
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const getSmtpConfig = () => {
  const user = process.env.SMTP_USER || process.env.EMAIL_USER || '';
  const pass = process.env.SMTP_PASS || process.env.EMAIL_PASS || '';
  const host = process.env.SMTP_HOST || '';
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE === 'true'
    : port === 465;
  const from =
    process.env.SMTP_FROM ||
    process.env.EMAIL_FROM ||
    (user ? `Contract Farming <${user}>` : '');

  return { host, port, secure, user, pass, from };
};

export const isEmailConfigured = (): boolean => {
  if (process.env.RESEND_API_KEY) {
    return true;
  }
  const smtp = getSmtpConfig();
  return Boolean(smtp.user && smtp.pass);
};

const buildOtpEmailContent = ({
  otp,
  purpose,
  userName,
}: Omit<SendOtpEmailOptions, 'to'>) => {
  const appName = process.env.APP_NAME || 'Contract Farming System';
  const greeting = userName ? `Hi ${escapeHtml(userName)},` : 'Hello,';
  const isSignup = purpose === 'SIGNUP';

  const subject = isSignup
    ? `${otp} is your ${appName} email verification code`
    : `${otp} is your ${appName} password reset code`;

  const headline = isSignup
    ? 'Verify your email address'
    : 'Reset your password';

  const intro = isSignup
    ? `Use the verification code below to finish creating your ${escapeHtml(appName)} account.`
    : `We received a request to reset the password for your ${escapeHtml(appName)} account. Enter the code below to continue.`;

  const text = `${userName ? `Hi ${userName},` : 'Hello,'}\n\n${intro}\n\nYour verification code is: ${otp}\n\nThis code expires in 10 minutes. If you did not request this, you can safely ignore this email.`;

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #f8fafc; border-radius: 12px;">
      <div style="background: #ffffff; padding: 28px; border-radius: 10px; border: 1px solid #e2e8f0;">
        <h2 style="margin: 0 0 12px; color: #065f46; font-size: 20px;">${headline}</h2>
        <p style="margin: 0 0 12px; color: #334155; font-size: 14px; line-height: 1.6;">${greeting}</p>
        <p style="margin: 0 0 20px; color: #334155; font-size: 14px; line-height: 1.6;">${intro}</p>
        <div style="text-align: center; margin: 24px 0;">
          <span style="display: inline-block; padding: 14px 28px; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px;">
            ${escapeHtml(otp)}
          </span>
        </div>
        <p style="margin: 0 0 8px; color: #64748b; font-size: 12px;">This code expires in <strong>10 minutes</strong>.</p>
        <p style="margin: 0; color: #64748b; font-size: 12px;">If you did not request this, you can safely ignore this email.</p>
      </div>
    </div>
  `;

  return { subject, text, html };
};

export const sendOtpEmail = async ({
  to,
  otp,
  purpose,
  userName,
}: SendOtpEmailOptions): Promise<SendOtpEmailResult> => {
  const { subject, text, html } = buildOtpEmailContent({
    otp,
    purpose,
    userName,
  });

  if (process.env.RESEND_API_KEY) {
    const from =
      process.env.RESEND_FROM ||
      process.env.SMTP_FROM ||
      'Contract Farming <onboarding@resend.dev>';

    await axios.post(
      'https://api.resend.com/emails',
      {
        from,
        to: [to],
        subject,
        text,
        html,
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );

    return { delivered: true, provider: 'resend' };
  }

  const smtp = getSmtpConfig();
  if (smtp.user && smtp.pass) {
    const transporter = smtp.host
      ? nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          auth: { user: smtp.user, pass: smtp.pass },
        })
      : nodemailer.createTransport({
          service: 'gmail',
          auth: { user: smtp.user, pass: smtp.pass },
        });

    await transporter.sendMail({
      from: smtp.from,
      to,
      subject,
      text,
      html,
    });

    return { delivered: true, provider: 'smtp' };
  }

  if (process.env.NODE_ENV === 'production') {
    console.warn(
      `[EMAIL NOT CONFIGURED] Skipping email delivery in production for ${to} (${purpose}). Set RESEND_API_KEY or SMTP_USER/SMTP_PASS to enable live OTP emails.`
    );
    return { delivered: false, provider: 'console' };
  }

  console.log(`\n[DEV EMAIL OTP] To: ${to} | Purpose: ${purpose} | Code: ${otp}\n`);
  return { delivered: false, provider: 'console' };
};
