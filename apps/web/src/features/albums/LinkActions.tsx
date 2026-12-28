import { Copy, Share2 } from 'lucide-react';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui';

export const linkUrl = (token: string) => `${window.location.origin}/s/${token}`;

/** Copies the link, or opens the share menu of the phone (Telegram, WhatsApp, ...) where the browser has one. */
export function LinkActions({ url }: { url: string }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch {
      toast('Could not copy the link', 'error');
    }
  }
  async function share() {
    try {
      await navigator.share({ title: 'Photo Gallery', url });
    } catch (error) {
      // Closing the menu is not an error.
      if ((error as Error).name !== 'AbortError') toast('Could not share the link', 'error');
    }
  }
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => void copy()}>
        <Copy size={14} /> Copy
      </Button>
      {'share' in navigator && (
        <Button size="sm" variant="secondary" onClick={() => void share()}>
          <Share2 size={14} /> Share
        </Button>
      )}
    </>
  );
}
