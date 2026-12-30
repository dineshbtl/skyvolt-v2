import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/image-compress', () => ({
  compressImage: vi.fn(async (file: File) => {
    return new File([new Uint8Array(50)], 'small.jpg', { type: 'image/jpeg' })
  }),
}))

describe('compressBlobForUpload', () => {
  it('compresses image files to KB range before upload', async () => {
    const { compressBlobForUpload, UPLOAD_TARGET_MAX_BYTES } = await import('@/lib/sync/compress-for-upload')
    const big = new File([new Uint8Array(500_000)], 'photo.jpg', { type: 'image/jpeg' })
    const out = await compressBlobForUpload(big, 'photo.jpg')
    expect(out.size).toBeLessThanOrEqual(UPLOAD_TARGET_MAX_BYTES)
    expect(out.type).toBe('image/jpeg')
  })

  it('passes through non-image blobs unchanged', async () => {
    const { compressBlobForUpload } = await import('@/lib/sync/compress-for-upload')
    const pdf = new File([new Uint8Array([1, 2])], 'doc.pdf', { type: 'application/pdf' })
    const out = await compressBlobForUpload(pdf, 'doc.pdf')
    expect(out).toBe(pdf)
  })
})
