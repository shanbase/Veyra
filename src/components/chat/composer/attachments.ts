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

const PASTED_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

export function pastedFileWithName(file: File): File {
  if (/\.[a-z0-9]{2,5}$/i.test(file.name)) return file;
  const ext = PASTED_EXTENSIONS[file.type] || 'bin';
  return new File([file], `pasted-${Date.now()}.${ext}`, { type: file.type, lastModified: file.lastModified });
}
