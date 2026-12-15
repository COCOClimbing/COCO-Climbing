import { videoFileForUpload, VideoTooLargeError, MAX_UPLOAD_BYTES, VIDEO_PRESETS } from '../videoUploadPlan';

const MB = 1024 * 1024;

function deps(opts: { results: (string | Error)[]; sizes: Record<string, number | null> }) {
  let call = 0;
  const compress = jest.fn(async () => {
    const r = opts.results[call++];
    if (r instanceof Error || r === undefined) throw r ?? new Error('no result');
    return r;
  });
  const fileSize = jest.fn(async (u: string) => opts.sizes[u] ?? null);
  return { compress, fileSize };
}

describe('videoFileForUpload', () => {
  it('uses the normal compressed file when it works', async () => {
    const d = deps({ results: ['file:///c1.mp4'], sizes: { 'file:///c1.mp4': 12 * MB } });
    await expect(videoFileForUpload('file:///orig.mov', d)).resolves.toBe('file:///c1.mp4');
    expect(d.compress).toHaveBeenCalledTimes(1);
    expect(d.compress).toHaveBeenCalledWith('file:///orig.mov', VIDEO_PRESETS[0]);
  });

  it('retries smaller when the first compression fails (4K/HDR) instead of sending the original', async () => {
    const d = deps({
      results: [new Error('out of memory'), 'file:///c2.mp4'],
      sizes: { 'file:///c2.mp4': 8 * MB, 'file:///orig.mov': 420 * MB },
    });
    await expect(videoFileForUpload('file:///orig.mov', d)).resolves.toBe('file:///c2.mp4');
    expect(d.compress).toHaveBeenLastCalledWith('file:///orig.mov', VIDEO_PRESETS[1]);
  });

  it('retries smaller when the compressed file is still over the limit', async () => {
    const d = deps({
      results: ['file:///c1.mp4', 'file:///c2.mp4'],
      sizes: { 'file:///c1.mp4': MAX_UPLOAD_BYTES + 1, 'file:///c2.mp4': 30 * MB },
    });
    await expect(videoFileForUpload('file:///orig.mov', d)).resolves.toBe('file:///c2.mp4');
  });

  it('falls back to a small original if every compression fails', async () => {
    const d = deps({ results: [new Error('x'), new Error('y')], sizes: { 'file:///orig.mov': 20 * MB } });
    await expect(videoFileForUpload('file:///orig.mov', d)).resolves.toBe('file:///orig.mov');
  });

  it('never sends a 4K original over the limit (the worker would answer 413)', async () => {
    const d = deps({ results: [new Error('x'), new Error('y')], sizes: { 'file:///orig.mov': 420 * MB } });
    await expect(videoFileForUpload('file:///orig.mov', d)).rejects.toBeInstanceOf(VideoTooLargeError);
  });

  it('refuses when the original size is unknown', async () => {
    const d = deps({ results: [new Error('x'), new Error('y')], sizes: {} });
    await expect(videoFileForUpload('file:///orig.mov', d)).rejects.toBeInstanceOf(VideoTooLargeError);
  });
});

import { finishedUploadAccepted } from '../videoUploadPlan';

describe('finishedUploadAccepted', () => {
  const started = Date.parse('2026-12-12T20:00:00Z');
  it('accepts a file written after the background upload started', () => {
    expect(finishedUploadAccepted(started, 200, 'Sat, 12 Dec 2026 20:01:30 GMT')).toBe(true);
  });
  it('rejects an older file at the same path, a missing file, or no date', () => {
    expect(finishedUploadAccepted(started, 200, 'Fri, 11 Dec 2026 18:30:22 GMT')).toBe(false);
    expect(finishedUploadAccepted(started, 404, null)).toBe(false);
    expect(finishedUploadAccepted(started, 200, null)).toBe(false);
  });
});

describe('videoFileForUpload failure reports', () => {
  it('reports nothing when the first preset works', async () => {
    const report = jest.fn();
    const d = deps({ results: ['file:///c1.mp4'], sizes: { 'file:///c1.mp4': 12 * MB } });
    await videoFileForUpload('file:///orig.mov', { ...d, report });
    expect(report).not.toHaveBeenCalled();
  });

  it('reports a compressor error with the preset and source size', async () => {
    const report = jest.fn();
    const err = new Error('out of memory');
    const d = deps({ results: [err, 'file:///c2.mp4'], sizes: { 'file:///c2.mp4': 8 * MB, 'file:///orig.mov': 420 * MB } });
    await expect(videoFileForUpload('file:///orig.mov', { ...d, report })).resolves.toBe('file:///c2.mp4');
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith({ stage: 'compress', preset: VIDEO_PRESETS[0], error: err, sourceBytes: 420 * MB });
  });

  it('reports output still over the limit, then the clip that cannot upload', async () => {
    const report = jest.fn();
    const d = deps({
      results: ['file:///big1.mp4', new Error('failed')],
      sizes: { 'file:///big1.mp4': MAX_UPLOAD_BYTES + 1, 'file:///orig.mov': 400 * MB },
    });
    await expect(videoFileForUpload('file:///orig.mov', { ...d, report })).rejects.toBeInstanceOf(VideoTooLargeError);
    expect(report.mock.calls.map(c => c[0].stage)).toEqual(['output', 'compress', 'too_large']);
    expect(report.mock.calls[0][0]).toMatchObject({ outputBytes: MAX_UPLOAD_BYTES + 1, sourceBytes: 400 * MB });
  });

  it('keeps going when the reporter throws', async () => {
    const report = jest.fn(() => { throw new Error('sentry down'); });
    const d = deps({ results: [new Error('x'), 'file:///c2.mp4'], sizes: { 'file:///c2.mp4': 8 * MB } });
    await expect(videoFileForUpload('file:///orig.mov', { ...d, report })).resolves.toBe('file:///c2.mp4');
  });
});
