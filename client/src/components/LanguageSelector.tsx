import React from 'react';
import { useTranslation } from 'react-i18next';
import { Globe } from 'lucide-react';

interface LanguageSelectorProps {
  variant?: 'light' | 'dark';
}

const LanguageSelector: React.FC<LanguageSelectorProps> = ({ variant = 'light' }) => {
  const { i18n } = useTranslation();

  const changeLanguage = (lng: string) => {
    i18n.changeLanguage(lng);
    localStorage.setItem('appLanguage', lng);
  };

  if (variant === 'dark') {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 border border-white/20 backdrop-blur-md">
        <Globe className="w-4 h-4 text-emerald-300" />
        <select
          aria-label="Language"
          value={i18n.language}
          onChange={(e) => changeLanguage(e.target.value)}
          className="bg-transparent text-white text-xs font-semibold focus:outline-none cursor-pointer"
        >
          <option value="en" className="bg-gray-900 text-white">English</option>
          <option value="kn" className="bg-gray-900 text-white">ಕನ್ನಡ</option>
        </select>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-gray-700">Language:</span>
      <select
        aria-label="Language"
        value={i18n.language}
        onChange={(e) => changeLanguage(e.target.value)}
        className="border border-gray-300 rounded-md px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
      >
        <option value="en">English</option>
        <option value="kn">ಕನ್ನಡ</option>
      </select>
    </div>
  );
};

export default LanguageSelector;
