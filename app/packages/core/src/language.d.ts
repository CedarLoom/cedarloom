/** The languages each package ships a message catalog in. */
export type Language = 'en' | 'de';
/** The first catalog language among BCP 47 (de-DE) or POSIX (de_DE.UTF-8) locales in order of preference, else English. */
export declare const languageOf: (locales: readonly string[]) => Language;
/** The catalog language of a process: POSIX reads messages in the first of LC_ALL, LC_MESSAGES and LANG that is set. */
export declare const localeLanguage: (env: Readonly<Record<string, string | undefined>>) => Language;
