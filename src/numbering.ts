/** Reading view renumbers footnotes by page order; Live Preview and Source show the Markdown label. */
export function pickDisplayNumber(mode: string | undefined, readingNumber: number | null | undefined, labelNumber: number | null): number | null {
  if (mode === 'preview' && readingNumber !== null && readingNumber !== undefined && Number.isFinite(readingNumber)) return readingNumber;
  return labelNumber;
}
