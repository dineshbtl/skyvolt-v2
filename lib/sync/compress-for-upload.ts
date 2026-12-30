'use client'

import { compressImage } from '@/lib/image-compress'

/** Max size per photo after compression (~100 KB JPEG). */
export const UPLOAD_TARGET_MAX_BYTES = 100 * 1024

/**
 * Compress image blobs to KB-range JPEG before storing in outbox or uploading.
 * Non-images pass through unchanged.
 */
export async function compressBlobForUpload(blob: Blob, fileName: string): Promise<File> {
  if (!blob.type.startsWith('image/')) {
    return blob instanceof File
      ? blob
      : new File([blob], fileName, { type: blob.type || 'application/octet-stream' })
  }
  const file =
    blob instanceof File ? blob : new File([blob], fileName, { type: blob.type || 'image/jpeg' })
  const compressed = await compressImage(file)
  if (compressed.size <= UPLOAD_TARGET_MAX_BYTES || compressed.size < file.size) {
    return compressed
  }
  return file.size <= UPLOAD_TARGET_MAX_BYTES ? file : compressed
}
