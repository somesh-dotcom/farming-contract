package com.agri.trading.service;

import com.agri.trading.model.EmailOtp;
import com.agri.trading.model.OtpPurpose;
import com.agri.trading.repository.EmailOtpRepository;
import com.agri.trading.security.JwtTokenProvider;
import io.jsonwebtoken.Claims;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class OtpService {

    private static final long OTP_TTL_MS = 10 * 60 * 1000L;
    private static final long RESET_TOKEN_TTL_MS = 15 * 60 * 1000L;
    private static final long RESEND_COOLDOWN_MS = 30 * 1000L;
    private static final int MAX_ATTEMPTS = 5;

    private final EmailOtpRepository emailOtpRepository;
    private final JwtTokenProvider jwtTokenProvider;
    private final SecureRandom secureRandom = new SecureRandom();

    @Value("${app.jwt.secret}")
    private String jwtSecret;

    public OtpService(EmailOtpRepository emailOtpRepository, JwtTokenProvider jwtTokenProvider) {
        this.emailOtpRepository = emailOtpRepository;
        this.jwtTokenProvider = jwtTokenProvider;
    }

    public String normalizeEmail(String email) {
        return email == null ? "" : email.trim().toLowerCase();
    }

    public boolean isValidEmail(String email) {
        return email != null && email.trim().matches("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");
    }

    @Transactional
    public IssuedOtp issueOtp(String rawEmail, OtpPurpose purpose) {
        String email = normalizeEmail(rawEmail);
        Instant now = Instant.now();

        emailOtpRepository.findFirstByEmailAndPurposeOrderByCreatedAtDesc(email, purpose)
                .ifPresent(latest -> {
                    if (latest.getUsedAt() == null) {
                        long elapsedMs = Duration.between(latest.getCreatedAt(), now).toMillis();
                        if (elapsedMs < RESEND_COOLDOWN_MS) {
                            long waitSeconds = (RESEND_COOLDOWN_MS - elapsedMs + 999) / 1000;
                            throw new ResponseStatusException(
                                    HttpStatus.TOO_MANY_REQUESTS,
                                    "Please wait " + waitSeconds + " seconds before requesting another code"
                            );
                        }
                    }
                });

        List<EmailOtp> activeOtps = emailOtpRepository.findByEmailAndPurposeAndUsedAtIsNull(email, purpose);
        for (EmailOtp active : activeOtps) {
            active.setUsedAt(now);
        }
        emailOtpRepository.saveAll(activeOtps);

        String otp = String.format("%06d", secureRandom.nextInt(1_000_000));
        String otpHash = hashOtp(email, purpose, otp);

        EmailOtp entity = new EmailOtp();
        entity.setId(UUID.randomUUID().toString());
        entity.setEmail(email);
        entity.setOtpHash(otpHash);
        entity.setPurpose(purpose);
        entity.setAttempts(0);
        entity.setExpiresAt(now.plusMillis(OTP_TTL_MS));
        entity.setCreatedAt(now);
        emailOtpRepository.save(entity);

        Map<String, Object> claims = new HashMap<>();
        claims.put("type", "otp_challenge");
        claims.put("purpose", purpose.name());
        claims.put("otpId", entity.getId());
        String challengeToken = jwtTokenProvider.generateScopedToken(email, claims, OTP_TTL_MS);

        return new IssuedOtp(otp, challengeToken, (int) (OTP_TTL_MS / 1000));
    }

    @Transactional
    public void verifyOtpOrThrow(String rawEmail, OtpPurpose purpose, String otp) {
        String email = normalizeEmail(rawEmail);
        String cleanedOtp = otp == null ? "" : otp.trim();

        if (!cleanedOtp.matches("^\\d{6}$")) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Please enter a valid 6-digit verification code"
            );
        }

        EmailOtp record = emailOtpRepository
                .findFirstByEmailAndPurposeOrderByCreatedAtDesc(email, purpose)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "No verification code found. Please request a new code."
                ));

        Instant now = Instant.now();
        if (record.getUsedAt() != null) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Verification code is no longer valid. Please request a new code."
            );
        }

        if (!record.getExpiresAt().isAfter(now)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Verification code has expired. Please request a new code."
            );
        }

        if (record.getAttempts() >= MAX_ATTEMPTS) {
            record.setUsedAt(now);
            emailOtpRepository.save(record);
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Too many invalid attempts. Please request a new code."
            );
        }

        String candidateHash = hashOtp(email, purpose, cleanedOtp);
        if (!constantTimeEquals(record.getOtpHash(), candidateHash)) {
            int nextAttempts = record.getAttempts() + 1;
            record.setAttempts(nextAttempts);
            if (nextAttempts >= MAX_ATTEMPTS) {
                record.setUsedAt(now);
            }
            emailOtpRepository.save(record);
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    nextAttempts >= MAX_ATTEMPTS
                            ? "Too many invalid attempts. Please request a new code."
                            : "Invalid verification code"
            );
        }

        record.setUsedAt(now);
        emailOtpRepository.save(record);
    }

    public String generatePasswordResetToken(String userId, String email) {
        Map<String, Object> claims = new HashMap<>();
        claims.put("type", "password_reset");
        claims.put("userId", userId);
        return jwtTokenProvider.generateScopedToken(normalizeEmail(email), claims, RESET_TOKEN_TTL_MS);
    }

    public String verifyPasswordResetToken(String token, String expectedEmail) {
        try {
            Claims claims = jwtTokenProvider.parseClaims(token);
            String type = claims.get("type", String.class);
            String userId = claims.get("userId", String.class);
            String subject = claims.getSubject();

            if (!"password_reset".equals(type)
                    || userId == null
                    || !normalizeEmail(expectedEmail).equals(subject)) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "Reset session expired or invalid. Please request a new code."
                );
            }
            return userId;
        } catch (ResponseStatusException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Reset session expired or invalid. Please request a new code."
            );
        }
    }

    private String hashOtp(String email, OtpPurpose purpose, String otp) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            SecretKeySpec keySpec = new SecretKeySpec(jwtSecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256");
            mac.init(keySpec);
            byte[] raw = mac.doFinal((email + ":" + purpose.name() + ":" + otp).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(raw);
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to hash OTP", ex);
        }
    }

    private boolean constantTimeEquals(String a, String b) {
        return MessageDigest.isEqual(
                a.getBytes(StandardCharsets.UTF_8),
                b.getBytes(StandardCharsets.UTF_8)
        );
    }

    public record IssuedOtp(String otp, String challengeToken, int expiresInSeconds) {}
}
