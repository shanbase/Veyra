// Attachment preview model shared between ChatView (which owns the preview
// list and the upload pipeline) and the composer UI (which renders it).

export type AttachmentKind = 'image' | 'video' | 'music' | 'file';

export interface MediaPreview {
  /** Present for local files; absent while `pendingFile` is still resolving (e.g. GIF download). */
  file?: File;
  /** Resolves to the File to upload — lets previews render before the asset finishes downloading. */
  pendingFile?: Promise<File>;
  /** Pre-compressed file (if compression completed during selection). */
  compressedFile?: File;
  url: string;
  type: AttachmentKind;
}

export function classifyFile(file: File): AttachmentKind {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'music';
  return 'file';
}
