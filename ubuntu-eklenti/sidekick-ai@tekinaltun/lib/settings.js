// Ayarlar ve sekme görünürlüğü. Saf modül.
import {clampSize} from './size.js';

export const THEMES = ['system', 'light', 'dark'];

export const MAIL_FILTERS = ['all', 'read', 'unread'];

export const defaultSettings = () => ({theme: 'system', showMail: true, showCal: true, voiceReply: true, mailFilter: 'all',
    sizeLeft: 0, sizeRight: 0, listHeight: null, driveBackup: true});

// Bu sürümün tanımadığı alanlar (yeni sürümden gelmiş olabilir) kaybolmasın diye aynen taşınır.
export function extras(raw, known) {
    const out = {};
    for (const k of Object.keys(raw)) {
        if (!known.includes(k))
            out[k] = raw[k];
    }
    return out;
}

// Eksik ya da bozuk alanlar varsayılana döner; eski veri dosyaları yüklenmeye devam eder.
export function cleanSettings(raw) {
    const d = defaultSettings();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return d;
    const bool = (v, def) => (typeof v === 'boolean' ? v : def);
    return {
        theme: THEMES.includes(raw.theme) ? raw.theme : d.theme,
        showMail: bool(raw.showMail, d.showMail),
        showCal: bool(raw.showCal, d.showCal),
        voiceReply: bool(raw.voiceReply, d.voiceReply),
        mailFilter: MAIL_FILTERS.includes(raw.mailFilter) ? raw.mailFilter : d.mailFilter,
        ...clampSize(raw),
        driveBackup: bool(raw.driveBackup, d.driveBackup),
        ...extras(raw, Object.keys(d)),
    };
}

// 'system' ise sistemin renk şemasını izler. Dönüş: 'light' | 'dark'.
export function resolveTheme(theme, systemDark) {
    if (theme === 'dark' || theme === 'light')
        return theme;
    return systemDark ? 'dark' : 'light';
}

const TABS = [['tasks', 'Tasks'], ['notes', 'Notes'], ['mail', 'Mail'], ['cal', 'Calendar'], ['asst', 'Assistant']];

export function visibleTabs(settings) {
    return TABS
        .filter(([key]) => (key === 'mail' ? settings.showMail : key === 'cal' ? settings.showCal : true))
        .map(([key, title]) => ({key, title}));
}

// Etkin sekme gizlendiyse Tasks'a düşer.
export const ensureTab = (tab, settings) => (visibleTabs(settings).some(t => t.key === tab) ? tab : 'tasks');
