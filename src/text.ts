export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  const marker = '\n\n…[truncated]';
  const room = Math.max(0, max - marker.length);
  return `${text.slice(0, room).trimEnd()}${marker}`;
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
