jest.mock('expo-file-system/legacy', () => ({ documentDirectory: 'file:///new/Documents/' }));

import { rebaseDocumentsUri, rebaseMediaPaths, healMediaPaths } from '../localMedia';

const NEW = 'file:///new/Documents/';
const OLD = 'file:///Users/x/Containers/Data/Application/OLD-ID/Documents/';

describe('rebaseDocumentsUri', () => {
  it('moves a path in an old Documents folder to the current one', () => {
    expect(rebaseDocumentsUri(`${OLD}coco_media/session_1_0.mp4`, NEW)).toBe(`${NEW}coco_media/session_1_0.mp4`);
  });

  it('leaves current paths, web URLs and non-Documents files alone', () => {
    expect(rebaseDocumentsUri(`${NEW}coco_media/a.jpg`, NEW)).toBe(`${NEW}coco_media/a.jpg`);
    expect(rebaseDocumentsUri('https://media.cococlimbing.com/u/a.jpg', NEW)).toBe('https://media.cococlimbing.com/u/a.jpg');
    expect(rebaseDocumentsUri('file:///tmp/Caches/ImagePicker/a.jpg', NEW)).toBe('file:///tmp/Caches/ImagePicker/a.jpg');
    expect(rebaseDocumentsUri(`${OLD}a.jpg`, null)).toBe(`${OLD}a.jpg`);
  });
});

describe('rebaseMediaPaths', () => {
  it('rebases both the list and the legacy single field', () => {
    const item = { id: 'c', mediaUri: `${OLD}coco_media/a.jpg`, mediaUris: [`${OLD}coco_media/a.jpg`, 'https://x/b.mp4'] };
    expect(rebaseMediaPaths(item, NEW)).toEqual({
      id: 'c', mediaUri: `${NEW}coco_media/a.jpg`, mediaUris: [`${NEW}coco_media/a.jpg`, 'https://x/b.mp4'],
    });
  });

  it('returns the same object when nothing changes', () => {
    const item = { id: 'c', mediaUris: ['https://x/a.jpg'] };
    expect(rebaseMediaPaths(item, NEW)).toBe(item);
    const bare: { id: string; mediaUri?: string } = { id: 'd' };
    expect(rebaseMediaPaths(bare, NEW)).toBe(bare);
  });
});

describe('healMediaPaths', () => {
  it('uses the app\'s current Documents folder', () => {
    expect(healMediaPaths([{ mediaUris: [`${OLD}coco_media/v.mov`] }])[0].mediaUris).toEqual([`${NEW}coco_media/v.mov`]);
  });
});
