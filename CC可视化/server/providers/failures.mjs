// Conservative classification only. This module does not authorize retry, routing or billing changes.
export function classifyProbeFailure(result) {
  if (result.timedOut) return { kind: 'timeout', action: 'inspect_process_state' };
  if (result.tooLarge) return { kind: 'output_limit', action: 'inspect_process_state' };
  if (result.parseErrors) return { kind: 'protocol_error', action: 'inspect_protocol' };
  if (result.exitCode === 0 && result.success) return null;
  const message = `${result.finalText || ''}\n${result.stderr || ''}`;
  // Authentication takes precedence over incidental mentions of quota/rate limits in an error.
  if (/\b401\b|OAuth.{0,40}(expired|invalid)|access token.{0,40}expired|not logged in|re-authenticate|authentication (failed|required)/i.test(message)) {
    return { kind: 'auth_required', action: 'user_reauthenticate' };
  }
  if (/\b403\b|permission denied|access denied|\bEACCES\b|\bEPERM\b/i.test(message)) {
    return { kind: 'permission_denied', action: 'inspect_permission' };
  }
  if (/\b429\b|rate.?limit|usage limit|quota.{0,30}(exceeded|exhausted)/i.test(message)) {
    // A 429 alone cannot identify a weekly subscription cap or its reset time.
    return { kind: 'rate_limited', action: 'inspect_limit_source' };
  }
  if (/ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|connection.{0,30}(failed|closed)|network error/i.test(message)) {
    return { kind: 'transport_error', action: 'inspect_connection' };
  }
  return { kind: 'unknown', action: 'inspect_evidence' };
}
