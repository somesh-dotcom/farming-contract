package com.agri.trading.repository;

import com.agri.trading.model.EmailOtp;
import com.agri.trading.model.OtpPurpose;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface EmailOtpRepository extends JpaRepository<EmailOtp, String> {
    Optional<EmailOtp> findFirstByEmailAndPurposeOrderByCreatedAtDesc(String email, OtpPurpose purpose);
    List<EmailOtp> findByEmailAndPurposeAndUsedAtIsNull(String email, OtpPurpose purpose);
}
