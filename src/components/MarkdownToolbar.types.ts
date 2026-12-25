export type MarkdownFormatAction =
  | 'heading-1'
  | 'heading-2'
  | 'heading-3'
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'code'
  | 'codeblock'
  | 'quote'
  | 'divider'
  | 'unordered-list'
  | 'ordered-list'
  | 'link';

export interface MarkdownToolbarProps {
  onAction: (action: MarkdownFormatAction) => void;
  onUploadImage?: () => void;
  isUploadingImage?: boolean;
  showUploadImage?: boolean;
  onToggleStickerPanel?: () => void;
  stickerPanelOpen?: boolean;
  onOpenBase64: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onDismissKeyboard: () => void;
}
