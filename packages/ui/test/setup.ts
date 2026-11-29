import '@testing-library/jest-dom';

// Mock DragEvent and DataTransfer for jsdom
if (typeof window !== 'undefined') {
  if (!window.DataTransfer) {
    window.DataTransfer = class DataTransfer {
      data: Record<string, string> = {};
      dropEffect = 'none';
      effectAllowed = 'all';
      files: FileList = [] as any;
      items: DataTransferItemList = [] as any;
      types: string[] = [];
      constructor() {}
      clearData(format?: string) {}
      getData(format: string) { return this.data[format] || ''; }
      setData(format: string, data: string) { this.data[format] = data; }
      setDragImage(image: Element, x: number, y: number) {}
    } as any;
  }
  
  if (!window.DragEvent) {
    window.DragEvent = class DragEvent extends Event {
      dataTransfer: any = null;
      constructor(type: string, eventInitDict?: any) {
        super(type, eventInitDict);
        this.dataTransfer = eventInitDict?.dataTransfer || new (window as any).DataTransfer();
      }
    } as any;
  }
}
