export { authenticateRequest } from './auth/shared.mjs';
import { registerNativeAuthRoutes } from './auth/native.mjs';
import { registerGoogleAuthRoutes } from './auth/google.mjs';
import { registerAccountAuthRoutes } from './auth/routes.mjs';

export function registerAuthRoutes(app) {
  registerNativeAuthRoutes(app);
  registerGoogleAuthRoutes(app);
  registerAccountAuthRoutes(app);
}
