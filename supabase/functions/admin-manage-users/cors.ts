export function getCorsHeaders(origin: string | null, configuredOrigins: string | undefined, extraOrigins?: string): Record<string, string> {
  const allowedOrigins = [configuredOrigins ?? 'http://localhost:8080', extraOrigins ?? '']
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && allowedOrigins.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}
