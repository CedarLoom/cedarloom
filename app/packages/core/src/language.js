// Plain JavaScript with plain syntax, as node-range.js of shared: the bin of app reads it before the Node.js version check.

/** The first catalog language among BCP 47 (de-DE) or POSIX (de_DE.UTF-8) locales in order of preference, else English. */
export const languageOf = (locales) => {
  for (const locale of locales) {
    const language = locale.split(/[-_.@]/, 1)[0].toLowerCase();
    if (language === 'en' || language === 'de') return language;
  }
  return 'en';
};

/** The catalog language of a process: POSIX reads messages in the first of LC_ALL, LC_MESSAGES and LANG that is set. */
export const localeLanguage = (env) => languageOf([env.LC_ALL || env.LC_MESSAGES || env.LANG || 'C']);
