import { useState, InputHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'

interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  iconClassName?: string
}

const PasswordInput = ({
  className = '',
  iconClassName = 'text-white/60 hover:text-white',
  ...props
}: PasswordInputProps) => {
  const [visible, setVisible] = useState(false)
  const { t } = useTranslation()

  return (
    <div className="relative">
      <input
        {...props}
        type={visible ? 'text' : 'password'}
        className={`${className} pr-12`}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? t('auth.hidePassword') : t('auth.showPassword')}
        title={visible ? t('auth.hidePassword') : t('auth.showPassword')}
        className={`absolute inset-y-0 right-0 flex items-center pr-4 transition-colors focus:outline-none ${iconClassName}`}
      >
        {visible ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
      </button>
    </div>
  )
}

export default PasswordInput
