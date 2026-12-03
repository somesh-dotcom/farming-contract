package com.agri.trading.service;

import com.agri.trading.model.OtpPurpose;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.mail.internet.MimeMessage;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;

@Service
public class EmailService {

    private final JavaMailSender mailSender;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    @Value("${spring.mail.username:}")
    private String smtpUsername;

    @Value("${spring.mail.password:}")
    private String smtpPassword;

    @Value("${app.mail.from:}")
    private String mailFrom;

    @Value("${app.mail.resend-api-key:}")
    private String resendApiKey;

    @Value("${app.env:development}")
    private String appEnv;

    public EmailService(
            @Autowired(required = false) JavaMailSender mailSender,
            ObjectMapper objectMapper
    ) {
        this.mailSender = mailSender;
        this.objectMapper = objectMapper;
    }

    public boolean isEmailConfigured() {
        return (resendApiKey != null && !resendApiKey.isBlank())
                || (mailSender != null && smtpUsername != null && !smtpUsername.isBlank()
                && smtpPassword != null && !smtpPassword.isBlank());
    }

    public boolean isProductionEnv() {
        return "production".equalsIgnoreCase(appEnv) || "prod".equalsIgnoreCase(appEnv);
    }

    public boolean sendOtpEmail(String to, String otp, OtpPurpose purpose, String userName) {
        boolean isSignup = purpose == OtpPurpose.SIGNUP;
        String subject = isSignup
                ? otp + " is your Contract Farming email verification code"
                : otp + " is your Contract Farming password reset code";

        String greeting = (userName != null && !userName.isBlank())
                ? "Hi " + escapeHtml(userName.trim()) + ","
                : "Hello,";

        String headline = isSignup ? "Verify your email address" : "Reset your password";
        String intro = isSignup
                ? "Use the verification code below to finish creating your Contract Farming System account."
                : "We received a request to reset the password for your Contract Farming System account.";

        String html = "<div style=\"font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #f8fafc;\">"
                + "<div style=\"background: #ffffff; padding: 28px; border-radius: 10px; border: 1px solid #e2e8f0;\">"
                + "<h2 style=\"margin: 0 0 12px; color: #065f46; font-size: 20px;\">" + headline + "</h2>"
                + "<p style=\"margin: 0 0 12px; color: #334155; font-size: 14px;\">" + greeting + "</p>"
                + "<p style=\"margin: 0 0 20px; color: #334155; font-size: 14px;\">" + intro + "</p>"
                + "<div style=\"text-align: center; margin: 24px 0;\">"
                + "<span style=\"display: inline-block; padding: 14px 28px; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px;\">"
                + escapeHtml(otp)
                + "</span></div>"
                + "<p style=\"margin: 0; color: #64748b; font-size: 12px;\">This code expires in 10 minutes.</p>"
                + "</div></div>";

        if (resendApiKey != null && !resendApiKey.isBlank()) {
            sendViaResend(to, subject, html);
            return true;
        }

        if (mailSender != null && smtpUsername != null && !smtpUsername.isBlank()
                && smtpPassword != null && !smtpPassword.isBlank()) {
            sendViaSmtp(to, subject, html);
            return true;
        }

        if (isProductionEnv()) {
            System.err.printf("[EMAIL NOT CONFIGURED] Skipping email delivery in production for %s (%s).%n", to, purpose);
            return false;
        }

        System.out.printf("%n[DEV EMAIL OTP] To: %s | Purpose: %s | Code: %s%n%n", to, purpose, otp);
        return false;
    }

    private void sendViaSmtp(String to, String subject, String html) {
        try {
            MimeMessage message = mailSender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, StandardCharsets.UTF_8.name());
            String from = (mailFrom != null && !mailFrom.isBlank()) ? mailFrom : smtpUsername;
            helper.setFrom(from);
            helper.setTo(to);
            helper.setSubject(subject);
            helper.setText(html, true);
            mailSender.send(message);
        } catch (Exception ex) {
            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR,
                    "Failed to send email via SMTP: " + ex.getMessage()
            );
        }
    }

    private void sendViaResend(String to, String subject, String html) {
        try {
            String from = (mailFrom != null && !mailFrom.isBlank())
                    ? mailFrom
                    : "Contract Farming <onboarding@resend.dev>";

            String payload = objectMapper.writeValueAsString(Map.of(
                    "from", from,
                    "to", List.of(to),
                    "subject", subject,
                    "html", html
            ));

            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.resend.com/emails"))
                    .timeout(Duration.ofSeconds(10))
                    .header("Authorization", "Bearer " + resendApiKey)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(payload))
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new RuntimeException("Resend API error (" + response.statusCode() + "): " + response.body());
            }
        } catch (Exception ex) {
            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR,
                    "Failed to send email via Resend: " + ex.getMessage()
            );
        }
    }

    private String escapeHtml(String value) {
        return value
                .replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&#39;");
    }
}
