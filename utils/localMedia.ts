import * as FileSystem from 'expo-file-system/legacy';

// Media that hasn't uploaded yet is saved as a full file:// path into the
// app's Documents folder (…/Containers/Data/Application/<id>/Documents/
// coco_media/…). iOS can move that folder to a new <id> — on a reinstall and
// sometimes on an update — and the saved paths then point at the old one.
// The files are still there, under the new folder, but the app saw them as
// missing and the re-upload pass dropped them. These helpers point such paths
// at the current Documents folder instead.

// The same file under `documentDir`, for a file:// path into some (older)
// Documents folder. Anything else comes back unchanged.
export function rebaseDocumentsUri(uri: string, documentDir: string | null | undefined): string {
  if (!documentDir || !uri.startsWith('file://') || uri.startsWith(documentDir)) return uri;
  const m = uri.match(/\/Documents\/(.+)$/);
  return m ? documentDir + m[1] : uri;
}

type WithMediaUris = { mediaUri?: string; mediaUris?: string[] };

// The record with its local media paths rebased, or the same object when
// nothing needed changing (so callers can tell whether to save)
export function rebaseMediaPaths<T extends WithMediaUris>(item: T, documentDir: string | null | undefined): T {
  const one = item.mediaUri ? rebaseDocumentsUri(item.mediaUri, documentDir) : item.mediaUri;
  const many = item.mediaUris?.map(u => rebaseDocumentsUri(u, documentDir));
  const changed = one !== item.mediaUri || (many && many.some((u, i) => u !== item.mediaUris![i]));
  return changed ? { ...item, mediaUri: one, mediaUris: many } : item;
}

export function healMediaPaths<T extends WithMediaUris>(items: T[]): T[] {
  const dir = FileSystem.documentDirectory;
  return items.map(i => rebaseMediaPaths(i, dir));
}
