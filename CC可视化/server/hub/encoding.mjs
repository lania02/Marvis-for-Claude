// Only Hub-generated Markdown gets a BOM. Captured source files remain byte-for-byte intact.
export function markdownUtf8(text) {
  return text.startsWith('\uFEFF') ? text : '\uFEFF' + text;
}

// Retain a source BOM in the string so re-encoding recovers the original bytes.
export function decodeUtf8(bytes) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}
