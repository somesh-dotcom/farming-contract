import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { generateToken } from '../utils/jwt';
import { authenticate, AuthRequest } from '../middleware/auth';
import { isEmailConfigured, sendOtpEmail } from '../utils/mailer';
import {
  generatePasswordResetToken,
  isValidEmail,
  issueOtp,
  normalizeEmail,
  verifyOtp,
  verifyPasswordResetToken,
} from '../utils/otp';

const router = express.Router();

const findUserByEmail = (email: string) =>
  prisma.user.findFirst({
    where: {
      email: {
        equals: email.trim(),
        mode: 'insensitive',
      },
    },
  });

// Send email OTP for registration
router.post('/send-signup-otp', async (req, res) => {
  try {
    const { email, name } = req.body;

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ message: 'Please provide a valid email address' });
    }

    const normalizedEmail = normalizeEmail(email);
    const existingUser = await findUserByEmail(normalizedEmail);

    if (existingUser) {
      return res.status(400).json({ message: 'User already exists with this email' });
    }

    if (!isEmailConfigured() && process.env.NODE_ENV === 'production') {
      return res.json({
        otpRequired: false,
        message: 'Completing registration without email OTP (email service not configured)',
      });
    }

    const { otp, challengeToken, expiresInSeconds } = await issueOtp(
      normalizedEmail,
      'SIGNUP'
    );

    const delivery = await sendOtpEmail({
      to: normalizedEmail,
      otp,
      purpose: 'SIGNUP',
      userName: typeof name === 'string' ? name.trim() : undefined,
    });

    res.json({
      otpRequired: true,
      message: delivery.delivered
        ? 'Verification code sent to your email'
        : 'Verification code generated (dev console mode - configure SMTP/Resend for live email)',
      challengeToken,
      expiresInSeconds,
      ...(delivery.delivered ? {} : { devOtp: otp }),
    });
  } catch (error: any) {
    console.error('Send signup OTP error:', error);
    res
      .status(error.status || 500)
      .json({ message: error.message || 'Failed to send verification code' });
  }
});

// Register (requires verified email OTP)
router.post('/register', async (req, res) => {
  try {
    const {
      email,
      password,
      name,
      role,
      phone,
      address,
      city,
      state,
      pincode,
      otp,
      challengeToken,
    } = req.body;

    if (!email || !password || !name || !role) {
      return res
        .status(400)
        .json({ message: 'Email, password, name, and role are required' });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ message: 'Please provide a valid email address' });
    }

    if (String(password).length < 6) {
      return res
        .status(400)
        .json({ message: 'Password must be at least 6 characters' });
    }

    if (role !== UserRole.FARMER && role !== UserRole.BUYER) {
      return res
        .status(400)
        .json({ message: 'Role must be either FARMER or BUYER' });
    }

    const requireOtp = isEmailConfigured() || process.env.NODE_ENV !== 'production';

    if (requireOtp && !otp) {
      return res
        .status(400)
        .json({ message: 'Email verification code (OTP) is required' });
    }

    const normalizedEmail = normalizeEmail(email);

    const existingUser = await findUserByEmail(normalizedEmail);
    if (existingUser) {
      return res.status(400).json({ message: 'User already exists' });
    }

    if (requireOtp) {
      const otpCheck = await verifyOtp({
        email: normalizedEmail,
        purpose: 'SIGNUP',
        otp: String(otp),
        challengeToken,
      });

      if (!otpCheck.valid) {
        return res
          .status(400)
          .json({ message: otpCheck.message || 'Invalid verification code' });
      }
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        password: hashedPassword,
        name: String(name).trim(),
        role,
        phone,
        address,
        city,
        state,
        pincode,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        phone: true,
        address: true,
        city: true,
        state: true,
        pincode: true,
        createdAt: true,
      },
    });

    const token = generateToken(user.id, user.role);

    res.status(201).json({
      message: 'User registered successfully',
      user,
      token,
    });
  } catch (error: any) {
    console.error('Register error:', error);
    res.status(500).json({ message: 'Registration failed', error: error.message });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = await findUserByEmail(String(email));

    if (!user) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const isValidPassword = await bcrypt.compare(password, user.password);

    if (!isValidPassword) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const token = generateToken(user.id, user.role);

    res.json({
      message: 'Login successful',
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        phone: user.phone,
        address: user.address,
        city: user.city,
        state: user.state,
        pincode: user.pincode,
      },
      token,
    });
  } catch (error: any) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Login failed', error: error.message });
  }
});

