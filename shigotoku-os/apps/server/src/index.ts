import {
  GoogleDriveClient,
  MemoryDriveClient,
  ScopedReadOnlyStorage,
  type MemoryNode,
} from '@shigotoku-os/storage';
import { loadConfig } from './config.ts';
import { createApp } from './server.ts';

const config = loadConfig();

const FOLDER = 'application/vnd.google-apps.folder';
const mockNodes: MemoryNode[] = [
  { id: 'MOCK_ROOT', name: 'Cursor用(モック)', mimeType: FOLDER, parents: ['MOCK_DRIVE'] },
  {
    id: 'mock-1',
    name: 'サンプル資料',
    mimeType: 'application/vnd.google-apps.document',
    parents: ['MOCK_ROOT'],
    content: '# サンプル\nこれはモックの資料です。',
    modifiedTime: '2026-12-02T00:00:00Z',
  },
];

const client = config.provider === 'google' ? new GoogleDriveClient() : new MemoryDriveClient(mockNodes);
const storage = new ScopedReadOnlyStorage(client, { rootId: config.driveRootFolderId });

createApp({ config, storage }).listen(config.port, () => {
  console.log(JSON.stringify({ event: 'started', port: config.port, provider: config.provider }));
});
