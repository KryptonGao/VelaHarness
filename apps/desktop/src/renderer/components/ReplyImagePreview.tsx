import { createContext, useCallback, useState, type ReactNode } from "react";
import { ImageViewer, type ImageViewerRequest } from "./ImageViewer";

export const ReplyImagePreviewContext = createContext<((image: HTMLImageElement, trigger: HTMLElement) => void) | null>(null);

export function ReplyImagePreview({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<ImageViewerRequest | null>(null);
  const open = useCallback((image: HTMLImageElement, trigger: HTMLElement) => {
    // A reply can contain several Markdown segments separated by interactive cards.
    const reply = image.closest(".agent-reply-prose, .side-chat-assistant") ?? image.closest(".md-preview-images");
    const thumbnails = reply ? Array.from(reply.querySelectorAll<HTMLImageElement>("img[data-reply-image]")) : [image];
    const index = thumbnails.indexOf(image);
    if (index < 0) return;
    setRequest({
      images: thumbnails.map(thumbnail => ({ src: thumbnail.currentSrc || thumbnail.src, alt: thumbnail.alt, thumbnail })),
      index,
      navigateWhileZoomed: true,
      origin: image.getBoundingClientRect(),
      focusTarget: trigger,
    });
  }, []);

  return <ReplyImagePreviewContext.Provider value={open}>
    {children}
    {request && <ImageViewer request={request} onClose={() => setRequest(null)} />}
  </ReplyImagePreviewContext.Provider>;
}
