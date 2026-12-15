// The hand-off from a foreground upload to iOS's background uploader

let mockAppState = 'active';
let mockListener: ((s: string) => void) | null = null;
jest.mock('react-native', () => ({
  Alert: { alert: jest.fn() },
  Image: { getSize: jest.fn() },
  AppState: {
    get currentState() { return mockAppState; },
    addEventListener: jest.fn((_: string, fn: (s: string) => void) => { mockListener = fn; return { remove: () => { mockListener = null; } }; }),
  },
}));

const mockStore: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k: string) => mockStore[k] ?? null),
  setItem: jest.fn(async (k: string, v: string) => { mockStore[k] = v; }),
}));
jest.mock('react-native-compressor', () => ({ Image: {}, Video: { activateBackgroundTask: jest.fn(async () => 1), deactivateBackgroundTask: jest.fn(async () => {}) } }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@sentry/react-native', () => ({ captureMessage: jest.fn(), captureException: jest.fn() }));

const mockFgTask = { uploadAsync: jest.fn(), cancelAsync: jest.fn(async () => {}) };
const mockBgUpload = jest.fn();
jest.mock('expo-file-system/legacy', () => ({
  FileSystemSessionType: { BACKGROUND: 0, FOREGROUND: 1 },
  FileSystemUploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
  createUploadTask: jest.fn(() => mockFgTask),
  uploadAsync: (...args: any[]) => mockBgUpload(...args),
  getInfoAsync: jest.fn(),
}));

import * as FileSystem from 'expo-file-system/legacy';
import { uploadVideoFile, finishedBackgroundUpload } from '../mediaUpload';

const ok = (path: string) => ({ status: 200, body: JSON.stringify({ url: `https://media.cococlimbing.com/${path}` }) });

beforeEach(() => {
  mockAppState = 'active';
  mockListener = null;
  for (const k of Object.keys(mockStore)) delete mockStore[k];
  jest.clearAllMocks();
});

describe('uploadVideoFile', () => {
  it('uploads in the foreground while the app stays open', async () => {
    mockFgTask.uploadAsync.mockResolvedValueOnce(ok('u/a.mp4'));
    await expect(uploadVideoFile('file:///c.mp4', 'u/a.mp4', 't')).resolves.toBe('https://media.cococlimbing.com/u/a.mp4');
    expect(mockBgUpload).not.toHaveBeenCalled();
  });

  it('hands off to the background uploader when the app is backgrounded mid-upload', async () => {
    let rejectFg: (e: Error) => void = () => {};
    mockFgTask.uploadAsync.mockReturnValueOnce(new Promise((_, rej) => { rejectFg = rej; }));
    mockFgTask.cancelAsync.mockImplementationOnce(async () => { rejectFg(new Error('cancelled')); });
    mockBgUpload.mockResolvedValueOnce(ok('u/a.mp4'));

    const p = uploadVideoFile('file:///c.mp4', 'u/a.mp4', 't', 'file:///Documents/coco_media/clip.mov');
    await Promise.resolve();
    mockListener!('background');

    await expect(p).resolves.toBe('https://media.cococlimbing.com/u/a.mp4');
    expect(mockFgTask.cancelAsync).toHaveBeenCalled();
    expect(mockBgUpload).toHaveBeenCalledWith(expect.stringContaining('path=u%2Fa.mp4'), 'file:///c.mp4', expect.objectContaining({ sessionType: FileSystem.FileSystemSessionType.BACKGROUND }));
    // Noted so a later retry can find the file if the app is gone when it lands
    expect(JSON.parse(mockStore.coco_bg_video_uploads)['u/a.mp4'].src).toBe('file:///Documents/coco_media/clip.mov');
  });

  it('goes straight to the background uploader when started in the background', async () => {
    mockAppState = 'background';
    mockBgUpload.mockResolvedValueOnce(ok('u/b.mp4'));
    await expect(uploadVideoFile('file:///c.mp4', 'u/b.mp4', 't')).resolves.toBe('https://media.cococlimbing.com/u/b.mp4');
    expect(FileSystem.createUploadTask).not.toHaveBeenCalled();
  });

  it('still fails normally when the foreground upload fails with the app open', async () => {
    mockFgTask.uploadAsync.mockRejectedValueOnce(new Error('offline'));
    await expect(uploadVideoFile('file:///c.mp4', 'u/a.mp4', 't')).rejects.toThrow('offline');
  });
});

describe('finishedBackgroundUpload', () => {
  const head = (status: number, lastModified: string | null) =>
    (global as any).fetch = jest.fn(async () => ({ status, headers: { get: () => lastModified } }));

  it('uses a background upload that landed after the app was gone', async () => {
    mockStore.coco_bg_video_uploads = JSON.stringify({ 'u/a.mp4': { at: Date.now() - 60_000, src: 'file:///clip.mov' } });
    head(200, new Date().toUTCString());
    await expect(finishedBackgroundUpload('u/a.mp4', 'file:///clip.mov')).resolves.toBe('https://media.cococlimbing.com/u/a.mp4');
    expect(JSON.parse(mockStore.coco_bg_video_uploads)['u/a.mp4']).toBeUndefined();
  });

  it('ignores a note for a different clip at the same path, or a file not there yet', async () => {
    mockStore.coco_bg_video_uploads = JSON.stringify({ 'u/a.mp4': { at: Date.now() - 60_000, src: 'file:///old.mov' } });
    head(200, new Date().toUTCString());
    await expect(finishedBackgroundUpload('u/a.mp4', 'file:///new.mov')).resolves.toBeNull();
    mockStore.coco_bg_video_uploads = JSON.stringify({ 'u/a.mp4': { at: Date.now() - 60_000, src: 'file:///new.mov' } });
    head(404, null);
    await expect(finishedBackgroundUpload('u/a.mp4', 'file:///new.mov')).resolves.toBeNull();
  });
});
