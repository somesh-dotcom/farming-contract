import { useEffect, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { ArrowLeft, ArrowRight, CheckCircle2, Mail, RotateCw, Sprout } from 'lucide-react'
import PasswordInput from '../components/PasswordInput'
import LanguageSelector from '../components/LanguageSelector'

const ForgotPassword = () => {
  const [step, setStep] = useState<'email' | 'otp' | 'reset' | 'done'>('email')
  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const [challengeToken, setChallengeToken] = useState('')
  const [resetToken, setResetToken] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [devOtp, setDevOtp] = useState<string | null>(null)
  const [info, setInfo] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)

  const { requestPasswordReset, verifyResetOtp, resetPassword } = useAuth()
  const navigate = useNavigate()
  const { t } = useTranslation()

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [resendCooldown])

  const handleSendOtp = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setError('')
    setInfo('')
    setLoading(true)

    try {
      const res = await requestPasswordReset(email.trim())
      if (res.mode === 'admin_request') {
        setInfo(res.message)
        setStep('done')
        return
      }
      setChallengeToken(res.challengeToken || '')
      setDevOtp(res.devOtp || null)
      setInfo(res.message)
      setStep('otp')
      setResendCooldown(30)
    } catch (err: any) {
      setError(err.message || 'Failed to send verification code')
    } finally {
      setLoading(false)
    }
  }

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setLoading(true)

    try {
      const res = await verifyResetOtp(email.trim(), otp.trim(), challengeToken)
      setResetToken(res.resetToken)
      setStep('reset')
    } catch (err: any) {
      setError(err.message || 'Invalid verification code')
    } finally {
      setLoading(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (newPassword.length < 6) {
      setError(t('auth.passwordLength'))
      return
    }

    if (newPassword !== confirmPassword) {
      setError(t('auth.passwordMatch'))
      return
    }

    setLoading(true)
    try {
      const res = await resetPassword(email.trim(), resetToken, newPassword)
      setInfo(res.message)
      setStep('done')
    } catch (err: any) {
      setError(err.message || 'Failed to reset password')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 overflow-hidden">
      <div
        className="absolute inset-0 z-0 bg-cover bg-center bg-no-repeat transition-transform duration-[20000ms] hover:scale-110"
        style={{
          backgroundImage:
            'url(https://www.theindiaforum.in/sites/default/files/styles/cover_story/public/field/image/2022/06/21/ramkumar-radhakrishnan-wikimedia-1622193304-1622193304.jpeg.webp)',
        }}
      >
        <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"></div>
      </div>

      <div className="relative z-10 w-full max-w-[500px] rounded-[2rem] overflow-hidden shadow-2xl backdrop-blur-xl bg-white/10 border border-white/20">
        <div className="w-full p-8 md:p-12 flex flex-col justify-center bg-white/5 relative">
          <div className="flex items-center justify-between gap-3 mb-6">
            <div className="flex items-center gap-3">
              <div className="bg-emerald-500 p-2.5 rounded-xl shadow-lg shadow-emerald-500/30">
                <Sprout className="w-6 h-6 text-white" />
              </div>
              <span className="font-extrabold text-xl text-white tracking-tight">
                Contract Farming
              </span>
            </div>
            <LanguageSelector variant="dark" />
          </div>

          <div className="mb-8">
            <h1 className="text-3xl font-black text-white tracking-tight mb-2 drop-shadow-lg">
              {t('auth.forgotPasswordTitle')}
            </h1>
            <p className="text-white/80 font-medium text-sm">
              {t('auth.forgotPasswordSubtitle')}
            </p>
          </div>

          {error && (
            <div className="mb-5 p-4 bg-rose-500/20 backdrop-blur-md border border-rose-500/30 text-white rounded-2xl text-sm font-medium flex items-center gap-3">
              <div className="w-2 h-2 rounded-full bg-rose-500 shrink-0"></div>
              <span>{error}</span>
            </div>
          )}

          {info && step !== 'done' && (
            <div className="mb-5 p-4 bg-emerald-500/20 backdrop-blur-md border border-emerald-400/30 text-white rounded-2xl text-sm font-medium flex items-center gap-3">
              <Mail className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>{info}</span>
            </div>
          )}

          {devOtp && step === 'otp' && (
            <div className="mb-5 p-3.5 bg-amber-500/20 border border-amber-400/40 text-amber-100 rounded-2xl text-xs font-medium">
              <strong>Dev Mode OTP:</strong>{' '}
              <span className="font-mono text-sm tracking-widest">{devOtp}</span>{' '}
              (SMTP/Resend not configured)
            </div>
          )}

          {step === 'email' && (
            <form onSubmit={handleSendOtp} className="space-y-6">
              <div>
                <label
                  htmlFor="reset-email"
                  className="block text-sm font-bold text-white/90 uppercase tracking-wider mb-2 drop-shadow"
                >
                  {t('auth.email')}
                </label>
                <input
                  id="reset-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-5 py-4 bg-white/10 border border-white/20 text-white rounded-2xl focus:outline-none focus:ring-4 focus:ring-emerald-500/20 focus:border-emerald-400 transition-all font-medium placeholder-white/40 backdrop-blur-md"
                  required
                  placeholder={t('auth.enterEmail')}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-emerald-500 hover:bg-emerald-600 text-white font-bold py-4 px-6 rounded-2xl transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed shadow-xl shadow-emerald-900/20 hover:shadow-emerald-500/40 flex items-center justify-center gap-2 group border border-emerald-400/30"
              >
                <span>{loading ? t('common.processing') : t('auth.sendOtp')}</span>
                {!loading && (
                  <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
                )}
              </button>
            </form>
          )}

          {step === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-5">
              <p className="text-sm text-white/80">
                {t('auth.otpSentTo')}{' '}
                <span className="font-bold text-white">{email}</span>
              </p>

              <div>
                <label
                  htmlFor="reset-otp"
                  className="block text-sm font-bold text-white/90 uppercase tracking-wider mb-2 drop-shadow"
                >
                  {t('auth.verificationCode')}
                </label>
                <input
                  id="reset-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full px-5 py-4 bg-white/10 border border-white/20 text-white rounded-2xl focus:outline-none focus:ring-4 focus:ring-emerald-500/20 focus:border-emerald-400 transition-all font-mono text-center text-2xl tracking-[0.5em] placeholder-white/40 backdrop-blur-md"
                  required
                  placeholder="000000"
                />
              </div>

              <button
                type="submit"
                disabled={loading || otp.length !== 6}
                className="w-full bg-emerald-500 hover:bg-emerald-600 text-white font-bold py-4 px-6 rounded-2xl transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed shadow-xl shadow-emerald-900/20 hover:shadow-emerald-500/40 flex items-center justify-center gap-2 group border border-emerald-400/30"
              >
                <span>{loading ? t('common.processing') : t('auth.verifyOtp')}</span>
                {!loading && (
                  <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
                )}
              </button>

              <div className="flex items-center justify-between text-sm pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setStep('email')
                    setOtp('')
                    setError('')
                    setInfo('')
                    setDevOtp(null)
                  }}
                  className="text-white/75 hover:text-white flex items-center gap-1 transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{t('auth.changeEmail')}</span>
                </button>

                <button
                  type="button"
                  disabled={resendCooldown > 0 || loading}
                  onClick={() => handleSendOtp()}
                  className="text-emerald-400 hover:text-emerald-300 disabled:text-white/40 flex items-center gap-1.5 font-semibold transition-colors"
                >
                  <RotateCw className="w-4 h-4" />
                  <span>
                    {resendCooldown > 0
                      ? `${t('auth.resendOtp')} (${resendCooldown}s)`
                      : t('auth.resendOtp')}
                  </span>
                </button>
              </div>
            </form>
          )}

          {step === 'reset' && (
            <form onSubmit={handleResetPassword} className="space-y-5">
              <div>
                <label
                  htmlFor="new-password"
                  className="block text-sm font-bold text-white/90 uppercase tracking-wider mb-2 drop-shadow"
                >
                  {t('auth.newPassword')}
                </label>
                <PasswordInput
                  id="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  className="w-full px-5 py-4 bg-white/10 border border-white/20 text-white rounded-2xl focus:outline-none focus:ring-4 focus:ring-emerald-500/20 focus:border-emerald-400 transition-all font-medium placeholder-white/40 backdrop-blur-md"
                  required
                  placeholder={t('auth.enterNewPassword')}
                />
              </div>

              <div>
                <label
                  htmlFor="confirm-new-password"
                  className="block text-sm font-bold text-white/90 uppercase tracking-wider mb-2 drop-shadow"
                >
                  {t('auth.confirmNewPassword')}
                </label>
                <PasswordInput
                  id="confirm-new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  className="w-full px-5 py-4 bg-white/10 border border-white/20 text-white rounded-2xl focus:outline-none focus:ring-4 focus:ring-emerald-500/20 focus:border-emerald-400 transition-all font-medium placeholder-white/40 backdrop-blur-md"
                  required
                  placeholder={t('auth.enterConfirmPassword')}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-emerald-500 hover:bg-emerald-600 text-white font-bold py-4 px-6 rounded-2xl transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed shadow-xl shadow-emerald-900/20 hover:shadow-emerald-500/40 flex items-center justify-center gap-2 group border border-emerald-400/30"
              >
                <span>{loading ? t('common.processing') : t('auth.resetPassword')}</span>
                {!loading && (
                  <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
                )}
              </button>
            </form>
          )}

          {step === 'done' && (
            <div className="text-center space-y-5 py-2">
              <div className="mx-auto w-14 h-14 rounded-full bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8 text-emerald-400" />
              </div>
              <p className="text-white font-medium">
                {info || t('auth.passwordResetSuccess')}
              </p>
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="w-full bg-emerald-500 hover:bg-emerald-600 text-white font-bold py-4 px-6 rounded-2xl transition-all duration-300 shadow-xl shadow-emerald-900/20 hover:shadow-emerald-500/40 flex items-center justify-center gap-2"
              >
                <span>{t('auth.backToLogin')}</span>
                <ArrowRight className="w-5 h-5" />
              </button>
            </div>
          )}

          {step !== 'done' && (
            <div className="mt-8 text-center">
              <Link
                to="/login"
                className="text-emerald-400 font-bold hover:text-emerald-300 hover:underline transition-colors text-sm inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{t('auth.backToLogin')}</span>
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default ForgotPassword