// Request password reset OTP
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ message: 'Please provide a valid email address' });
    }

    const user = await findUserByEmail(String(email));

    if (!user) {
      return res
        .status(404)
        .json({ message: 'No account found with this email address' });
    }

    if (!isEmailConfigured() && process.env.NODE_ENV === 'production') {
      try {
        const admins = await prisma.user.findMany({
          where: { role: UserRole.ADMIN },
          select: { id: true },
        });
        if (admins.length > 0) {
          const now = new Date();
          await Promise.all(
            admins.map((admin) =>
              prisma.notifications.create({
                data: {
                  id: crypto.randomUUID(),
                  type: 'SYSTEM_ALERT',
                  title: 'Password Reset Request',
                  message: `${user.name} (${user.email}) requested a password reset while email delivery is unconfigured.`,
                  recipientId: admin.id,
                  senderId: user.id,
                  metadata: JSON.stringify({
                    userId: user.id,
                    email: user.email,
                  }),
                  updatedAt: now,
                },
              })
            )
          );
        }
      } catch (notifyErr) {
        console.warn('Could not notify admin of password reset request:', notifyErr);
      }

      return res.json({
        mode: 'admin_request',
        message:
          'Email service is not configured yet. Your password reset request has been sent to the administrator.',
      });
    }

    const { otp, challengeToken, expiresInSeconds } = await issueOtp(
      user.email,
      'PASSWORD_RESET'
    );

    const delivery = await sendOtpEmail({
      to: user.email,
      otp,
      purpose: 'PASSWORD_RESET',
      userName: user.name,
    });

    res.json({
      mode: 'otp',
      message: delivery.delivered
        ? 'Password reset code sent to your email'
        : 'Password reset code generated (dev console mode - configure SMTP/Resend for live email)',
      challengeToken,
      expiresInSeconds,
      ...(delivery.delivered ? {} : { devOtp: otp }),
    });
  } catch (error: any) {
    console.error('Forgot password error:', error);
    res
      .status(error.status || 500)
      .json({ message: error.message || 'Failed to send password reset code' });
  }
});

// Verify password reset OTP and issue short-lived reset token
router.post('/verify-reset-otp', async (req, res) => {
  try {
    const { email, otp, challengeToken } = req.body;

    if (!email || !otp) {
      return res
        .status(400)
        .json({ message: 'Email and verification code are required' });
    }

    const user = await findUserByEmail(String(email));

    if (!user) {
      return res
        .status(404)
        .json({ message: 'No account found with this email address' });
    }

    const otpCheck = await verifyOtp({
      email: user.email,
      purpose: 'PASSWORD_RESET',
      otp: String(otp),
      challengeToken,
    });

    if (!otpCheck.valid) {
      return res
        .status(400)
        .json({ message: otpCheck.message || 'Invalid verification code' });
    }

    const resetToken = generatePasswordResetToken(user.id, user.email);

    res.json({
      message: 'Verification code confirmed',
      resetToken,
    });
  } catch (error: any) {
    console.error('Verify reset OTP error:', error);
    res
      .status(500)
      .json({ message: 'Failed to verify reset code', error: error.message });
  }
});

// Reset password using verified reset token
router.post('/reset-password', async (req, res) => {
  try {
    const { email, resetToken, newPassword } = req.body;

    if (!email || !resetToken || !newPassword) {
      return res.status(400).json({
        message: 'Email, reset token, and new password are required',
      });
    }

    if (String(newPassword).length < 6) {
      return res
        .status(400)
        .json({ message: 'Password must be at least 6 characters' });
    }

    const payload = verifyPasswordResetToken(String(resetToken), String(email));

    if (!payload) {
      return res.status(400).json({
        message: 'Reset session expired or invalid. Please request a new code.',
      });
    }

    const hashedPassword = await bcrypt.hash(String(newPassword), 10);

    await prisma.user.update({
      where: { id: payload.userId },
      data: { password: hashedPassword },
    });

    res.json({
      message: 'Password reset successfully. You can now sign in.',
    });
  } catch (error: any) {
    console.error('Reset password error:', error);
    res
      .status(500)
      .json({ message: 'Failed to reset password', error: error.message });
  }
});

// Change password for authenticated user
router.put('/change-password', authenticate, async (req: AuthRequest, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        message: 'Current password and new password are required',
      });
    }

    if (String(newPassword).length < 6) {
      return res
        .status(400)
        .json({ message: 'Password must be at least 6 characters' });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
    });

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const isValidPassword = await bcrypt.compare(
      String(currentPassword),
      user.password
    );

    if (!isValidPassword) {
      return res.status(401).json({ message: 'Current password is incorrect' });
    }

    const hashedPassword = await bcrypt.hash(String(newPassword), 10);

    await prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword },
    });

    res.json({ message: 'Password updated successfully' });
  } catch (error: any) {
    console.error('Change password error:', error);
    res
      .status(500)
      .json({ message: 'Failed to update password', error: error.message });
  }
});

// Get current user
router.get('/me', authenticate, async (req: AuthRequest, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        phone: true,
        address: true,
        city: true,
        state: true,
        pincode: true,
        createdAt: true,
      },
    });

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({ user });
  } catch (error: any) {
    console.error('Get user error:', error);
    res.status(500).json({ message: 'Failed to fetch user', error: error.message });
  }
});

export default router;
