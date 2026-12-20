// oxlint-disable-next-line rules/no-node-imports -- Vite+ runs this configuration on Node.
import { URL } from 'node:url'

import { generateIgnorePatterns } from '@totto2727/gitignore-patterns'
import preset from '@totto2727/oxlint/preset/library'
import { defineConfig } from 'vite-plus'

const ignorePatterns = await generateIgnorePatterns(new URL('.', import.meta.url))

export default defineConfig({
  fmt: {
    arrowParens: 'always',
    experimentalSortImports: {
      ignoreCase: true,
      newlinesBetween: true,
      order: 'asc',
    },
    experimentalSortPackageJson: true,
    ignorePatterns,
    jsxSingleQuote: true,
    printWidth: 120,
    proseWrap: 'preserve',
    semi: false,
    singleQuote: true,
  },
  lint: {
    ...preset,
    globals: { FormData: 'readonly', Request: 'readonly' },
    ignorePatterns: [...ignorePatterns, '.agents/skills/**'],
    options: { ...preset.options, typeCheck: true },
  },
  pack: {
    clean: true,
    dts: true,
    entry: {
      accepts: 'src/accepts.ts',
      cacheControl: 'src/cache-control.ts',
      conditionalRequest: 'src/conditional-request.ts',
      csrf: 'src/csrf.ts',
      ipRestriction: 'src/ip-restriction.ts',
      requestId: 'src/request-id.ts',
      responseCache: 'src/response-cache.ts',
      secureHeaders: 'src/secure-headers.ts',
      serverTiming: 'src/server-timing.ts',
      signedCookies: 'src/signed-cookies.ts',
      trailingSlash: 'src/trailing-slash.ts',
    },
    format: ['esm'],
    platform: 'neutral',
  },
  run: {
    tasks: {
      build: {
        cache: {
          input: [{ auto: true }, '!dist/**'],
          output: ['dist/**'],
        },
        command: 'vp pack',
      },
      check: {
        command: 'vp check',
      },
      ci: {
        command: '',
        dependsOn: ['check', 'test', 'build'],
      },
      fix: {
        command: 'vp check --fix',
      },
      test: {
        command: 'vp test run',
      },
    },
  },
  test: { dir: 'src' },
})
