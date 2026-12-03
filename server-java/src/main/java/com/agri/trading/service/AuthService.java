package com.agri.trading.service;

import com.agri.trading.dto.AuthResponse;
import com.agri.trading.dto.LoginRequest;
import com.agri.trading.dto.RegisterRequest;
import com.agri.trading.model.OtpPurpose;
import com.agri.trading.model.User;
import com.agri.trading.model.UserRole;
import com.agri.trading.repository.UserRepository;
import com.agri.trading.security.JwtTokenProvider;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@Service
public class AuthService {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtTokenProvider jwtTokenProvider;
    private final AuthenticationManager authenticationManager;
    private final OtpService otpService;
    private final EmailService emailService;

    public AuthService(
            UserRepository userRepository,
            PasswordEncoder passwordEncoder,
            JwtTokenProvider jwtTokenProvider,
            AuthenticationManager authenticationManager,
            OtpService otpService,
            EmailService emailService
    ) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtTokenProvider = jwtTokenProvider;
        this.authenticationManager = authenticationManager;
        this.otpService = otpService;
        this.emailService = emailService;
    }

    public Map<String, Object> sendSignupOtp(String email, String name) {
        if (!otpService.isValidEmail(email)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please provide a valid email address");
        }

        String normalizedEmail = otpService.normalizeEmail(email);
        if (userRepository.existsByEmailIgnoreCase(normalizedEmail)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "User already exists with this email");
        }

        if (!emailService.isEmailConfigured() && emailService.isProductionEnv()) {
            Map<String, Object> response = new LinkedHashMap<>();
            response.put("otpRequired", false);
            response.put("message", "Completing registration without email OTP (email service not configured)");
            return response;
        }

        OtpService.IssuedOtp issued = otpService.issueOtp(normalizedEmail, OtpPurpose.SIGNUP);
        boolean delivered = emailService.sendOtpEmail(normalizedEmail, issued.otp(), OtpPurpose.SIGNUP, name);

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("otpRequired", true);
        response.put("message", delivered
                ? "Verification code sent to your email"
                : "Verification code generated (dev console mode - configure SMTP/Resend for live email)");
        response.put("challengeToken", issued.challengeToken());
        response.put("expiresInSeconds", issued.expiresInSeconds());
        if (!delivered) {
            response.put("devOtp", issued.otp());
        }
        return response;
    }

    public AuthResponse login(LoginRequest request) {
        String email = otpService.normalizeEmail(request.getEmail());
        authenticationManager.authenticate(
                new UsernamePasswordAuthenticationToken(email, request.getPassword())
        );

        User user = userRepository.findByEmailIgnoreCase(email)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid credentials"));

        String token = jwtTokenProvider.generateToken(user);

        return new AuthResponse(token, user.getEmail(), user.getRole().name(), user.getName());
    }

    public AuthResponse register(RegisterRequest request) {
        if (!otpService.isValidEmail(request.getEmail())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please provide a valid email address");
        }
        if (request.getPassword() == null || request.getPassword().length() < 6) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Password must be at least 6 characters");
        }
        if (request.getRole() != UserRole.FARMER && request.getRole() != UserRole.BUYER) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Role must be either FARMER or BUYER");
        }
        boolean requireOtp = emailService.isEmailConfigured() || !emailService.isProductionEnv();
        if (requireOtp && (request.getOtp() == null || request.getOtp().isBlank())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email verification code (OTP) is required");
        }

        String normalizedEmail = otpService.normalizeEmail(request.getEmail());
        if (userRepository.existsByEmailIgnoreCase(normalizedEmail)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "User already exists");
        }

        if (requireOtp) {
            otpService.verifyOtpOrThrow(normalizedEmail, OtpPurpose.SIGNUP, request.getOtp());
        }

        User user = new User();
        user.setId("user_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8));
        user.setName(request.getName().trim());
        user.setEmail(normalizedEmail);
        user.setPassword(passwordEncoder.encode(request.getPassword()));
        user.setRole(request.getRole());
        user.setPhone(request.getPhone());

        String location = request.getLocation();
        if ((location == null || location.isBlank()) && (request.getCity() != null || request.getAddress() != null)) {
            String city = request.getCity() == null ? "" : request.getCity().trim();
            String address = request.getAddress() == null ? "" : request.getAddress().trim();
            location = (!address.isEmpty() && !city.isEmpty()) ? address + ", " + city : (city + address);
        }
        user.setLocation(location);

        userRepository.save(user);

        String token = jwtTokenProvider.generateToken(user);
        return new AuthResponse(token, user.getEmail(), user.getRole().name(), user.getName());
    }

    public Map<String, Object> forgotPassword(String email) {
        if (!otpService.isValidEmail(email)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please provide a valid email address");
        }

        User user = userRepository.findByEmailIgnoreCase(email.trim())
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.NOT_FOUND,
                        "No account found with this email address"
                ));

        if (!emailService.isEmailConfigured() && emailService.isProductionEnv()) {
            Map<String, Object> response = new LinkedHashMap<>();
            response.put("mode", "admin_request");
            response.put("message", "Email service is not configured yet. Please contact the administrator to reset your password.");
            return response;
        }

        OtpService.IssuedOtp issued = otpService.issueOtp(user.getEmail(), OtpPurpose.PASSWORD_RESET);
        boolean delivered = emailService.sendOtpEmail(user.getEmail(), issued.otp(), OtpPurpose.PASSWORD_RESET, user.getName());

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("mode", "otp");
        response.put("message", delivered
                ? "Password reset code sent to your email"
                : "Password reset code generated (dev console mode - configure SMTP/Resend for live email)");
        response.put("challengeToken", issued.challengeToken());
        response.put("expiresInSeconds", issued.expiresInSeconds());
        if (!delivered) {
            response.put("devOtp", issued.otp());
        }
        return response;
    }

    public Map<String, Object> verifyResetOtp(String email, String otp) {
        if (email == null || email.isBlank() || otp == null || otp.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email and verification code are required");
        }

        User user = userRepository.findByEmailIgnoreCase(email.trim())
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.NOT_FOUND,
                        "No account found with this email address"
                ));

        otpService.verifyOtpOrThrow(user.getEmail(), OtpPurpose.PASSWORD_RESET, otp);
        String resetToken = otpService.generatePasswordResetToken(user.getId(), user.getEmail());

        return Map.of(
                "message", "Verification code confirmed",
                "resetToken", resetToken
        );
    }

    public Map<String, String> resetPassword(String email, String resetToken, String newPassword) {
        if (email == null || resetToken == null || newPassword == null) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Email, reset token, and new password are required"
            );
        }
        if (newPassword.length() < 6) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Password must be at least 6 characters");
        }

        String userId = otpService.verifyPasswordResetToken(resetToken, email);
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        user.setPassword(passwordEncoder.encode(newPassword));
        userRepository.save(user);

        return Map.of("message", "Password reset successfully. You can now sign in.");
    }

    public Map<String, String> changePassword(String email, String currentPassword, String newPassword) {
        if (currentPassword == null || newPassword == null) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Current password and new password are required"
            );
        }
        if (newPassword.length() < 6) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Password must be at least 6 characters");
        }

        User user = userRepository.findByEmailIgnoreCase(email)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (!passwordEncoder.matches(currentPassword, user.getPassword())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Current password is incorrect");
        }

        user.setPassword(passwordEncoder.encode(newPassword));
        userRepository.save(user);

        return Map.of("message", "Password updated successfully");
    }

    public User getCurrentUser(String email) {
        return userRepository.findByEmailIgnoreCase(email)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
    }
}
