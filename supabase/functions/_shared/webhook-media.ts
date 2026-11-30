type SavedAttachment = { path?: string; blocked?: boolean };
type SavedMessage = { content?: string; attachments?: SavedAttachment[] };

// Retry legacy incomplete media records, while completed duplicate events stay read-only.
export function completeDuplicate(
  existing: SavedMessage | undefined,
  text: string,
  count: number,
): boolean {
  if (!existing || existing.content !== text) return false;
  if (count === 0) return true;
  return (
    existing.attachments?.length === count &&
    existing.attachments.every((item) => Boolean(item.path || item.blocked))
  );
}

export function requireMediaResponse(response: Response): void {
  if (!response.ok || !response.body)
    throw new Error("Media download failed; retry webhook delivery");
}
