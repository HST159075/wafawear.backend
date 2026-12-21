import { SetMetadata } from '@nestjs/common';

export const RECENT_AUTH_MAX_AGE_KEY = 'recentAuthMaxAgeSeconds';

/**
 * Requires the authenticated Better Auth session to have been created within `maxAgeSeconds`
 * (default 15 minutes) for sensitive administrative or account security mutations.
 */
export const RequireRecentAuth = (maxAgeSeconds = 900) =>
  SetMetadata(RECENT_AUTH_MAX_AGE_KEY, maxAgeSeconds);
