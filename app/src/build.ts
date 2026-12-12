// The build that is running, defined by vite.config.ts at build time.
declare const __BOMCHECK_BUILD__: { commit: string; builtAt: string } | undefined;

export const BUILD: { commit: string; builtAt: string } =
  typeof __BOMCHECK_BUILD__ !== 'undefined' ? __BOMCHECK_BUILD__ : { commit: 'dev', builtAt: '' };

/** Short form for display: first 7 characters of the commit and the build date. */
export const BUILD_LABEL = `${BUILD.commit.slice(0, 7)}${BUILD.builtAt ? ` · built ${BUILD.builtAt.slice(0, 10)}` : ''}`;
