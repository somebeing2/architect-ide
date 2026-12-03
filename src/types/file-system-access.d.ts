/**
 * Minimal typing for the File System Access API entry point used by
 * "Mount Workspace". Chromium exposes it on window; TypeScript's DOM lib
 * does not include it yet.
 */
interface FileSystemDirectoryHandle {
  values(): AsyncIterableIterator<FileSystemFileHandle>;
}

interface Window {
  showDirectoryPicker(options?: {
    mode?: 'read' | 'readwrite';
    id?: string;
  }): Promise<FileSystemDirectoryHandle>;
}
