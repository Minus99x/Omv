// The local proof server has unauthenticated mutating test APIs.
// Exposure beyond loopback requires an explicit secret, in addition to operator acknowledgement.
import { validateOperatorToken } from './request-guard.js';
export const UNSAFE_LAN_ACKNOWLEDGEMENT = 'I_ACCEPT_UNAUTHENTICATED_HTTP';

export function isLoopbackBindHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

export function resolveServerBindHost(env = process.env) {
  const host = (env.OMEGAVAULT_BIND_HOST ?? '127.0.0.1').trim();
  if (!host) throw new Error('OMEGAVAULT_BIND_HOST must not be empty.');
  if (isLoopbackBindHost(host)) return host;
  if (env.OMEGAVAULT_ENABLE_UNSAFE_LAN !== UNSAFE_LAN_ACKNOWLEDGEMENT) {
    throw new Error('OmegaVault refuses non-loopback HTTP binding by default. '
      + 'For trusted disposable test LAN use only, explicitly set '
      + 'OMEGAVAULT_ENABLE_UNSAFE_LAN=I_ACCEPT_UNAUTHENTICATED_HTTP. '
      + 'Never expose this test server to the internet or use it for real assets.');
  }
  if (!validateOperatorToken(env.OMEGAVAULT_OPERATOR_TOKEN)) {
    throw new Error('Non-loopback binding requires OMEGAVAULT_OPERATOR_TOKEN with at least 32 random characters.');
  }
  return host;
}
