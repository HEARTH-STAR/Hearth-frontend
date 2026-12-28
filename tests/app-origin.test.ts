import { describe, expect, it } from 'vitest';
import {
  originProblem,
  resolveAppOrigins,
  SAME_HOST,
  sessionOrigins,
} from '../src/server/app-origin.js';

describe('application origin configuration', () => {
  it('allows both loopback browser origins by default in development', () => {
    expect(resolveAppOrigins(undefined, 'development')).toEqual([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]);
  });

  it.each(['production', 'test', undefined])(
    'preserves request-origin matching outside development (%s)',
    (nodeEnv) => {
      expect(resolveAppOrigins(undefined, nodeEnv)).toBeUndefined();
    },
  );

  it.each(['development', 'production'])(
    'replaces defaults with an explicit single origin in %s',
    (nodeEnv) => {
      expect(resolveAppOrigins('https://dots.example', nodeEnv)).toEqual([
        'https://dots.example',
      ]);
    },
  );

  it('trims multiple origins and drops empty entries', () => {
    expect(
      resolveAppOrigins(
        ' http://localhost:5173, ,http://127.0.0.1:5173, ',
        'development',
      ),
    ).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173']);
  });

  it.each(['development', 'production'])(
    'treats an empty value as unset in %s',
    (nodeEnv) => {
      expect(resolveAppOrigins('', nodeEnv)).toEqual(
        resolveAppOrigins(undefined, nodeEnv),
      );
    },
  );

  it.each([' ', ', ,'])(
    'keeps a nonempty all-blank list restrictive (%s)',
    (value) => {
      expect(resolveAppOrigins(value, 'development')).toEqual([]);
    },
  );
});

describe('beyond loopback without APP_ORIGIN', () => {
  // HTTPS ends at Launchpad's proxy, so the server sees http.
  const url = 'http://hearth.apps.example/api/settings';

  it.each([undefined, 'https://hearth.apps.example'])(
    'accepts a request made on its own address (origin %s)',
    (origin) => {
      expect(
        originProblem({ url, origin, secFetchSite: 'same-origin' }, SAME_HOST),
      ).toBeUndefined();
    },
  );

  it.each([
    'https://evil.example',
    'https://other.apps.example',
    'https://hearth.apps.example:8443',
    'https://hearth.apps.example.evil.example',
    'null',
  ])('refuses a request made on another address (%s)', (origin) => {
    expect(originProblem({ url, origin }, SAME_HOST)).toBe(
      'Cross-origin requests are not allowed.',
    );
  });

  it('refuses a cross-site request that names no origin', () => {
    expect(originProblem({ url, secFetchSite: 'cross-site' }, SAME_HOST)).toBe(
      'Cross-site requests are not allowed.',
    );
  });

  it('accepts only sessions made on its own address', () => {
    expect(sessionOrigins(url, SAME_HOST)).toEqual([
      'https://hearth.apps.example',
      'http://hearth.apps.example',
    ]);
    expect(sessionOrigins(url, ['https://dots.example'])).toEqual([
      'https://dots.example',
    ]);
    expect(sessionOrigins(url, undefined)).toBeUndefined();
  });
});
