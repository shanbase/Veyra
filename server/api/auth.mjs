// /api/auth entry point. Implementation lives in ./auth/ split by concern:
// shared (crypto/session/rate-limit helpers + authenticateRequest middleware),
// email (Sequenzy + hCaptcha + email tokens), google (OAuth), native (device
// pairing), and routes (signup/login/password/session endpoints).
export { authenticateRequest } from './auth/shared.mjs';
import { registerNativeAuthRoutes } from './auth/native.mjs';
import { registerGoogleAuthRoutes } from './auth/google.mjs';
import { registerAccountAuthRoutes } from './auth/routes.mjs';

export function registerAuthRoutes(app) {
  registerNativeAuthRoutes(app);
  registerGoogleAuthRoutes(app);
  registerAccountAuthRoutes(app);
}
