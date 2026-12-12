import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { RU_TRANSLATIONS } from './ru';

export type Locale = 'en' | 'ru';

const LOCALE_STORAGE_KEY = 'jitsideck_locale';

export const LOCALE_OPTIONS: Array<{ value: Locale; labelKey: string }> = [
  { value: 'en', labelKey: 'English' },
  { value: 'ru', labelKey: 'Russian' },
];

export function getStoredLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'ru' || saved === 'en') return saved;
  } catch {
    // ignore storage restrictions
  }
  return 'en';
}

export function translate(
  locale: Locale,
  en: string,
  vars?: Record<string, string | number>,
): string {
  let text = locale === 'ru' ? (RU_TRANSLATIONS[en] ?? en) : en;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function formatPluralCalls(n: number, locale: Locale): string {
  if (locale === 'ru') {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} ${RU_TRANSLATIONS['call_one'] ?? 'call'}`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
      return `${n} ${RU_TRANSLATIONS['call_few'] ?? 'calls'}`;
    }
    return `${n} ${RU_TRANSLATIONS['call_many'] ?? 'calls'}`;
  }
  return n === 1 ? '1 call' : `${n} calls`;
}

/** Localizes built-in system role names while preserving any custom admin-edited role titles. */
export function localizeRoleName(
  roleId: string | undefined,
  storedName: string | undefined,
  t: (en: string) => string,
): string {
  const name = storedName || roleId || '';
  if (roleId === 'ADMIN' && (name === 'Administrator' || name === RU_TRANSLATIONS['Administrator'])) {
    return t('Administrator');
  }
  if (roleId === 'MODERATOR' && (name === 'Moderator' || name === RU_TRANSLATIONS['Moderator'])) {
    return t('Moderator');
  }
  if (roleId === 'MEMBER' && (name === 'Member' || name === RU_TRANSLATIONS['Member'])) {
    return t('Member');
  }
  return name;
}

/** Localizes built-in system role descriptions while preserving custom descriptions. */
export function localizeRoleDescription(
  roleId: string | undefined,
  storedDesc: string | undefined,
  t: (en: string) => string,
): string {
  const desc = storedDesc || '';
  const map: Record<string, string> = {
    ADMIN: 'Full access to server, users, roles, SSO/LDAP, and all rooms',
    MODERATOR: 'Create rooms, moderate calls, and generate invite links',
    MEMBER: 'Join accessible rooms without admin or moderator privileges',
  };
  if (roleId && map[roleId]) {
    const en = map[roleId];
    if (desc === en || desc === RU_TRANSLATIONS[en]) {
      return t(en);
    }
  }
  return desc;
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (en: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: () => {},
  t: (en, vars) => translate('en', en, vars),
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(getStoredLocale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // ignore storage restrictions
    }
  }, []);

  const t = useCallback(
    (en: string, vars?: Record<string, string | number>) => translate(locale, en, vars),
    [locale],
  );

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translate(locale, 'JitsiDeck — Call Management');
  }, [locale]);

  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
