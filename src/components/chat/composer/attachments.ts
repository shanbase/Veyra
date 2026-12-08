export type AttachmentKind = 'image' | 'video' | 'music' | 'file';

export interface MediaPreview {
  file?: File;
  pendingFile?: Promise<File>;
  compressedFile?: File;
  /** Remote image URL stored as-is instead of uploading a file (GIF picker). */
  remoteUrl?: string;
  url: string;
  type: AttachmentKind;
}

export function classifyFile(file: File): AttachmentKind {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'music';
  return 'file';
}
